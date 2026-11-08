/**
 * Pure helpers + static descriptors for the Generator Studio wizard (DEBT-04 decomposition).
 *
 * Extracted verbatim from `src/components/GeneratorStudioView.tsx` — no behavior change. These
 * carry no React and close over no component state, so they live here with a co-located test.
 */
import type {
  DifficultyLevel,
  OutputLanguage,
  QuestionType,
  StudentFamiliarity
} from '../db/database';
import {
  DEFAULT_MODEL_ID,
  formatPrice,
  normalizeOpenRouterModelId,
  type ModelPricingInfo
} from './aiPricing';
import { languageInfo } from './languages';
import type { SelectOption } from '../components/ui/CustomSelect';

export const QUESTION_TYPE_OPTIONS: Array<{
  id: QuestionType;
  label: string;
  desc: string;
}> = [
  {
    id: 'parametric',
    label: 'Parametric Variable Templates',
    desc: 'Generates formula-driven templates ({{var}}) that mutate numbers and recompute steps on every retry without AI.'
  },
  {
    id: 'mcq_single',
    label: 'Multiple Choice (Single Select)',
    desc: 'Standard 4-option exam items with shuffled distractors and step-by-step rationale.'
  },
  {
    id: 'mcq_multi',
    label: 'Multiple Choice (Multi-Select)',
    desc: 'Rigorous analytical questions requiring 2–3 exact valid statements.'
  },
  {
    id: 'numerical',
    label: 'Numerical / Calculation Input',
    desc: 'Direct numeric entry graded within ±3–5% precision tolerance with full formula derivation.'
  },
  {
    id: 'true_false',
    label: 'True / False Verification',
    desc: 'Rapid conceptual verification against core theorems and definitions.'
  },
  {
    id: 'fill_blank',
    label: 'Fill in the Blank',
    desc: 'Stem with [[blank]] markers. Graded against exact accepted variants — spelling counts.'
  },
  {
    id: 'matching',
    label: 'Matching Pairs',
    desc: 'Left/right pairs. Partial credit for each correctly matched pair.'
  },
  {
    id: 'short_answer',
    label: 'Short Answer (Rubric)',
    desc: 'A short concept answer graded offline against keywords and synonyms — no AI at mark time.'
  }
];

