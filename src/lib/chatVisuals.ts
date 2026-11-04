/**
 * Structured visuals inside tutor replies.
 *
 * A tutor explaining "how the curve moves when a changes" is far more useful with a live slider
 * than with another paragraph. The model is asked to emit fenced blocks with a `pe:` tag, which the
 * chat renderer turns into the app's existing components instead of showing as code.
 *
 *   ```pe:playground
 *   {"title": "...", "sliders": [...], "outputFormula": "...", ...}
 *   ```
 *   ```pe:diagram
 *   {"kind": "function_plot", "fnExpression": "...", ...}
 *   ```
 *   ```pe:flashcards
 *   {"cards": [{"front": "...", "back": "..."}]}
 *   ```
 *
 * Parsing is deliberately strict: malformed JSON falls back to showing the block as text rather
 * than rendering a half-broken widget, and only allow-listed fields survive.
 */

import type {
  CodeRunnerSpec,
  DiagramSpec,
  Eli5IntuitionSpec,
  FormulaSheetItem,
  InteractivePlaygroundSpec,
  PlaygroundSliderSpec,
  SocraticHintsSpec,
  StepDiagramSpec,
  StepDiagramStep
} from '../db/database';
import type { FlashcardItem } from '../../worker/tools/studyForge';

export interface CheckpointQuestion {
  prompt: string;
  options: string[];
  /** Index into `options` of the correct choice. */
  correctIndex: number;
  /** Shown after answering, regardless of whether it was right. */
  explanation?: string;
}

/** One question inside a lesson's pe:quiz block. */
export interface LessonQuizQuestion {
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
  /** Serial code in the bank — lets answers update real question stats + the SM-2 queue. */
  serialCode?: string;
  topic?: string;
}

export type ChatVisual =
  | { kind: 'playground'; spec: InteractivePlaygroundSpec }
  | { kind: 'diagram'; spec: DiagramSpec }
  | { kind: 'flashcards'; cards: FlashcardItem[] }
  | { kind: 'checkpoint'; title: string; questions: CheckpointQuestion[] }
  | { kind: 'hints'; hints: SocraticHintsSpec }
  | { kind: 'eli5'; spec: Eli5IntuitionSpec }
  | { kind: 'formulas'; formulas: FormulaSheetItem[] }
  | { kind: 'code_runner'; spec: CodeRunnerSpec }
  | { kind: 'steps'; spec: StepDiagramSpec }
  | { kind: 'quiz'; title: string; questions: LessonQuizQuestion[] }
  | { kind: 'html'; title: string; html: string }
  | { kind: 'embed'; title: string; url: string }
  | { kind: 'followups'; suggestions: string[] };

export interface ParsedChatContent {
  /** Markdown with the visual blocks removed. */
  text: string;
  visuals: ChatVisual[];
}

const VISUAL_FENCE =
  /```pe:(playground|diagram|flashcards|checkpoint|hints|eli5|formulas|code_runner|steps|quiz|html|embed|followups)\s*\n([\s\S]*?)```/g;

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

const text = (v: unknown, max = 300): string =>
  typeof v === 'string' ? v.slice(0, max).trim() : '';

function parseSliders(raw: unknown): PlaygroundSliderSpec[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 5)
    .map((s: any, i: number) => {
      const min = num(s?.min, 0);
      const max = num(s?.max, min + 10);
      const step = num(s?.step, (max - min) / 20 || 1);
      return {
        key: text(s?.key, 20) || `p${i}`,
        label: text(s?.label, 80) || `Parameter ${i + 1}`,
        min,
        max: max > min ? max : min + 1,
        step: step > 0 ? step : 1,
        defaultValue: num(s?.defaultValue, min),
        unit: text(s?.unit, 20) || undefined
      };
    })
    .filter((s) => Boolean(s.key));
}

/** A well-formed [min, max] pair, or undefined so the canvas falls back to its adaptive range. */
function parseDomain(v: unknown): [number, number] | undefined {
  if (!Array.isArray(v) || v.length !== 2) return undefined;
  const [a, b] = v;
  if (typeof a !== 'number' || typeof b !== 'number') return undefined;
  if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b) return undefined;
  return [a, b];
}

