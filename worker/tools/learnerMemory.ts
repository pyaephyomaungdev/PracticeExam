/**
 * AI condensation of a bank's learner memory.
 *
 * Raw misconception entries are accumulated for free on the client; this endpoint is the one
 * paid step: a cheap model call that folds the pending entries into a compact summary the
 * tutor can hold in its system prompt. Runs on the student's own key, like the rest of chat.
 */

import { HttpError } from './guards';
import { callOpenRouterJson } from './openrouterJson';

export const LEARNER_MEMORY_LIMITS = {
  maxEntries: 40,
  maxEntryChars: 320,
  maxTopicChars: 120,
  maxSummaryChars: 2000
} as const;

export interface CondenseMemoryRequest {
  previousSummary?: string;
  entries: Array<{ topic: string; note: string }>;
  model?: string;
}

/** Validates and clamps a condense request. Throws HttpError on structurally invalid input. */
export function sanitizeCondenseMemoryRequest(raw: unknown): CondenseMemoryRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  const b = raw as Record<string, unknown>;

  const rawEntries = Array.isArray(b.entries) ? b.entries : [];
  const entries = rawEntries
    .slice(0, LEARNER_MEMORY_LIMITS.maxEntries)
    .map((e: unknown) => {
      const entry = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
      const topic =
        typeof entry.topic === 'string'
          ? entry.topic.slice(0, LEARNER_MEMORY_LIMITS.maxTopicChars).trim()
          : '';
      const note =
        typeof entry.note === 'string'
          ? entry.note.slice(0, LEARNER_MEMORY_LIMITS.maxEntryChars).trim()
          : '';
      return topic && note ? { topic, note } : null;
    })
    .filter((e): e is { topic: string; note: string } => e !== null);

  if (entries.length === 0) {
    throw new HttpError(400, 'At least one non-empty misconception entry is required.');
  }

  const previousSummary =
    typeof b.previousSummary === 'string' && b.previousSummary.trim()
      ? b.previousSummary.slice(0, LEARNER_MEMORY_LIMITS.maxSummaryChars)
      : undefined;

  return {
    previousSummary,
    entries,
    model: typeof b.model === 'string' ? b.model.slice(0, 120) : undefined
  };
}

/**
 * Builds the condensation prompt. The summary must stay in the dominant language of the
 * entries — a Burmese student's remarks produce a Burmese summary the tutor can quote back.
 */
export function buildCondensePrompt(
  entries: ReadonlyArray<{ topic: string; note: string }>,
  previousSummary?: string
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    "You maintain a tutor's memory of one student's recurring misconceptions for a single course.",
    'Merge the given misconception entries (and any previous summary) into ONE compact running summary.',
    'Rules:',
    '- Group by topic; state the trap, not the whole question text.',
    '- Drop duplicates and anything already covered; newest observations win on conflicts.',
    '- Keep it under 180 words. Plain text bullets, no headings, no markdown emphasis.',
    '- Write in the language most of the entries use (keep technical terms and math in LaTeX).',
    '- Never invent misconceptions that are not supported by the entries.',
    'Reply with JSON only: {"summary": "..."}'
  ].join('\n');

  const entryLines = entries.map((e) => `- [${e.topic}] ${e.note}`).join('\n');

  const userPrompt = previousSummary
    ? `<previous_summary>\n${previousSummary}\n</previous_summary>\n\n<new_entries>\n${entryLines}\n</new_entries>`
    : `<entries>\n${entryLines}\n</entries>`;

  return { systemPrompt, userPrompt };
}

export interface CondenseMemoryResult {
  summary: string;
  modelUsed: string;
  costUsd: number;
}

/** Runs the condensation call against the student's own OpenRouter key. */
export async function condenseLearnerMemory(params: {
  apiKey: string;
  chosenModel: string;
  request: CondenseMemoryRequest;
}): Promise<CondenseMemoryResult> {
  const { systemPrompt, userPrompt } = buildCondensePrompt(
    params.request.entries,
    params.request.previousSummary
  );

  const result = await callOpenRouterJson({
    apiKey: params.apiKey,
    model: params.chosenModel,
    systemPrompt,
    userPrompt,
    temperature: 0.2,
    maxTokens: 1500,
    appTitle: 'PracticeExam Learner Memory'
  });

  let summary: string | null = null;
  try {
    const parsed = JSON.parse(result.content) as { summary?: unknown };
    if (typeof parsed?.summary === 'string' && parsed.summary.trim()) {
      summary = parsed.summary.trim().slice(0, LEARNER_MEMORY_LIMITS.maxSummaryChars);
    }
  } catch {
    summary = null;
  }
  // A model that ignored the JSON contract still usually produced the prose itself.
  if (!summary && result.content.trim()) {
    const text = result.content.trim();
    summary = text.length <= LEARNER_MEMORY_LIMITS.maxSummaryChars ? text : null;
  }
  if (!summary) {
    throw new HttpError(502, 'The memory condensation came back empty.');
  }

  return { summary, modelUsed: result.modelUsed, costUsd: result.costUsd };
}