// Cheap, specialised sub-agent models. `label` stays short so the trigger never truncates in a
// narrow column. Prices are NOT stored here: they come from the live OpenRouter catalog at render
// time, so the dropdown always shows what OpenRouter charges today. `note` is capability only.
export const SUB_AGENT_TEXT_MODELS: Array<{ value: string; label: string; note?: string }> = [
  { value: 'google/gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', note: 'multilingual' },
  { value: 'openai/gpt-5-nano', label: 'GPT-5 Nano' },
  { value: 'qwen/qwen3-235b-a22b-2507', label: 'Qwen3 235B' },
  { value: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
  { value: 'mistralai/mistral-small-3.2-24b-instruct', label: 'Mistral Small 3.2' }
];
export const SUB_AGENT_VISION_MODELS: Array<{ value: string; label: string; note?: string }> = [
  { value: 'google/gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', note: 'image + PDF' },
  { value: 'openai/gpt-4.1-nano', label: 'GPT-4.1 Nano', note: 'image' },
  { value: 'mistralai/mistral-small-3.2-24b-instruct', label: 'Mistral Small 3.2', note: 'image' }
];

/** Dropdown options with the live OpenRouter price line; the trigger shows only `label`. */
export function subAgentOptions(
  models: Array<{ value: string; label: string; note?: string }>,
  catalog: ModelPricingInfo[]
): SelectOption[] {
  return models.map((m) => {
    const info = catalog.find((c) => c.id === m.value);
    const priceLine =
      info && info.priceKnown !== false
        ? `${formatPrice(info.inputPer1M)} in / ${formatPrice(info.outputPer1M)} out per 1M`
        : 'Price unavailable';
    return {
      value: m.value,
      label: m.label,
      description: m.note ? `${priceLine} · ${m.note}` : priceLine
    };
  });
}

/** Short display name for a sub-agent model id; falls back to the raw id for custom values. */
export function subAgentShortName(modelId: string): string {
  const option = [...SUB_AGENT_TEXT_MODELS, ...SUB_AGENT_VISION_MODELS].find(
    (o) => o.value === modelId
  );
  return option?.label ?? normalizeOpenRouterModelId(modelId);
}

export function renderCliProgressBar(
  current: number,
  total: number,
  barLength: number = 14
): string {
  const safeTotal = Math.max(1, total);
  const pct = Math.min(100, Math.round((current / safeTotal) * 100));
  const filled = Math.round((barLength * pct) / 100);
  const empty = Math.max(0, barLength - filled);
  const bar = '█'.repeat(filled) + '░'.repeat(empty);
  return `[${bar}] ${String(pct).padStart(3, ' ')}% (${current}/${safeTotal} Qs)`;
}

/**
 * OpenRouter free-tier pacing.
 *
 * The documented limit is 20 requests/minute (and 50/day until 10 credits are purchased), not
 * 1 req/min. The old 60-second spacing turned a 10-batch compile into a nine-minute wait for
 * headroom that was never needed. 4s is 15/min — inside the documented cap with a little room
 * for the extra request a retry costs.
 */
export const FREE_TIER_INTERVAL_SEC = 4;
export const FREE_TIER_UPSTREAM_COOLDOWN_SEC = 10;

/** The model a rate-limited compile suggests switching to. */
export const RATE_LIMIT_FALLBACK_MODEL_ID = 'google/gemini-2.5-flash';

/**
 * Model named by the rate-limit error and offered by its recovery button (both read this, so
 * they always match). Never the model that just hit the limit.
 */
export function rateLimitFallbackModelId(rateLimitedModelId: string): string {
  return normalizeOpenRouterModelId(rateLimitedModelId) === RATE_LIMIT_FALLBACK_MODEL_ID
    ? DEFAULT_MODEL_ID
    : RATE_LIMIT_FALLBACK_MODEL_ID;
}

/**
 * Scanned-PDF pages per /api/vision-ocr request. One request used to carry up to 30 page
 * images, which could pass the worker's 20 MB body cap; 4 JPEG pages stay far below it.
 */
export const OCR_PAGES_PER_REQUEST = 4;

/** Sequential OCR requests for a list of page images, with 1-based page numbers. */
export function ocrPageChunks<T>(
  pages: T[],
  perRequest: number = OCR_PAGES_PER_REQUEST
): Array<{ firstPage: number; lastPage: number; pages: T[] }> {
  const size = Math.max(1, Math.floor(perRequest) || 1);
  const chunks: Array<{ firstPage: number; lastPage: number; pages: T[] }> = [];
  for (let start = 0; start < pages.length; start += size) {
    const slice = pages.slice(start, start + size);
    chunks.push({ firstPage: start + 1, lastPage: start + slice.length, pages: slice });
  }
  return chunks;
}

/**
 * The worker labels OCR text by page position within one request ("[Page 1–3]"). Shifts those
 * labels by `pageOffset` so text from later requests keeps its real page numbers.
 */
export function offsetOcrPageLabels(text: string, pageOffset: number): string {
  if (!pageOffset) return text;
  return text.replace(
    /^\[Page (\d+)–(\d+)\]/gm,
    (_label, first: string, last: string) =>
      `[Page ${Number(first) + pageOffset}–${Number(last) + pageOffset}]`
  );
}

// ---------------------------------------------------------------------------
// New-bank wizard draft (sessionStorage). Only light inputs: never files, transcripts or keys.
// ---------------------------------------------------------------------------

export const STUDIO_DRAFT_STORAGE_KEY = 'practiceexam:studio-draft-v1';

/** Longer pasted notes are left out of the draft, so a restore is never silently cut short. */
export const STUDIO_DRAFT_MAX_NOTES_CHARS = 200_000;

export interface StudioDraft {
  bankTitle: string;
  subjectCode: string;
  pastedText: string;
  selectedTypes: QuestionType[];
  targetQuestionCount: number;
  /** Only when the student picked it; otherwise the Settings default applies on restore. */
  outputLanguage?: OutputLanguage;
  selectedLanguages: string[];
  difficulty: DifficultyLevel | 'mixed';
  studentFamiliarity?: StudentFamiliarity;
  studentHobby: string;
}

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultDraftStorage(): DraftStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    // Reading `sessionStorage` itself throws when storage is blocked.
    return null;
  }
}