function parsePlayground(raw: unknown): InteractivePlaygroundSpec | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;

  const outputFormula = text(o.outputFormula, 300);
  const sliders = parseSliders(o.sliders);
  // A playground without a formula or sliders cannot react to anything.
  if (!outputFormula || sliders.length === 0) return null;

  return {
    title: text(o.title, 120) || 'Interactive playground',
    description: text(o.description, 400) || 'Drag the sliders to see how the result changes.',
    sliders,
    outputFormula,
    outputLabel: text(o.outputLabel, 80) || 'Result',
    outputUnit: text(o.outputUnit, 30) || undefined,
    visualMode:
      o.visualMode === 'bar_comparison' || o.visualMode === 'geometry_scale'
        ? o.visualMode
        : 'function_curve',
    graphExpression: text(o.graphExpression, 300) || outputFormula,
    xDomain: parseDomain(o.xDomain),
    yDomain: parseDomain(o.yDomain)
  };
}

const DIAGRAM_KINDS = [
  'function_plot',
  'geometry_triangle',
  'vector_forces',
  'node_graph'
] as const;

function parseDiagram(raw: unknown): DiagramSpec | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;

  const kind = DIAGRAM_KINDS.includes(o.kind as any)
    ? (o.kind as DiagramSpec['kind'])
    : 'function_plot';
  const fnExpression = text(o.fnExpression, 300);
  const hasNodes = Array.isArray(o.nodes) && o.nodes.length > 0;
  if (kind === 'function_plot' && !fnExpression) return null;
  if (kind === 'node_graph' && !hasNodes) return null;

  const domain = (v: unknown, fallback: [number, number]): [number, number] => {
    if (!Array.isArray(v) || v.length !== 2) return fallback;
    const a = num(v[0], fallback[0]);
    const b = num(v[1], fallback[1]);
    return a < b ? [a, b] : fallback;
  };

  return {
    kind,
    title: text(o.title, 120) || 'Diagram',
    fnExpression: fnExpression || undefined,
    xDomain: domain(o.xDomain, [-5, 5]),
    yDomain: domain(o.yDomain, [-5, 5]),
    labels:
      o.labels && typeof o.labels === 'object'
        ? Object.fromEntries(
            Object.entries(o.labels as Record<string, unknown>)
              .slice(0, 8)
              .map(([k, v]) => [k.slice(0, 20), text(v, 80)])
          )
        : undefined,
    nodes: hasNodes
      ? (o.nodes as any[]).slice(0, 20).map((n, i) => ({
          id: text(n?.id, 30) || `n${i}`,
          label: text(n?.label, 60) || `Node ${i + 1}`
        }))
      : undefined
  };
}

function parseFlashcards(raw: unknown): FlashcardItem[] | null {
  const o = raw as Record<string, unknown>;
  const list = Array.isArray(o?.cards) ? o.cards : Array.isArray(raw) ? raw : [];
  const cards = list
    .slice(0, 30)
    .map((c: any) => ({
      front: text(c?.front, 400),
      back: text(c?.back, 1200),
      topic: text(c?.topic, 60) || undefined
    }))
    .filter((c: { front: string; back: string }) => c.front && c.back);
  return cards.length > 0 ? cards : null;
}

/**
 * Validates a comprehension checkpoint.
 *
 * Only multiple-choice questions are accepted: free-text checking would need another model call and
 * can mark a correct answer wrong. A checkpoint with no usable questions is dropped so the tutor's
 * "do you understand?" never renders an empty widget.
 *
 * The question count is *not* clamped to a fixed size. The tutor decides how many to ask, and the
 * student may explicitly ask for a set ("give me 4"). Silently truncating to three produced a
 * widget labelled "4" that showed "0 / 3" — the model said four, the parser kept three.
 */
const MAX_CHECKPOINT_QUESTIONS = 20;

