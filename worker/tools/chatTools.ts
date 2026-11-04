/**
 * Tool calling for Tutor Q (ChatGPT/Claude-style function calling).
 *
 * The tutor may call five client-executed tools instead of (or alongside) emitting pe: widget
 * blocks: web search, exact calculation, JavaScript execution, a lookup into the student's own
 * question bank, and structured artifact creation. The worker's job is only to (a) declare the
 * tools to OpenRouter, (b) pass model tool-call decisions back to the client, and (c) host the
 * one tool that genuinely needs a server — web search.
 *
 * The pe: fenced-block system stays as the universal fallback: models without tool support
 * still produce every widget, so nothing regresses.
 */

import { HttpError } from './guards';

export const CHAT_TOOL_NAMES = [
  'web_search',
  'calculator',
  'run_javascript',
  'lookup_bank',
  'create_artifact',
  'read_webpage',
  'youtube_transcript',
  'formula_sheet',
  'save_flashcard'
] as const;

export type ChatToolName = (typeof CHAT_TOOL_NAMES)[number];

export function isChatToolName(value: unknown): value is ChatToolName {
  return typeof value === 'string' && (CHAT_TOOL_NAMES as readonly string[]).includes(value);
}

/**
 * The chat tool registry — the single place a tool is declared.
 *
 * To ship a NEW tool: add one entry here (schema + prompt hint), one executor in
 * src/lib/chatTools.ts (client-side run + chip summary), and optionally an icon mapping in
 * `toolChipMeta`. The OpenRouter payload and the system-prompt section are GENERATED from this
 * list, so nothing else needs touching.
 */
export interface ChatToolDefinition {
  name: ChatToolName;
  description: string;
  parameters: Record<string, unknown>;
  /** One line injected into the tutor's system prompt under "Tools you can call". */
  promptHint: string;
}

export const CHAT_TOOL_DEFINITIONS: ChatToolDefinition[] = [
  {
    name: 'web_search',
    description:
      'Search public academic sources (GitHub, StackExchange, Wikipedia) for course material, past exams, or facts beyond the provided material. Use sparingly — prefer the supplied material when it answers the question.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The search query, 2-8 words' }
      },
      required: ['query']
    },
    promptHint:
      'web_search(query): only for facts clearly beyond the supplied material, at most once per reply.'
  },
  {
    name: 'calculator',
    description:
      'Evaluate an arithmetic expression exactly instead of computing it in your head. Use for ANY non-trivial arithmetic in an explanation, and to verify a worked step before stating it.',
    parameters: {
      type: 'object',
      properties: {
        expression: {
          type: 'string',
          description: 'Arithmetic expression, e.g. "(3 * 7 + 12) / 2" or "sqrt(2) * 10"'
        }
      },
      required: ['expression']
    },
    promptHint:
      'calculator(expression): use it for ANY arithmetic you did not already verify — never guess a number in a derivation.'
  },
  {
    name: 'run_javascript',
    description:
      'Execute a short JavaScript snippet to verify code behaviour, simulate an algorithm, or sanity-check a computation before presenting it. Runs in an offline sandbox: no network, no storage, no DOM — snippets that reference fetch or databases are rejected.',
    parameters: {
      type: 'object',
      properties: {
        code: {
          type: 'string',
          description:
            'JavaScript to execute. console.log output and the last expression value are returned.'
        }
      },
      required: ['code']
    },
    promptHint: 'run_javascript(code): verify code or simulate an algorithm before presenting it.'
  },
  {
    name: 'lookup_bank',
    description:
      "Search the student's own question bank for questions by topic or text. Use to ground answers in their actual material ('show me my weakest topic questions') or to reference how their exam words things.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topic or text to search for' }
      },
      required: ['query']
    },
    promptHint:
      "lookup_bank(query): ground answers in the student's actual questions; cite their serial codes."
  },
  {
    name: 'create_artifact',
    description:
      'Open a large interactive artifact in the side preview (canvas). Use for artifacts bigger than a chat widget: a full HTML demo, a step-by-step walkthrough, a quiz set, or an interactive playground.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Artifact title, max 120 chars' },
        kind: {
          type: 'string',
          enum: ['html', 'steps', 'quiz', 'playground'],
          description: 'The artifact type'
        },
        payload: {
          type: 'object',
          description:
            'For html: {"html": "complete self-contained document, inline CSS/JS only"}. For steps: {"mode":"sequential","steps":[{"id","label","detail?","latex?"}],"edges?":[...]}. For quiz: {"questions":[{"prompt","options","correctIndex","explanation?","serialCode?"}]}. For playground: the playground spec.',
          additionalProperties: true
        }
      },
      required: ['title', 'kind', 'payload']
    },
    promptHint:
      'create_artifact(title, kind, payload): for a large interactive (full HTML demo, long walkthrough, big quiz set), open it as a side artifact instead of a chat widget. Payload shapes match the pe: blocks.'
  },
  {
    name: 'read_webpage',
    description:
      'Fetch and extract the readable text of a public course webpage, syllabus, OpenStax chapter, or documentation page the student gives you. HTTPS public URLs only.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The full https:// URL to read' }
      },
      required: ['url']
    },
    promptHint:
      'read_webpage(url): when the student links a syllabus, chapter, or doc page — read it before answering about it.'
  },
  {
    name: 'youtube_transcript',
    description:
      'Pull the timestamped transcript of a YouTube lecture so you can answer questions about what the lecturer said. Accepts a watch URL, youtu.be link, or video ID.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'YouTube watch URL, youtu.be link, or video ID' }
      },
      required: ['url']
    },
    promptHint:
      'youtube_transcript(url): when the student asks about a specific lecture video — quote or cite timestamps.'
  },
  {
    name: 'formula_sheet',
    description:
      "Look up formulas from the student's bank's curated formula cheat sheet by name or concept. Prefer this over recalling a formula from memory when the bank provides one.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Formula name, concept, or variable to find' }
      },
      required: ['query']
    },
    promptHint:
      "formula_sheet(query): check the bank's own cheat sheet before quoting a formula — use its exact LaTeX."
  },
  {
    name: 'save_flashcard',
    description:
      "Save a flashcard into the student's spaced-repetition review deck when they explicitly ask to remember something ('make me a card for this'). Do NOT save cards unprompted.",
    parameters: {
      type: 'object',
      properties: {
        front: { type: 'string', description: 'The prompt side, max 400 chars' },
        back: { type: 'string', description: 'The answer side, max 1200 chars' },
        topic: { type: 'string', description: 'Optional topic label' }
      },
      required: ['front', 'back']
    },
    promptHint:
      'save_flashcard(front, back, topic?): only when the student asks to save a card — it lands in their SM-2 review deck due tomorrow.'
  }
];