const OUTPUT_LANGUAGES: OutputLanguage[] = ['en', 'bilingual', 'my'];
const DIFFICULTIES: Array<DifficultyLevel | 'mixed'> = [
  'mixed',
  'foundation',
  'exam_level',
  'challenging'
];
const FAMILIARITIES: StudentFamiliarity[] = ['beginner', 'intermediate', 'advanced'];

/** Keeps only well-formed fields, so an old or edited draft can never put the wizard in a bad state. */
export function sanitizeStudioDraft(value: unknown): Partial<StudioDraft> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const draft: Partial<StudioDraft> = {};
  if (typeof raw.bankTitle === 'string') draft.bankTitle = raw.bankTitle;
  if (typeof raw.subjectCode === 'string') draft.subjectCode = raw.subjectCode;
  if (typeof raw.pastedText === 'string' && raw.pastedText.length <= STUDIO_DRAFT_MAX_NOTES_CHARS) {
    draft.pastedText = raw.pastedText;
  }
  if (Array.isArray(raw.selectedTypes)) {
    const known = new Set<string>(QUESTION_TYPE_OPTIONS.map((o) => o.id));
    const types = Array.from(new Set(raw.selectedTypes)).filter(
      (t): t is QuestionType => typeof t === 'string' && known.has(t)
    );
    if (types.length > 0) draft.selectedTypes = types;
  }
  if (
    typeof raw.targetQuestionCount === 'number' &&
    Number.isInteger(raw.targetQuestionCount) &&
    raw.targetQuestionCount >= 1 &&
    raw.targetQuestionCount <= 1000
  ) {
    draft.targetQuestionCount = raw.targetQuestionCount;
  }
  if (OUTPUT_LANGUAGES.includes(raw.outputLanguage as OutputLanguage)) {
    draft.outputLanguage = raw.outputLanguage as OutputLanguage;
  }
  if (Array.isArray(raw.selectedLanguages)) {
    const codes = Array.from(new Set(raw.selectedLanguages)).filter(
      (c): c is string => typeof c === 'string' && Boolean(languageInfo(c))
    );
    if (codes.length > 0) draft.selectedLanguages = codes;
  }
  if (DIFFICULTIES.includes(raw.difficulty as DifficultyLevel | 'mixed')) {
    draft.difficulty = raw.difficulty as DifficultyLevel | 'mixed';
  }
  if (FAMILIARITIES.includes(raw.studentFamiliarity as StudentFamiliarity)) {
    draft.studentFamiliarity = raw.studentFamiliarity as StudentFamiliarity;
  }
  if (typeof raw.studentHobby === 'string') draft.studentHobby = raw.studentHobby.slice(0, 60);
  return draft;
}