function parseCheckpoint(raw: unknown): { title: string; questions: CheckpointQuestion[] } | null {
  const o = raw as Record<string, unknown>;
  const list = Array.isArray(o?.questions) ? o.questions : [];
  const questions: CheckpointQuestion[] = [];

  for (const entry of list.slice(0, MAX_CHECKPOINT_QUESTIONS)) {
    const q = entry as Record<string, unknown>;
    const prompt = text(q?.prompt, 400);
    const options = Array.isArray(q?.options)
      ? (q.options as unknown[])
          .map((v) => text(v, 200))
          .filter(Boolean)
          .slice(0, 5)
      : [];
    const correctRaw = q?.correctIndex;
    const correctIndex =
      typeof correctRaw === 'number' && Number.isInteger(correctRaw)
        ? correctRaw
        : Number(correctRaw);

    if (!prompt || options.length < 2) continue;
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      continue;
    }

    questions.push({
      prompt,
      options,
      correctIndex,
      explanation: text(q?.explanation, 600) || undefined
    });
  }

  if (questions.length === 0) return null;
  return { title: text(o?.title, 120) || 'Quick check', questions };
}

function parseHints(raw: unknown): SocraticHintsSpec | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;
  const nudge = text(o.nudge, 800);
  const conceptClue = text(o.conceptClue, 800);
  const derivationBlueprint = text(o.derivationBlueprint, 1200);
  if (!nudge && !conceptClue && !derivationBlueprint) return null;
  return {
    nudge: nudge || 'Identify the given quantities and the target variable.',
    conceptClue: conceptClue || '',
    derivationBlueprint: derivationBlueprint || ''
  };
}

function parseEli5(raw: unknown): Eli5IntuitionSpec | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;
  const analogyBody = text(o.analogyBody, 1200);
  if (!analogyBody) return null;
  return {
    analogyTitle: text(o.analogyTitle, 140) || 'Real-world intuition',
    analogyBody,
    mentalModel: text(o.mentalModel, 600) || '',
    commonTrap: text(o.commonTrap, 600) || 'Double-check units and signs before answering.'
  };
}

function parseFormulas(raw: unknown): FormulaSheetItem[] | null {
  const o = raw as Record<string, unknown>;
  const list = Array.isArray(o?.formulas) ? o.formulas : Array.isArray(raw) ? raw : [];
  const formulas = list
    .slice(0, 20)
    .map((f: any) => ({
      name: text(f?.name, 140),
      latex: text(f?.latex, 500),
      whenToUse: text(f?.whenToUse, 500) || 'Core course relationship',
      variablesMeaning: text(f?.variablesMeaning, 500) || 'Standard SI / course notation'
    }))
    .filter((f: FormulaSheetItem) => Boolean(f.name && f.latex));
  return formulas.length > 0 ? formulas : null;
}

function parseCodeRunner(raw: unknown): CodeRunnerSpec | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;
  const code = typeof o.code === 'string' ? o.code.slice(0, 6000).trim() : '';
  if (!code) return null;
  const rawLang = text(o.language, 20).toLowerCase();
  const language: CodeRunnerSpec['language'] =
    rawLang === 'javascript' || rawLang === 'js'
      ? 'javascript'
      : rawLang === 'typescript' || rawLang === 'ts'
        ? 'typescript'
        : 'python';
  const testCases = Array.isArray(o.testCases)
    ? (o.testCases as any[])
        .slice(0, 10)
        .map((tc) => ({
          input: text(tc?.input, 300),
          output: text(tc?.output, 300)
        }))
        .filter((tc) => Boolean(tc.input || tc.output))
    : undefined;
  return {
    language,
    code,
    explanation: text(o.explanation, 800) || undefined,
    timeComplexity: text(o.timeComplexity, 60) || undefined,
    spaceComplexity: text(o.spaceComplexity, 60) || undefined,
    testCases: testCases && testCases.length > 0 ? testCases : undefined
  };
}

/**
 * Step-by-step walkthrough: sequential derivations the student advances through, or a
 * full graph (architecture, dependency flows). Needs at least two steps to be worth a
 * canvas; edges are optional in sequential mode (implicit chain) and required to be
 * well-formed (both endpoints exist) in graph mode.
 */
