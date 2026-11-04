/**
 * Client-side executor for the tutor's tool calls.
 *
 * The tool-calling loop is client-driven: the model decides to call a tool, the worker proxies
 * the decision back as a stream frame, and THIS module runs it — web search via the worker
 * endpoint, calculation locally, JavaScript in the sandbox, bank lookup against IndexedDB, and
 * artifact creation straight into the preview pane. Results are returned as compact JSON the
 * model can read on the next round.
 */

import type { FormulaSheetItem, QuestionRecord } from '../db/database';
import { tryEvaluateFormula } from './parametricEngine';
import { runJavaScript } from './jsSandbox';
import { parseChatVisuals, type ChatVisual } from './chatVisuals';
import { ensureFlashcards, makeFlashcardRecord } from './flashcardSchedule';

export type { ChatToolCall } from '../../worker/tools/chatTools';

export interface ChatToolContext {
  bankQuestions: QuestionRecord[];
  /** Opens the artifact preview pane (create_artifact). */
  openArtifact: (visual: ChatVisual, title: string) => void;
  /** The bank's curated formula cheat sheet (formula_sheet tool). */
  formulaSheet?: FormulaSheetItem[];
  /** Which bank flashcards are saved into (save_flashcard). */
  bankId?: string;
}

export interface ChatToolOutcome {
  /** Compact JSON string handed back to the model as the tool result. */
  resultJson: string;
  /** One-line human summary shown on the tool chip. */
  summary: string;
  /** When the tool produced something the student should look at (create_artifact). */
  openedArtifact?: ChatVisual;
}

function safeJsonParse(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const str = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.slice(0, max).trim() : '';

/** Web search through the worker's public-API endpoint (GitHub/StackExchange/Wikipedia). */
async function webSearch(query: string): Promise<ChatToolOutcome> {
  try {
    const response = await fetch('/api/chat-tool/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query })
    });
    if (!response.ok) {
      return {
        resultJson: JSON.stringify({ error: `search failed (${response.status})` }),
        summary: `Search failed for "${query}"`
      };
    }
    const data = (await response.json()) as {
      results?: Array<{ title: string; url: string; snippet?: string }>;
    };
    const results = (data.results ?? []).slice(0, 6);
    return {
      resultJson: JSON.stringify({ results }),
      summary: `Searched the web — ${results.length} result${results.length === 1 ? '' : 's'}`
    };
  } catch {
    return {
      resultJson: JSON.stringify({ error: 'network error' }),
      summary: 'Search failed (network)'
    };
  }
}

/** Exact arithmetic via the same safe evaluator the parametric engine uses. */
function calculator(expression: string): ChatToolOutcome {
  try {
    const value = tryEvaluateFormula(expression, {});
    if (value === null || !Number.isFinite(value)) {
      return {
        resultJson: JSON.stringify({ error: 'expression did not evaluate to a finite number' }),
        summary: `Could not evaluate: ${expression}`
      };
    }
    return {
      resultJson: JSON.stringify({ expression, value }),
      summary: `Calculated ${expression} = ${value}`
    };
  } catch (err) {
    return {
      resultJson: JSON.stringify({
        error: err instanceof Error ? err.message : 'invalid expression'
      }),
      summary: `Invalid expression: ${expression}`
    };
  }
}

async function runJs(code: string): Promise<ChatToolOutcome> {
  const result = await runJavaScript(code);
  const payload = {
    ...(result.logs.length > 0 ? { logs: result.logs.slice(0, 30) } : {}),
    result: result.result,
    ...(result.error ? { error: result.error } : {})
  };
  return {
    resultJson: JSON.stringify(payload),
    summary: result.error
      ? `JavaScript failed: ${result.error.slice(0, 80)}`
      : `Ran JavaScript — returned ${result.result.slice(0, 60)}`
  };
}

/** IndexedDB-free bank lookup over the already-loaded question records. */
function lookupBank(query: string, bankQuestions: QuestionRecord[]): ChatToolOutcome {
  const q = query.toLowerCase();
  const matches = bankQuestions
    .map((question) => {
      const haystack =
        `${question.serialCode} ${question.topic} ${question.questionText}`.toLowerCase();
      // Count substring hits so multi-term queries rank the most relevant first.
      const hits = q
        .split(/\s+/)
        .filter((term) => term.length > 1 && haystack.includes(term)).length;
      return { question, hits };
    })
    .filter(({ hits }) => hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 5);

  if (matches.length === 0) {
    return {
      resultJson: JSON.stringify({ results: [] }),
      summary: `No bank matches for "${query}"`
    };
  }
  const results = matches.map(({ question }) => ({
    serialCode: question.serialCode,
    topic: question.topic,
    type: question.type,
    difficulty: question.difficulty,
    questionText: question.questionText.slice(0, 300),
    stats: {
      seen: question.stats?.timesSeen ?? 0,
      correct: question.stats?.timesCorrect ?? 0,
      wrong: question.stats?.timesWrong ?? 0
    }
  }));
  return {
    resultJson: JSON.stringify({ results }),
    summary: `Searched your bank — ${results.length} match${results.length === 1 ? '' : 'es'}`
  };
}