export function readStudioDraft(
  storage: DraftStorage | null = defaultDraftStorage()
): Partial<StudioDraft> | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(STUDIO_DRAFT_STORAGE_KEY);
    return raw ? sanitizeStudioDraft(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeStudioDraft(
  draft: StudioDraft,
  storage: DraftStorage | null = defaultDraftStorage()
): void {
  if (!storage) return;
  const stored: Partial<StudioDraft> =
    draft.pastedText.length > STUDIO_DRAFT_MAX_NOTES_CHARS
      ? { ...draft, pastedText: undefined }
      : draft;
  try {
    storage.setItem(STUDIO_DRAFT_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Quota exceeded or storage blocked: the draft is simply not kept.
  }
}

export function clearStudioDraft(storage: DraftStorage | null = defaultDraftStorage()): void {
  try {
    storage?.removeItem(STUDIO_DRAFT_STORAGE_KEY);
  } catch {
    // Storage blocked: nothing to clear.
  }
}

// ---------------------------------------------------------------------------
// Files, transcripts and webpage text are never written to storage. This tab-scoped mark only
// remembers that some were added on a studio route, so a reload on step 2 can say they are
// gone instead of compiling from the notes alone without a word.
// ---------------------------------------------------------------------------

export const STUDIO_SOURCES_MARK_KEY = 'practiceexam:studio-unsaved-sources-v1';

export function markStudioSources(
  route: string,
  hasSources: boolean,
  storage: DraftStorage | null = defaultDraftStorage()
): void {
  if (!storage) return;
  try {
    if (hasSources) storage.setItem(STUDIO_SOURCES_MARK_KEY, route);
    else if (storage.getItem(STUDIO_SOURCES_MARK_KEY) === route) {
      storage.removeItem(STUDIO_SOURCES_MARK_KEY);
    }
  } catch {
    // Storage blocked: the notice after a reload is simply not shown.
  }
}

/** True when files or links had been added on `route` earlier in this tab. */
export function hadStudioSources(
  route: string,
  storage: DraftStorage | null = defaultDraftStorage()
): boolean {
  try {
    return storage?.getItem(STUDIO_SOURCES_MARK_KEY) === route;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// "Compile running" marker (sessionStorage). Written when a compile starts and cleared when it
// ends, so a page that was closed or reloaded mid-compile can say what happened on return.
// ---------------------------------------------------------------------------

export const COMPILE_MARKER_KEY = 'practiceexam:compile-running-v1';

export interface CompileMarker {
  /** The studio route that started the compile (`/create` or `/banks/:id/expand`). */
  route: string;
  /** The bank the batches are saved into; set once the first batch is saved. */
  bankId?: string;
  title: string;
  targetCount: number;
  startedAt: number;
}

export function writeCompileMarker(
  marker: CompileMarker,
  storage: DraftStorage | null = defaultDraftStorage()
): void {
  try {
    storage?.setItem(COMPILE_MARKER_KEY, JSON.stringify(marker));
  } catch {
    // Storage blocked or full: nothing to recover from later.
  }
}

export function readCompileMarker(
  storage: DraftStorage | null = defaultDraftStorage()
): CompileMarker | null {
  try {
    const raw = storage?.getItem(COMPILE_MARKER_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<CompileMarker> | null;
    if (!value || typeof value.route !== 'string' || typeof value.title !== 'string') return null;
    return {
      route: value.route,
      bankId: typeof value.bankId === 'string' && value.bankId ? value.bankId : undefined,
      title: value.title,
      targetCount:
        typeof value.targetCount === 'number' && Number.isFinite(value.targetCount)
          ? value.targetCount
          : 0,
      startedAt: typeof value.startedAt === 'number' ? value.startedAt : 0
    };
  } catch {
    return null;
  }
}

export function clearCompileMarker(storage: DraftStorage | null = defaultDraftStorage()): void {
  try {
    storage?.removeItem(COMPILE_MARKER_KEY);
  } catch {
    // Storage blocked: nothing to clear.
  }
}

/**
 * Browsers report a request that never reached the server as "Failed to fetch" (Chrome),
 * "NetworkError when attempting to fetch resource." (Firefox) or "Load failed" (Safari).
 * Those mean nothing to a student, so they are replaced with what to do.
 */
export const NETWORK_ERROR_MESSAGE =
  "Couldn't reach the server. Check your internet connection and try again.";

export function plainNetworkError(message: string | null | undefined): string {
  const text = (message || '').trim();
  if (
    /failed to fetch|networkerror|network request failed|load failed|network connection was lost|err_internet_disconnected/i.test(
      text
    )
  ) {
    return NETWORK_ERROR_MESSAGE;
  }
  return text;
}

/** Upload sizes as students read them: "850 KB", "1.2 MB". */
export function formatUploadSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}