const MAX_STEPS = 12;

function parseSteps(raw: unknown): StepDiagramSpec | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;

  const list = Array.isArray(o.steps) ? o.steps : [];
  const steps: StepDiagramStep[] = [];
  const seenIds = new Set<string>();
  for (const [i, entry] of list.slice(0, MAX_STEPS).entries()) {
    const s = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const label = text(s.label, 200) || text(s.detail, 200);
    if (!label) continue;
    const id = text(s.id, 40) || `s${i + 1}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    steps.push({
      id,
      label,
      detail: text(s.detail, 600) || undefined,
      latex: text(s.latex, 300) || undefined
    });
  }
  if (steps.length < 2) return null;

  const mode = o.mode === 'graph' ? 'graph' : 'sequential';
  const ids = new Set(steps.map((s) => s.id));

  let edges: StepDiagramSpec['edges'];
  if (mode === 'graph') {
    const rawEdges = Array.isArray(o.edges) ? o.edges : [];
    const valid = rawEdges
      .slice(0, MAX_STEPS * 3)
      .map((e: unknown) => {
        const edge = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
        const from = text(edge.from, 40);
        const to = text(edge.to, 40);
        if (!ids.has(from) || !ids.has(to) || from === to) return null;
        return { from, to, label: text(edge.label, 80) || undefined };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);
    if (valid.length === 0) return null;
    edges = valid;
  }

  return {
    title: text(o.title, 120) || (mode === 'graph' ? 'Diagram walkthrough' : 'Step-by-step'),
    mode,
    steps,
    edges
  };
}

/**
 * Lesson quiz: like a checkpoint but lesson-shaped — serial codes tie answers to real bank
 * questions so reading a lesson feeds the same stats and spaced-repetition queue as exams.
 */
const MAX_QUIZ_QUESTIONS = 8;

function parseLessonQuiz(raw: unknown): { title: string; questions: LessonQuizQuestion[] } | null {
  const o = raw as Record<string, unknown>;
  const list = Array.isArray(o?.questions) ? o.questions : [];
  const questions: LessonQuizQuestion[] = [];

  for (const entry of list.slice(0, MAX_QUIZ_QUESTIONS)) {
    const q = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const prompt = text(q.prompt, 400);
    const options = Array.isArray(q.options)
      ? (q.options as unknown[])
          .map((v) => text(v, 200))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    const correctRaw = q.correctIndex;
    const correctIndex =
      typeof correctRaw === 'number' && Number.isInteger(correctRaw)
        ? correctRaw
        : Number(correctRaw);

    if (!prompt || options.length < 2) continue;
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      continue;
    }

    questions.push({
      prompt,
      options,
      correctIndex,
      explanation: text(q.explanation, 600) || undefined,
      serialCode: text(q.serialCode, 40) || undefined,
      topic: text(q.topic, 80) || undefined
    });
  }

  if (questions.length === 0) return null;
  return { title: text(o?.title, 120) || 'Check yourself', questions };
}

/**
 * Self-contained HTML artifact (ChatGPT-canvas style): the model writes a complete HTML
 * document — inline CSS and JS allowed — that renders in a sandboxed iframe. The renderer
 * injects a CSP that blocks ALL network access, so the artifact stays interactive without
 * becoming a fetch/scouting vector.
 */
const MAX_HTML_CHARS = 24_000;

function parseHtmlArtifact(raw: unknown): { title: string; html: string } | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;
  const html = typeof o.html === 'string' ? o.html.slice(0, MAX_HTML_CHARS).trim() : '';
  if (!html) return null;
  return { title: text(o.title, 120) || 'Interactive HTML', html };
}

/**
 * External interactive embed (H5P.com apps, GeoGebra applets, YouTube lessons). HTTPS-only and
 **host-allowlisted**: the iframe is sandboxed, and only origins this product explicitly trusts
 * with framed interactivity may render. Everything else — including lookalike phishing hosts on
 * arbitrary HTTPS origins — is rejected rather than rendered (the chat shows the URL as a link
 * instead, via the artifact fallback path).
 */
const MAX_EMBED_URL_CHARS = 2000;

/** Allowlisted embed hosts (exact host or any subdomain). Keep in sync with the tutor prompt in worker/tools/studyChat.ts. */
const EMBED_HOST_SUFFIXES = [
  'h5p.com',
  'geogebra.org',
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com'
];

export function isSafeEmbedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return EMBED_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

function parseEmbedArtifact(raw: unknown): { title: string; url: string } | null {
  const o = raw as Record<string, unknown>;
  if (!o || typeof o !== 'object') return null;
  const url = text(o.url, MAX_EMBED_URL_CHARS);
  if (!url || !isSafeEmbedUrl(url)) return null;
  return { title: text(o.title, 120) || 'Interactive embed', url };
}

/**
 * Follow-up chips the student can tap to keep the conversation going.
 *
 * Accepted as a bare array too, since models sometimes skip the wrapper object. Two to four
 * suggestions: one chip is no choice at all, more than four is a menu the student won't read.
 */
const MAX_FOLLOWUPS = 4;

function parseFollowups(raw: unknown): string[] | null {
  const o = raw as Record<string, unknown>;
  const list = Array.isArray(o?.suggestions) ? o.suggestions : Array.isArray(raw) ? raw : [];
  const suggestions = list.map((s: unknown) => text(s, 140)).filter((s: string) => Boolean(s));
  const unique = Array.from(new Set(suggestions));
  return unique.length >= 1 ? unique.slice(0, MAX_FOLLOWUPS) : null;
}

/** JSON escapes that are legal inside a string literal. */
const JSON_ESCAPE_CHARS = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't', 'u']);

/**
 * LaTeX commands that a JSON escape can hide inside.
 *
 * `\frac`, `\theta`, `\beta`, `\nu` and `\rho` *are* valid JSON escapes, so a naive parse
 * succeeds and silently turns them into a form feed, tab, backspace, newline and carriage
 * return — the widget then renders mangled math instead of failing loudly. `\circ` and `\le`
 * are not escapes at all, so those throw and drop the whole block to raw text.
 *
 * Only names whose first letter is one of the five control escapes are listed: those are the
 * only ones that can arrive already mangled. Genuine line breaks survive because `\nline2`
 * does not start any command.
 */
const LATEX_COMMANDS_BY_ESCAPE: Record<string, string[]> = {
  b: ['beta', 'bar', 'because', 'binom', 'bmatrix', 'bot', 'bullet', 'bmod', 'big'],
  f: ['frac', 'forall', 'frown', 'flat'],
  n: ['nabla', 'neq', 'ne', 'nu', 'notin', 'not', 'nexists', 'natural', 'nrightarrow', 'nsubseteq'],
  r: ['rho', 'rightarrow', 'rangle', 'Rightarrow', 'right', 'rfloor', 'rceil', 'rvert', 'rm'],
  t: [
    'theta',
    'tau',
    'times',
    'to',
    'top',
    'tan',
    'tfrac',
    'text',
    'textbf',
    'textit',
    'therefore',
    'tilde',
    'triangle'
  ]
};

/** The LaTeX command starting at this escape letter, if the following letters spell one. */
function latexCommandAt(letter: string, rest: string): string | null {
  const commands = LATEX_COMMANDS_BY_ESCAPE[letter];
  if (!commands) return null;
  const candidate = letter + rest;
  const hit = commands.find(
    (cmd) => candidate.startsWith(cmd) && !/[A-Za-z]/.test(candidate.charAt(cmd.length))
  );
  return hit ?? null;
}

/**
 * Repairs LaTeX backslashes inside JSON string values.
 *
 * Only string literals are touched. A backslash is escaped when it starts an invalid JSON
 * escape (`\circ`), when it sits inside a `$…$` math span, or when the escape letter plus the
 * letters after it spell a known LaTeX command (`\frac`). Everything else — `\n` line breaks,
 * `\"`, `\\`, `\u00e9` — is left exactly as written, so correctly-escaped JSON is never
 * double-escaped.
 */
export function repairLatexEscapes(source: string): string {
  let out = '';
  let inString = false;
  let inMath = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];

    if (ch === '"' && source[i - 1] !== '\\') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (!inString) {
      out += ch;
      continue;
    }
    if (ch === '$') {
      inMath = !inMath;
      out += ch;
      continue;
    }
    if (ch !== '\\') {
      out += ch;
      continue;
    }

    const next = source[i + 1] ?? '';
    // Already-escaped backslash, and unicode escapes, are valid JSON — leave them alone.
    if (next === '\\') {
      out += ch + next;
      i += 1;
      continue;
    }
    if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(i + 2, i + 6))) {
      out += source.slice(i, i + 6);
      i += 5;
      continue;
    }
    // A quote is far more likely a real string boundary than LaTeX.
    if (next === '"') {
      out += ch + next;
      i += 1;
      continue;
    }
    if (inMath || latexCommandAt(next, source.slice(i + 2)) || !JSON_ESCAPE_CHARS.has(next)) {
      out += '\\\\';
      continue;
    }
    out += ch;
  }

  return out;
}