/** OpenRouter function-tool schemas, generated from the registry. */
export const CHAT_TOOLS = CHAT_TOOL_DEFINITIONS.map((definition) => ({
  type: 'function' as const,
  function: {
    name: definition.name,
    description: definition.description,
    parameters: definition.parameters
  }
}));

/** Extra system-prompt section injected when the request enables tools — generated from the registry. */
export function buildChatToolsPromptAddendum(): string {
  const hints = CHAT_TOOL_DEFINITIONS.map((d) => `- ${d.promptHint}`).join('\n');
  return `

## Tools you can call
You can call functions instead of only emitting text:
${hints}
- After tool results come back, continue your answer normally. At most three tool rounds per reply.
  Never mention the machinery — just say naturally what you looked up or verified.`;
}

export interface ChatToolCall {
  id: string;
  name: string;
  /** Raw JSON arguments as emitted by the model (validated at execution time). */
  argsJson: string;
}

export const CHAT_TOOL_LIMITS = {
  maxCallsPerTurn: 6,
  maxCallIdChars: 120,
  maxArgsJsonChars: 30_000
} as const;

/**
 * Validates the accumulated tool_calls of one streamed turn. Individual malformed calls are
 * dropped; a turn with none valid returns an empty list so the stream can fall back to text.
 */
export function sanitizeChatToolCalls(raw: unknown): ChatToolCall[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const calls: ChatToolCall[] = [];
  for (const entry of raw.slice(0, CHAT_TOOL_LIMITS.maxCallsPerTurn)) {
    const call = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
    const fn = (call.function && typeof call.function === 'object' ? call.function : {}) as Record<
      string,
      unknown
    >;
    const id = typeof call.id === 'string' ? call.id.slice(0, CHAT_TOOL_LIMITS.maxCallIdChars) : '';
    // Two shapes reach this validator: OpenRouter's nested {function:{name, arguments}} while
    // reassembling a stream, and the flat {name, argsJson} stored on a replayed assistant turn.
    const name =
      typeof fn.name === 'string' ? fn.name : typeof call.name === 'string' ? call.name : '';
    const argsJson =
      typeof fn.arguments === 'string'
        ? fn.arguments.slice(0, CHAT_TOOL_LIMITS.maxArgsJsonChars)
        : typeof call.argsJson === 'string'
          ? call.argsJson.slice(0, CHAT_TOOL_LIMITS.maxArgsJsonChars)
          : '';
    if (!id || !isChatToolName(name) || !argsJson || seen.has(id)) continue;
    seen.add(id);
    calls.push({ id, name, argsJson });
  }
  return calls;
}

/** Validates the arguments of the chat web-search tool endpoint. */
export function sanitizeChatWebSearch(raw: unknown): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  const query = (raw as Record<string, unknown>).query;
  const cleaned = typeof query === 'string' ? query.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  if (!cleaned) throw new HttpError(400, 'A non-empty "query" is required.');
  return cleaned;
}