/** Parses the model's payload into a chat visual and opens the preview pane. */
function createArtifact(
  title: string,
  kind: string,
  payload: Record<string, unknown>,
  openArtifact: ChatToolContext['openArtifact']
): ChatToolOutcome {
  const block = `pe:${kind}`;
  const visual = parseChatVisuals(
    '```' + block + '\n' + JSON.stringify({ title, ...payload }) + '\n```'
  ).visuals[0];

  if (!visual) {
    return {
      resultJson: JSON.stringify({ error: `invalid ${kind} payload` }),
      summary: `Could not build the ${kind} artifact`
    };
  }
  openArtifact(visual, title);
  return {
    resultJson: JSON.stringify({ ok: true, opened: kind, title }),
    summary: `Opened artifact: ${title}`,
    openedArtifact: visual
  };
}

/** Fetches readable text of a public course page through the worker's reader. */
async function readWebpage(url: string): Promise<ChatToolOutcome> {
  if (!/^https:\/\//i.test(url)) {
    return {
      resultJson: JSON.stringify({ error: 'only https:// URLs can be read' }),
      summary: 'Rejected non-HTTPS URL'
    };
  }
  try {
    const response = await fetch('/api/read-webpage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    if (!response.ok) {
      return {
        resultJson: JSON.stringify({ error: `read failed (${response.status})` }),
        summary: `Could not read ${url.slice(0, 60)}`
      };
    }
    const data = (await response.json()) as { title?: string; extractedText?: string };
    const text = (data.extractedText || '').slice(0, 6000);
    if (!text) {
      return {
        resultJson: JSON.stringify({ error: 'the page had no readable text' }),
        summary: `No readable text on ${url.slice(0, 60)}`
      };
    }
    return {
      resultJson: JSON.stringify({ title: data.title, url, text }),
      summary: `Read page: ${(data.title || url).slice(0, 70)}`
    };
  } catch {
    return {
      resultJson: JSON.stringify({ error: 'network error' }),
      summary: 'Page read failed (network)'
    };
  }
}

/** Pulls a YouTube lecture transcript through the worker's transcriber. */
async function youtubeTranscript(url: string): Promise<ChatToolOutcome> {
  try {
    const response = await fetch('/api/youtube-transcript', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoInput: url })
    });
    if (!response.ok) {
      return {
        resultJson: JSON.stringify({ error: `transcript failed (${response.status})` }),
        summary: `No transcript for ${url.slice(0, 60)}`
      };
    }
    const data = (await response.json()) as {
      title?: string;
      fullTranscript?: string;
      segmentCount?: number;
    };
    const transcript = (data.fullTranscript || '').slice(0, 8000);
    if (!transcript) {
      return {
        resultJson: JSON.stringify({ error: 'the video has no transcript' }),
        summary: `No transcript: ${(data.title || url).slice(0, 60)}`
      };
    }
    return {
      resultJson: JSON.stringify({ title: data.title, transcript }),
      summary: `Pulled lecture transcript: ${(data.title || '').slice(0, 60)} (${data.segmentCount ?? '?'} segments)`
    };
  } catch {
    return {
      resultJson: JSON.stringify({ error: 'network error' }),
      summary: 'Transcript failed (network)'
    };
  }
}

/** Searches the bank's curated formula cheat sheet (pure client-side). */
function formulaSheetLookup(query: string, sheet: FormulaSheetItem[]): ChatToolOutcome {
  const q = query.toLowerCase();
  const matches = sheet
    .map((item) => {
      const haystack = `${item.name} ${item.whenToUse} ${item.variablesMeaning}`.toLowerCase();
      const hits = q
        .split(/\s+/)
        .filter((term) => term.length > 1 && haystack.includes(term)).length;
      return { item, hits };
    })
    .filter(({ hits }) => hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 5);
  if (matches.length === 0) {
    return {
      resultJson: JSON.stringify({ results: [] }),
      summary: `No formula matches for "${query}"`
    };
  }
  return {
    resultJson: JSON.stringify({
      results: matches.map(({ item }) => ({
        name: item.name,
        latex: item.latex,
        whenToUse: item.whenToUse,
        variablesMeaning: item.variablesMeaning
      }))
    }),
    summary: `Found ${matches.length} formula${matches.length === 1 ? '' : 's'}: ${matches[0].item.name.slice(0, 50)}`
  };
}