/**
 * Best-effort repair for malformed `pe:` block JSON. Models occasionally emit trailing commas,
  }

  return out;
}

/**
 * Best-effort repair for malformed `pe:` block JSON. Models occasionally emit trailing commas,
 * smart quotes, or forget to close the last brace — the strict parser would drop the whole widget,
 * so we attempt common fixes before falling back to plain text. Returns `null` when nothing works.
 */
export function repairLooseJson(raw: string): unknown | null {
  // Repair work is regex + repeated JSON.parse — bound the input so a pathological block can
  // never stall the render loop (this runs inside streaming re-renders).
  if (raw.length > 20_000) return null;
  const attempts: Array<(s: string) => string> = [
    // 0. LaTeX control words (`\circ`, `\frac`, `\theta`) before everything else: they are not
    //    JSON escapes, and `\f`/`\t`/`\b`/`\n` would otherwise decode into control characters.
    (s) => repairLatexEscapes(s),
    // 1. trailing commas before } or ]
    (s) => s.replace(/,\s*([}\]])/g, '$1'),
    // 2. smart quotes → straight quotes
    (s) => s.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'"),
    // 3. literal newlines inside string values → escaped (the most common fenced-block break)
    (s) => s.replace(/"([^"]*)"/gs, (_m, inner: string) => `"${inner.replace(/\r?\n/g, '\\n')}"`),
    // 4. close unbalanced braces / brackets (stack-ordered, so nesting closes correctly)
    (s) => {
      const stack: string[] = [];
      let inString = false;
      let escaped = false;
      for (const ch of s) {
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          inString = !inString;
          continue;
        }
        if (inString) continue;
        if (ch === '{' || ch === '[') stack.push(ch === '{' ? '}' : ']');
        else if (ch === '}' || ch === ']') {
          // tolerate mis-nesting by popping whatever is open
          if (stack[stack.length - 1] === ch) stack.pop();
          else stack.pop();
        }
      }
      // Appended closers can expose a trailing comma from an earlier attempt — strip again.
      return (s + stack.reverse().join('')).replace(/,\s*([}\]])/g, '$1');
    }
  ];

  let current = raw.trim();
  for (const fix of attempts) {
    current = fix(current);
    try {
      const parsed = JSON.parse(current);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      /* try the next repair */
    }
  }
  return null;
}

const PARSE_CACHE = new Map<string, ParsedChatContent>();
const PARSE_CACHE_MAX = 300;

/**
 * Parses a tutor message into text + visuals, memoized per source string.
 *
 * Streaming re-renders the whole transcript on every token: unchanged messages used to re-run
 * the parser (and the pe: repair attempts inside it) for identical input. Same input always
 * yields the same output, so a bounded FIFO cache turns that into a Map lookup.
 */
export function parseChatVisuals(markdown: string): ParsedChatContent {
  const cached = PARSE_CACHE.get(markdown);
  if (cached) return cached;
  const result = parseChatVisualsUncached(markdown);
  if (PARSE_CACHE.size >= PARSE_CACHE_MAX) {
    const first = PARSE_CACHE.keys().next().value;
    if (first !== undefined) PARSE_CACHE.delete(first);
  }
  PARSE_CACHE.set(markdown, result);
  return result;
}

function parseChatVisualsUncached(markdown: string): ParsedChatContent {
  const source = String(markdown ?? '');
  const visuals: ChatVisual[] = [];
  const replacements: Array<{ from: string; to: string }> = [];

  for (const match of source.matchAll(VISUAL_FENCE)) {
    const [full, type, rawBody] = match;
    const body = repairLatexEscapes(rawBody.trim());

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      // The model sometimes emits near-JSON (trailing commas, smart quotes, unclosed braces).
      // Repair before dropping the widget to plain text.
      parsed = repairLooseJson(body);
      if (parsed === null) continue; // leave the block as text so nothing is silently lost
    }

    if (type === 'playground') {
      const spec = parsePlayground(parsed);
      if (spec) {
        visuals.push({ kind: 'playground', spec });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'diagram') {
      const spec = parseDiagram(parsed);
      if (spec) {
        visuals.push({ kind: 'diagram', spec });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'flashcards') {
      const cards = parseFlashcards(parsed);
      if (cards) {
        visuals.push({ kind: 'flashcards', cards });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'checkpoint') {
      const checkpoint = parseCheckpoint(parsed);
      if (checkpoint) {
        visuals.push({
          kind: 'checkpoint',
          title: checkpoint.title,
          questions: checkpoint.questions
        });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'hints') {
      const hints = parseHints(parsed);
      if (hints) {
        visuals.push({ kind: 'hints', hints });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'eli5') {
      const spec = parseEli5(parsed);
      if (spec) {
        visuals.push({ kind: 'eli5', spec });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'formulas') {
      const formulas = parseFormulas(parsed);
      if (formulas) {
        visuals.push({ kind: 'formulas', formulas });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'code_runner') {
      const spec = parseCodeRunner(parsed);
      if (spec) {
        visuals.push({ kind: 'code_runner', spec });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'steps') {
      const spec = parseSteps(parsed);
      if (spec) {
        visuals.push({ kind: 'steps', spec });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'quiz') {
      const quiz = parseLessonQuiz(parsed);
      if (quiz) {
        visuals.push({ kind: 'quiz', title: quiz.title, questions: quiz.questions });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'html') {
      const artifact = parseHtmlArtifact(parsed);
      if (artifact) {
        visuals.push({ kind: 'html', ...artifact });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'embed') {
      const artifact = parseEmbedArtifact(parsed);
      if (artifact) {
        visuals.push({ kind: 'embed', ...artifact });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    } else if (type === 'followups') {
      const suggestions = parseFollowups(parsed);
      if (suggestions) {
        visuals.push({ kind: 'followups', suggestions });
        replacements.push({ from: full, to: `\n\n[[VISUAL:${visuals.length - 1}]]\n\n` });
      }
    }
  }

  let output = source;
  for (const { from, to } of replacements) {
    output = output.replace(from, to);
  }

  return { text: output, visuals };
}

/** Extracts the ordered markers left in the Markdown after parsing. */
export function splitByVisualMarkers(
  markdown: string
): Array<{ type: 'text'; value: string } | { type: 'visual'; index: number }> {
  const parts: Array<{ type: 'text'; value: string } | { type: 'visual'; index: number }> = [];
  const re = /\[\[VISUAL:(\d+)\]\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(markdown)) !== null) {
    const before = markdown.slice(lastIndex, match.index);
    if (before.trim()) parts.push({ type: 'text', value: before });
    parts.push({ type: 'visual', index: Number(match[1]) });
    lastIndex = match.index + match[0].length;
  }

  const rest = markdown.slice(lastIndex);
  if (rest.trim()) parts.push({ type: 'text', value: rest });

  return parts;
}