/** Saves a card into the student's SM-2 review deck, due immediately. */
async function saveFlashcard(
  front: string,
  back: string,
  topic: string | undefined,
  ctx: ChatToolContext
): Promise<ChatToolOutcome> {
  const bankId = ctx.bankId;
  if (!bankId) {
    return {
      resultJson: JSON.stringify({ error: 'no bank context to save into' }),
      summary: 'No deck available'
    };
  }
  if (!front.trim() || !back.trim()) {
    return {
      resultJson: JSON.stringify({ error: 'front and back are required' }),
      summary: 'Card needs both sides'
    };
  }
  try {
    const added = await ensureFlashcards([
      makeFlashcardRecord({
        bankId,
        front: front.slice(0, 400),
        back: back.slice(0, 1200),
        topic,
        source: 'chat'
      })
    ]);
    window.dispatchEvent(
      new CustomEvent('study-chat-flashcards-saved', { detail: { bankId, addedCount: added } })
    );
    return {
      resultJson: JSON.stringify({ ok: true, added }),
      summary: added > 0 ? 'Saved to your review deck (due now)' : 'Already in your deck'
    };
  } catch {
    return {
      resultJson: JSON.stringify({ error: 'storage failure' }),
      summary: 'Could not save the card'
    };
  }
}

/**
 * Executor registry — the client-side half of the tool registry
 * (schemas + prompt hints live in worker/tools/chatTools.ts).
 * To ship a NEW tool: add its schema there and one entry here.
 */
const EXECUTORS: Record<
  string,
  (
    args: Record<string, unknown>,
    ctx: ChatToolContext
  ) => Promise<ChatToolOutcome> | ChatToolOutcome
> = {
  web_search: (args) => webSearch(str(args.query, 200) || 'general academic search'),
  calculator: (args) => calculator(str(args.expression, 300)),
  run_javascript: (args) => runJs(str(args.code, 20_000)),
  lookup_bank: (args, ctx) => lookupBank(str(args.query, 200), ctx.bankQuestions),
  create_artifact: (args, ctx) =>
    createArtifact(
      str(args.title, 120) || 'Artifact',
      str(args.kind, 40),
      (args.payload && typeof args.payload === 'object' ? args.payload : {}) as Record<
        string,
        unknown
      >,
      ctx.openArtifact
    ),
  read_webpage: (args) => readWebpage(str(args.url, 2048)),
  youtube_transcript: (args) => youtubeTranscript(str(args.url, 500)),
  formula_sheet: (args, ctx) => formulaSheetLookup(str(args.query, 200), ctx.formulaSheet ?? []),
  save_flashcard: (args, ctx) =>
    saveFlashcard(str(args.front, 400), str(args.back, 1200), str(args.topic, 80) || undefined, ctx)
};

/** Runs one tool call. Unknown names return an error result the model can read. */
export async function executeChatTool(
  name: string,
  argsJson: string,
  ctx: ChatToolContext
): Promise<ChatToolOutcome> {
  const args = safeJsonParse(argsJson);
  const executor = EXECUTORS[name];
  if (!executor) {
    return {
      resultJson: JSON.stringify({ error: `unknown tool "${name}"` }),
      summary: `Unknown tool: ${name}`
    };
  }
  try {
    return await executor(args, ctx);
  } catch (err) {
    return {
      resultJson: JSON.stringify({
        error: err instanceof Error ? err.message : 'execution failed'
      }),
      summary: `${name} failed`
    };
  }
}

export type ToolChipIcon =
  'search' | 'calc' | 'code' | 'bank' | 'artifact' | 'page' | 'video' | 'formula' | 'card';

export function toolChipMeta(name: string): { icon: ToolChipIcon; label: string } {
  switch (name) {
    case 'web_search':
      return { icon: 'search', label: 'Web search' };
    case 'calculator':
      return { icon: 'calc', label: 'Calculator' };
    case 'run_javascript':
      return { icon: 'code', label: 'JavaScript' };
    case 'lookup_bank':
      return { icon: 'bank', label: 'Your bank' };
    case 'create_artifact':
      return { icon: 'artifact', label: 'Artifact' };
    case 'read_webpage':
      return { icon: 'page', label: 'Read page' };
    case 'youtube_transcript':
      return { icon: 'video', label: 'Lecture transcript' };
    case 'formula_sheet':
      return { icon: 'formula', label: 'Formula sheet' };
    case 'save_flashcard':
      return { icon: 'card', label: 'Saved card' };
    default:
      return { icon: 'search', label: name };
  }
}
