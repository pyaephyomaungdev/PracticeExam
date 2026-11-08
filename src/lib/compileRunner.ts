/**
 * Compile-runner types + pure progress-label derivation (DEBT-04/07 decomposition).
 *
 * Extracted verbatim from `GeneratorStudioView.tsx`. `deriveCompileLabels` is a pure function of
 * the values the view already computed each render (no React, no state writes), so the step
 * status/description strings can be unit-tested and the view stays a thin consumer.
 */
import { IMAGES_PER_COMPILE_BATCH, normalizeOpenRouterModelId } from './aiPricing';
import {
  FREE_TIER_INTERVAL_SEC,
  FREE_TIER_UPSTREAM_COOLDOWN_SEC,
  plainNetworkError,
  rateLimitFallbackModelId,
  renderCliProgressBar
} from './generatorStudioHelpers';
import { languageInfo } from './languages';
import { normalizeSolutionSteps } from './parametricEngine';
import { normalizeQuestionRecord, validateQuestionRecord } from './questionQuality';
import { safeFetchJson } from './utils';
import type {
  DifficultyLevel,
  FormulaSheetItem,
  OutputLanguage,
  QuestionBankRecord,
  QuestionRecord,
  QuestionSourceType,
  QuestionType,
  ToolId,
  WebSearchSourceItem
} from '../db/database';

export interface CompileProgressState {
  stage: 'idle' | 'researching' | 'balancing' | 'generating' | 'saving' | 'done';
  currentBatch: number;
  totalBatches: number;
  generatedCount: number;
  targetCount: number;
  coveredSourcesCount: number;
  totalSegmentsCount: number;
  discoveredWebSourcesCount: number;
  statusMessage: string;
}

export const INITIAL_COMPILE_PROGRESS: CompileProgressState = {
  stage: 'idle',
  currentBatch: 0,
  totalBatches: 1,
  generatedCount: 0,
  targetCount: 100,
  coveredSourcesCount: 0,
  totalSegmentsCount: 0,
  discoveredWebSourcesCount: 0,
  statusMessage: ''
};

export type StepStatus = 'done' | 'active' | 'pending';

export interface CompileLabels {
  step1Status: StepStatus;
  step2Status: StepStatus;
  step3Status: StepStatus;
  step4Status: StepStatus;
  progressPercent: number;
  step1Description: string;
  step2Description: string;
  step3Description: string;
  step4Description: string;
}

export interface DeriveCompileLabelsArgs {
  compileProgress: CompileProgressState;
  enableWebSearch: boolean;
  safeQuestionCount: number;
  selectedModel: string;
  /** Counts used only for the "done" descriptions. */
  parsedFilesCount: number;
  youtubeTranscriptsCount: number;
  hasPastedText: boolean;
  discoveredWebSourcesCount: number;
  /** The research pass failed or was not allowed, so this run uses the notes only. */
  researchSkipped?: boolean;
}

/**
 * Computes the four wizard-step statuses, the overall progress bar percentage, and each step's
 * description string from the current compile progress. Behavior-identical to the inline logic.
 */
export function deriveCompileLabels(args: DeriveCompileLabelsArgs): CompileLabels {
  const {
    compileProgress,
    enableWebSearch,
    safeQuestionCount,
    selectedModel,
    parsedFilesCount,
    youtubeTranscriptsCount,
    hasPastedText,
    discoveredWebSourcesCount
  } = args;

  const step1Status: StepStatus =
    compileProgress.stage === 'balancing'
      ? 'active'
      : ['generating', 'saving', 'done'].includes(compileProgress.stage)
        ? 'done'
        : 'pending';

  const step2Status: StepStatus = !enableWebSearch
    ? 'done'
    : compileProgress.stage === 'researching'
      ? 'active'
      : ['balancing', 'generating', 'saving', 'done'].includes(compileProgress.stage)
        ? 'done'
        : 'pending';

  const step3Status: StepStatus =
    compileProgress.stage === 'generating'
      ? 'active'
      : ['saving', 'done'].includes(compileProgress.stage)
        ? 'done'
        : 'pending';

  const step4Status: StepStatus =
    compileProgress.stage === 'saving'
      ? 'active'
      : compileProgress.stage === 'done'
        ? 'done'
        : 'pending';

  const progressPercent = (() => {
    if (compileProgress.stage === 'done') return 100;
    if (compileProgress.stage === 'saving') return 96;
    if (compileProgress.stage === 'researching') return 6;
    if (compileProgress.stage === 'balancing') return 12;
    if (compileProgress.stage === 'generating') {
      const total = compileProgress.targetCount || safeQuestionCount || 100;
      const questionPortion = (compileProgress.generatedCount / total) * 80;
      const batchPortion =
        compileProgress.totalBatches > 0
          ? ((compileProgress.currentBatch - 1) / compileProgress.totalBatches) *
            (80 / compileProgress.totalBatches)
          : 0;
      return Math.min(95, Math.max(15, Math.round(14 + questionPortion + batchPortion)));
    }
    return 0;
  })();

  const step1Description = (() => {
    if (step1Status === 'done') {
      const sourceCount =
        compileProgress.coveredSourcesCount ||
        parsedFilesCount ||
        (youtubeTranscriptsCount > 0 ? youtubeTranscriptsCount : 0) ||
        (hasPastedText ? 1 : 0);
      const segmentCount = compileProgress.totalSegmentsCount
        ? `${compileProgress.totalSegmentsCount.toLocaleString()} segments`
        : 'all segments';
      return `Balanced ${sourceCount > 0 ? `${sourceCount} source(s)` : 'course material'} (${segmentCount}) evenly across ${compileProgress.totalBatches} compilation batch(es).`;
    }
    return 'Analyzing uploaded files, textbooks, and lecture transcripts across all batches to ensure balanced syllabus coverage...';
  })();

  const step2Description = (() => {
    if (args.researchSkipped) {
      return 'Web research was skipped for this run. Generating exam questions from your course notes and documents only.';
    }
    if (!enableWebSearch) {
      return 'Web search disabled. Generating exam questions directly from your uploaded course notes and documents.';
    }
    if (step2Status === 'done') {
      const count = compileProgress.discoveredWebSourcesCount || discoveredWebSourcesCount;
      return `Discovered ${count} online past-exam reference(s). Integrated problem patterns and syllabus benchmarks.`;
    }
    return 'Searching university exam archives and past paper problem banks online to match authentic test formats...';
  })();

  const step3Description = (() => {
    if (step3Status === 'done') {
      // A short run is reported as short: "All 37" read as if 37 had been asked for.
      const generated = compileProgress.generatedCount;
      const counted =
        generated < safeQuestionCount ? `${generated} of ${safeQuestionCount}` : `All ${generated}`;
      return `${counted} questions verified with step-by-step logic, formula cheat sheets, and diagrams.`;
    }
    if (step3Status === 'active') {
      return `Compiling Batch ${compileProgress.currentBatch} of ${compileProgress.totalBatches} via ${normalizeOpenRouterModelId(selectedModel)} (${compileProgress.generatedCount} / ${safeQuestionCount} questions ready)...`;
    }
    return `Synthesizing ${safeQuestionCount} exam-level questions with step-by-step verified derivations and pedagogical tools.`;
  })();

  const step4Description = (() => {
    if (step4Status === 'done') {
      return 'All questions, formulas, and references saved to local browser storage (IndexedDB). Ready for 100% offline practice.';
    }
    return 'Compiling questions, formula cheat sheets, and offline assets into local browser storage...';
  })();

  return {
    step1Status,
    step2Status,
    step3Status,
    step4Status,
    progressPercent,
    step1Description,
    step2Description,
    step3Description,
    step4Description
  };
}

// ---------------------------------------------------------------------------
// Compile runner (plan-014 pure move out of GeneratorStudioView.handleCompileBank)
//
// The paid batch loop, retry + rate-limit cooldown, free-tier pacing, per-question
// validation pipeline, and per-round cost accumulation moved VERBATIM — the only
// substitutions are `setCompileLogs((prev) => [...prev, x])` → `onLog(x)`,
// `setCompileProgress((prev) => ({ ...prev, patch }))` → `onProgress(patch)`, and the
// plan-006 `compileCancelledRef.current` flag → `signal.aborted` at the identical check
// points. The component adapter wires the callbacks to the same setters in the same
// order, so the interleaved log/progress output is unchanged.
// ---------------------------------------------------------------------------

// Module-level guard: `isCompiling` state is per-mount, so re-entering /create could otherwise
// start a second concurrent compile (double-spending and interleaving IndexedDB writes).
let compileInFlight = false;

/** Web Locks name shared by every tab of this origin. */
export const COMPILE_LOCK_NAME = 'pe-compile';
/** localStorage heartbeat used where the Web Locks API is missing. */
export const COMPILE_HEARTBEAT_KEY = 'pe-compile-heartbeat';
/** sessionStorage id of this tab, so a reload can take over its own old heartbeat. */
export const COMPILE_TAB_ID_KEY = 'pe-compile-tab';
const HEARTBEAT_INTERVAL_MS = 10_000;
// Background tabs may run timers only once a minute, so a live compile can miss beats.
const HEARTBEAT_STALE_MS = 120_000;

export const COMPILE_RUNNING_ELSEWHERE_MESSAGE =
  'A compile is still running in another tab. Wait for it to finish, then try again.';

export interface CompileLease {
  release(): void;
}

export type CompileClaim =
  { ok: true; lease: CompileLease } | { ok: false; reason: 'this-tab' | 'other-tab' };

type LockStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface CompileLockEnv {
  locks?: Pick<LockManager, 'request'> | null;
  storage?: LockStorage | null;
  tabStorage?: LockStorage | null;
  now?: () => number;
}

function defaultLockEnv(): CompileLockEnv {
  const safe = <T>(read: () => T): T | null => {
    try {
      return read() ?? null;
    } catch {
      return null;
    }
  };
  return {
    locks: safe(() => (typeof navigator !== 'undefined' ? navigator.locks : null)),
    storage: safe(() => (typeof localStorage !== 'undefined' ? localStorage : null)),
    tabStorage: safe(() => (typeof sessionStorage !== 'undefined' ? sessionStorage : null))
  };
}

/** Holds the Web Lock until `release()`; resolves null when another tab holds it. */
function claimWebLock(locks: Pick<LockManager, 'request'>): Promise<CompileLease | null> {
  return new Promise((resolve, reject) => {
    let releaseLock: () => void = () => {};
    const held = new Promise<void>((done) => {
      releaseLock = done;
    });
    locks
      .request(COMPILE_LOCK_NAME, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          resolve(null);
          return;
        }
        resolve({ release: () => releaseLock() });
        await held;
      })
      .catch(reject);
  });
}

/** Fallback for browsers without Web Locks: a heartbeat that goes stale when its tab dies. */
function claimHeartbeat(env: CompileLockEnv): CompileLease | null {
  const storage = env.storage;
  if (!storage) return { release() {} };
  const now = env.now ?? Date.now;
  let tabId = '';
  try {
    tabId = env.tabStorage?.getItem(COMPILE_TAB_ID_KEY) || '';
    if (!tabId) {
      tabId = `tab-${now()}-${Math.random().toString(36).slice(2, 8)}`;
      env.tabStorage?.setItem(COMPILE_TAB_ID_KEY, tabId);
    }
  } catch {
    tabId = `tab-${now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
  try {
    const raw = storage.getItem(COMPILE_HEARTBEAT_KEY);
    const current = raw ? (JSON.parse(raw) as { owner?: unknown; at?: unknown }) : null;
    // This tab's own beat is left over from before a reload: nothing runs here now.
    const ownedHere = current?.owner === tabId;
    if (
      current &&
      !ownedHere &&
      typeof current.at === 'number' &&
      now() - current.at < HEARTBEAT_STALE_MS
    ) {
      return null;
    }
    const beat = () => {
      try {
        storage.setItem(COMPILE_HEARTBEAT_KEY, JSON.stringify({ owner: tabId, at: now() }));
      } catch {
        // Storage full or blocked: the same-tab guard still applies.
      }
    };
    beat();
    const timer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
    return {
      release: () => {
        clearInterval(timer);
        try {
          const latest = JSON.parse(storage.getItem(COMPILE_HEARTBEAT_KEY) || 'null');
          if (latest?.owner === tabId) storage.removeItem(COMPILE_HEARTBEAT_KEY);
        } catch {
          // Nothing to clean up.
        }
      }
    };
  } catch {
    return { release() {} };
  }
}

/**
 * Claims the single compile slot across every tab of this browser (Web Locks, with a
 * localStorage heartbeat where that API is missing). The old flag was per tab, so a second tab
 * could start a parallel paid compile. Call `lease.release()` in the caller's finally.
 */
export async function claimCompileRun(
  env: CompileLockEnv = defaultLockEnv()
): Promise<CompileClaim> {
  if (compileInFlight) return { ok: false, reason: 'this-tab' };
  compileInFlight = true;
  let lease: CompileLease | null;
  try {
    lease = env.locks ? await claimWebLock(env.locks) : claimHeartbeat(env);
  } catch {
    // The Web Locks call failed (for example an opaque origin): use the heartbeat instead.
    lease = claimHeartbeat(env);
  }
  if (!lease) {
    compileInFlight = false;
    return { ok: false, reason: 'other-tab' };
  }
  const held = lease;
  let released = false;
  return {
    ok: true,
    lease: {
      release: () => {
        if (released) return;
        released = true;
        held.release();
        compileInFlight = false;
      }
    }
  };
}

/** True while a compile started from this tab has not released its slot. */
export function isCompileRunActive(): boolean {
  return compileInFlight;
}

/** Everything the moved batch loop reads, pre-computed by the component adapter. */
export interface CompileInput {
  headers: Record<string, string>;
  batchSize: number;
  totalBatches: number;
  safeQuestionCount: number;
  effectiveChunks: string[];
  imageAttachments: Array<{ name: string; dataUrl: string }>;
  selectedTypes: QuestionType[];
  difficulty: DifficultyLevel | 'mixed';
  outputLanguage: OutputLanguage;
  selectedLanguages: string[];
  subjectTitle: string;
  subjectCode: string;
  selectedModel: string;
  agentRoutingMode: 'multi_agent' | 'single_model';
  subAgentModels: { translation: string; vision: string; research: string };
  enableWebSearch: boolean;
  pastExamBlendRatio: number;
  pastExamDigest: string;
  pastExamSources: WebSearchSourceItem[];
  enabledTools: ToolId[];
  isFreeModel: boolean;
  bankId: string;
  /** Serial numbers of this run start after this (see `appendSerialOffset`). */
  baseSerialOffset: number;
  /** `questionText` values already in the bank — seeded into the cross-batch dedup set. */
  existingQuestionStems: string[];
  /**
   * Spend accrued before the loop (scanned-PDF OCR and the research pass). It seeds the run
   * total, so the bank's single cost write includes it.
   */
  researchCostUsd: number;
}

/**
 * Thrown when a compile stops on an upstream rate limit. `fallbackModelId` is the model the
 * message suggests, so the recovery button can offer exactly that model.
 */
export class CompileRateLimitError extends Error {
  readonly fallbackModelId: string;

  constructor(message: string, fallbackModelId: string) {
    super(message);
    this.name = 'CompileRateLimitError';
    this.fallbackModelId = fallbackModelId;
  }
}

/** The translation languages a compile sends to the worker (none for English-only output). */
export function translationTargets(
  outputLanguage: OutputLanguage,
  selectedLanguages: string[]
): Array<{ code: string; name: string }> {
  if (outputLanguage === 'en') return [];
  return selectedLanguages.flatMap((c) => {
    const info = languageInfo(c);
    return info ? [{ code: info.code, name: info.name }] : [];
  });
}

/**
 * The images sent with batch `batchIndex`. The worker reads at most 3 per request, so batch k
 * takes images k*3..k*3+2. With fewer images than slots (3 × totalBatches) the indices wrap
 * around the list: every image is used at least once and each batch still carries up to 3
 * different images. Top-up batches (index ≥ totalBatches) reuse the planned batches' images,
 * the same way they reuse the text chunks.
 */
export function imagesForBatch<T>(images: T[], batchIndex: number, totalBatches: number): T[] {
  const count = images.length;
  if (count === 0) return [];
  const batches = Math.max(1, Math.floor(totalBatches) || 1);
  const start = (Math.max(0, batchIndex) % batches) * IMAGES_PER_COMPILE_BATCH;
  if (count >= batches * IMAGES_PER_COMPILE_BATCH) {
    return images.slice(start, start + IMAGES_PER_COMPILE_BATCH);
  }
  const picked: T[] = [];
  for (let j = 0; j < Math.min(IMAGES_PER_COMPILE_BATCH, count); j++) {
    picked.push(images[(start + j) % count]);
  }
  return picked;
}

/**
 * Where an append run starts numbering: after the highest serial number already in the bank
 * (the digits after the type letter: `MECH-302-M07` → 7, `Q12` → 12), and never below the
 * question count. Numbering from the count alone repeated codes once questions were deleted.
 */
export function appendSerialOffset(existingSerialCodes: string[]): number {
  let highest = 0;
  for (const code of existingSerialCodes) {
    const match = /[A-Za-z](\d+)\s*$/.exec(code || '');
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return Math.max(highest, existingSerialCodes.length);
}

/** Stored formulas first, then new ones whose name is not taken yet. */
export function mergeFormulaSheets(
  stored: FormulaSheetItem[] | undefined,
  incoming: FormulaSheetItem[]
): FormulaSheetItem[] {
  return [...(stored || []), ...incoming].filter(
    (item, index, self) =>
      item.name && self.findIndex((other) => other.name === item.name) === index
  );
}

/** What one saved batch changes on the bank record (re-read inside the same transaction). */
export interface BatchSavePatchInput {
  fresh: QuestionBankRecord;
  /** Counted from the questions table after this batch was inserted. */
  questionCount: number;
  parametricCount: number;
  /** Spend not yet on the record: this batch, plus earlier unsaved spend (OCR, research). */
  addCostUsd: number;
  formulaSheet: FormulaSheetItem[];
  now: number;
}

/**
 * Field patch written with each batch, so a reload or a closed tab keeps every batch already
 * paid for. Cost is added to the stored total, never overwritten, so spend recorded meanwhile
 * (translations, tutor, Forge) survives.
 */
export function buildBatchSavePatch(input: BatchSavePatchInput): Partial<QuestionBankRecord> {
  return {
    questionCount: input.questionCount,
    parametricCount: input.parametricCount,
    actualCostUsd: (input.fresh.actualCostUsd || 0) + Math.max(0, input.addCostUsd),
    formulaSheet: mergeFormulaSheets(input.fresh.formulaSheet, input.formulaSheet),
    updatedAt: input.now
  };
}

/** What an append (expand) run changes on the stored bank record. */
export interface ExpandBankPatchInput {
  /** The bank as stored now, re-read inside the save transaction. */
  fresh: QuestionBankRecord;
  /** Counted from the questions table after this run's questions were inserted. */
  questionCount: number;
  parametricCount: number;
  /** Everything this run spent (OCR, research, batches). */
  runCostUsd: number;
  runEstimatedCostUsd: number;
  outputLanguage: OutputLanguage;
  selectedLanguages: string[];
  sourceLabel: string;
  enableWebSearch: boolean;
  webSources: WebSearchSourceItem[];
  enabledTools: ToolId[];
  formulaSheet: FormulaSheetItem[];
  /** Only the tutor-profile fields the student changed in the wizard. */
  profile?: Partial<Pick<QuestionBankRecord, 'studentFamiliarity' | 'studentHobby'>>;
  now: number;
}

/**
 * Field patch for `db.questionBanks.update` after an append run. Built from the fresh record,
 * so spend recorded meanwhile (translations, tutor, Forge) and metadata edits made in another
 * tab survive: title, code, subject, description and exam date are never written.
 */
export function buildExpandBankPatch(input: ExpandBankPatchInput): Partial<QuestionBankRecord> {
  const { fresh } = input;
  const webSources = [...(fresh.webSources || []), ...input.webSources].filter(
    (item, index, self) => item.url && self.findIndex((other) => other.url === item.url) === index
  );
  const formulaSheet = mergeFormulaSheets(fresh.formulaSheet, input.formulaSheet);
  return {
    outputLanguage: input.outputLanguage,
    languages:
      input.outputLanguage === 'en'
        ? []
        : Array.from(new Set([...(fresh.languages || []), ...input.selectedLanguages])),
    sourceSummary: `${fresh.sourceSummary} + ${input.sourceLabel}`,
    questionCount: input.questionCount,
    parametricCount: input.parametricCount,
    webSearchEnabled: Boolean(fresh.webSearchEnabled || input.enableWebSearch),
    webSources,
    enabledTools: input.enabledTools,
    formulaSheet,
    estimatedCostUsd: (fresh.estimatedCostUsd || 0) + input.runEstimatedCostUsd,
    actualCostUsd: (fresh.actualCostUsd || 0) + input.runCostUsd,
    ...input.profile,
    updatedAt: input.now
  };
}

/** One completed (accepted) batch, delivered to the adapter as it happens. */
export interface BatchOutcome {
  batchIndex: number;
  costUsd: number;
  acceptedCount: number;
  totalAccepted: number;
  repairedTotal: number;
  droppedTotal: number;
  /** The questions this batch added: validated, deduplicated and serial-numbered. */
  questions: QuestionRecord[];
  /** The run's formula sheet so far (the first non-empty sheet the worker returned). */
  formulaSheet: FormulaSheetItem[];
}

/** A batch whose request failed; the run went on (or stopped) without its questions. */
export interface FailedBatch {
  /** 1-based, as shown in the logs. */
  batchNumber: number;
  reason: string;
}

export interface CompileRunnerCallbacks {
  /** Replaces each `setCompileLogs` append, in the original call order. */
  onLog(line: string): void;
  /** Replaces each `setCompileProgress` patch, in the original call order. */
  onProgress(patch: Partial<CompileProgressState>): void;
  /**
   * Per-batch notification, awaited before the next batch starts. The studio saves each
   * batch's questions and cost to the bank here, so a reload or a closed tab keeps every batch
   * already paid for. A rejection stops the run with that error.
   */
  onBatchResult(outcome: BatchOutcome): void | Promise<void>;
  /** Plan-006 cancel semantics: checked at the exact plan-006 check points. */
  signal: AbortSignal;
}

export interface CompileResult {
  questions: QuestionRecord[];
  formulaSheet: FormulaSheetItem[];
  totalCostUsd: number;
  usedSourceLabel: string;
  /** True when the run ended because `signal` was aborted. */
  cancelled: boolean;
  /** Batches whose request failed, in order. */
  failedBatches: FailedBatch[];
}

/** "3", "3–4", "2, 5–6": 1-based batch numbers folded into ranges. */
export function formatBatchRanges(batchNumbers: number[]): string {
  const sorted = Array.from(new Set(batchNumbers)).sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    let end = start;
    while (i + 1 < sorted.length && sorted[i + 1] === end + 1) {
      end = sorted[++i];
    }
    parts.push(start === end ? String(start) : `${start}–${end}`);
  }
  return parts.join(', ');
}

/**
 * Why a run saved fewer questions than asked for, in plain words, or null when it reached the
 * target. A short run used to be announced as "Complete! All 37 questions ready". The caller
 * puts "Saved 37 of 100 questions" in front.
 */
export function describeCompileShortfall(input: {
  savedCount: number;
  targetCount: number;
  cancelled: boolean;
  failedBatches: FailedBatch[];
}): string | null {
  const { savedCount, targetCount, cancelled, failedBatches } = input;
  if (savedCount >= targetCount) return null;
  if (cancelled) return 'You stopped the compile.';
  if (failedBatches.length > 0) {
    const numbers = failedBatches.map((b) => b.batchNumber);
    const label = new Set(numbers).size === 1 ? 'Batch' : 'Batches';
    const reason =
      failedBatches[failedBatches.length - 1].reason.replace(/[.\s]+$/, '') || 'no reason given';
    return `${label} ${formatBatchRanges(numbers)} failed: ${reason}.`;
  }
  return 'The rest failed the quality check or repeated earlier questions.';
}

export async function runCompile(
  input: CompileInput,
  cb: CompileRunnerCallbacks
): Promise<CompileResult> {
  const {
    headers,
    batchSize,
    totalBatches,
    safeQuestionCount,
    effectiveChunks,
    imageAttachments,
    selectedTypes,
    difficulty,
    outputLanguage,
    selectedLanguages,
    subjectTitle: finalTitle,
    subjectCode: finalSubjectCode,
    selectedModel,
    agentRoutingMode,
    subAgentModels,
    enableWebSearch,
    pastExamBlendRatio,
    pastExamDigest: activePastExamDigest,
    pastExamSources: activeWebSources,
    enabledTools: activeToolsForRun,
    isFreeModel,
    bankId,
    baseSerialOffset,
    existingQuestionStems,
    researchCostUsd
  } = input;

  let totalCostUsd = researchCostUsd;
  const compiledQuestions: QuestionRecord[] = [];
  let compiledFormulaSheet: FormulaSheetItem[] = [];
  let usedSourceLabel = 'openrouter';
  const failedBatches: FailedBatch[] = [];
  // Past-paper blending needs a research digest. When the research pass was skipped (it
  // failed, or needed a key), the run is notes-only: questions used to be tagged
  // `past_exam_web` anyway, and the worker was told to blend papers it never received.
  const hasPastExamResearch = enableWebSearch && Boolean(activePastExamDigest?.trim());

  // Track seen question stems to prevent duplicates across batches or existing bank items
  const normalizeStemKey = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
  const seenStemKeys = new Set<string>(existingQuestionStems.map((stem) => normalizeStemKey(stem)));

  const maxAllowedBatches = Math.max(totalBatches + 4, Math.ceil(totalBatches * 2));
  let consecutiveBatchFailures = 0;
  let repairedCount = 0;
  let droppedCount = 0;
  let rawGeneratedTotal = 0;

  for (let i = 0; i < maxAllowedBatches && compiledQuestions.length < safeQuestionCount; i++) {
    if (cb.signal.aborted) break;
    const remainingNeeded = safeQuestionCount - compiledQuestions.length;
    const currentBatchCount = Math.min(batchSize, remainingNeeded);
    if (currentBatchCount <= 0) break;

    const dynamicTotalBatches = Math.max(totalBatches, i + Math.ceil(remainingNeeded / batchSize));
    const isTopUpBatch = i >= totalBatches;

    const chunkForBatch = effectiveChunks[i % effectiveChunks.length];
    const normalizedModel = normalizeOpenRouterModelId(selectedModel);

    // Free models: pace requests to stay under OpenRouter's 20 req/min limit (selected model always respected)
    if (i > 0 && isFreeModel) {
      for (let remaining = FREE_TIER_INTERVAL_SEC; remaining > 0; remaining--) {
        cb.onProgress({
          totalBatches: dynamicTotalBatches,
          statusMessage: `Free tier pacing (OpenRouter 20 req/min limit). Next batch (${i + 1}/${dynamicTotalBatches}) in ${remaining}s...`
        });
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (cb.signal.aborted) break;
      }
      if (cb.signal.aborted) break;
    }

    const currentQCount = compiledQuestions.length;
    const cliPrefix = renderCliProgressBar(currentQCount, safeQuestionCount, 14);

    cb.onLog(
      `${cliPrefix} • Compiling ${isTopUpBatch ? `Replenishment Batch ${i + 1}` : `Batch ${i + 1}/${dynamicTotalBatches}`} (${currentBatchCount} questions${hasPastExamResearch ? ` • ${pastExamBlendRatio}% Past Paper Blend` : ''}) via ${normalizedModel}...`
    );

    cb.onProgress({
      stage: 'generating',
      currentBatch: i + 1,
      totalBatches: dynamicTotalBatches,
      statusMessage: `Compiling Batch ${i + 1}/${dynamicTotalBatches} (${currentBatchCount} questions needed to reach ${safeQuestionCount}) via ${normalizedModel}...`
    });

    let batchData: any = null;
    let lastBatchErr = '';
    // A 429 whose error text never says "rate limit" must still end in the rate-limit notice.
    let lastBatchRateLimited = false;

    for (let attempt = 1; attempt <= 3; attempt++) {
      if (cb.signal.aborted) break;
      const { ok, status, data, error } = await safeFetchJson<any>('/api/generate-questions', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          chunkText: chunkForBatch,
          // Was batch 1 only, so at most 3 images were ever read; now each batch carries its own.
          images: imagesForBatch(imageAttachments, i, totalBatches),
          questionTypes: selectedTypes,
          count: currentBatchCount,
          difficulty,
          outputLanguage,
          languages: translationTargets(outputLanguage, selectedLanguages),
          subjectTitle: finalTitle,
          model: normalizedModel,
          agentRoutingMode,
          subAgentModels,
          enableWebSearch: hasPastExamResearch,
          pastExamBlendRatio,
          pastExamDigest: activePastExamDigest,
          pastExamSources: activeWebSources,
          enabledTools: activeToolsForRun
        })
      });

      if (ok && data) {
        batchData = data;
        break;
      }

      if (status === 405 || status === 404) {
        throw new Error(
          `Backend server error (HTTP ${status} ${status === 405 ? 'Method Not Allowed' : 'Not Found'}). Please make sure your OpenRouter API Key is entered in Settings (⚙️), or wait for the Cloudflare Pages Functions deployment to finish.`
        );
      }

      const isRateLimit =
        status === 429 ||
        (error &&
          (error.includes('429') ||
            error.toLowerCase().includes('rate-limit') ||
            error.toLowerCase().includes('rate limit')));

      if (isRateLimit && attempt < 3) {
        const cooldownSec = isFreeModel ? FREE_TIER_UPSTREAM_COOLDOWN_SEC : attempt * 4;
        cb.onLog(
          `⚠️ Upstream rate limit on ${normalizedModel}. Cooling down for ${cooldownSec}s before retrying Batch ${i + 1}/${dynamicTotalBatches} (attempt ${attempt + 1}/3)...`
        );
        cb.onProgress({
          statusMessage: `Rate limit cooldown (${cooldownSec}s) — retrying Batch ${i + 1}/${dynamicTotalBatches}...`
        });
        // Sleep in 1s slices so a cancel during cooldown takes effect quickly.
        for (let cooldownRemaining = cooldownSec; cooldownRemaining > 0; cooldownRemaining--) {
          await new Promise((r) => setTimeout(r, 1000));
          if (cb.signal.aborted) break;
        }
        if (cb.signal.aborted) break;
        continue;
      }

      lastBatchErr = error || `Batch ${i + 1} failed to compile.`;
      lastBatchRateLimited = Boolean(isRateLimit);
      break;
    }

    if (cb.signal.aborted) break;

    if (!batchData) {
      consecutiveBatchFailures++;
      failedBatches.push({
        batchNumber: i + 1,
        // Shown to the student in the result, so "Failed to fetch" becomes what to do.
        reason: plainNetworkError(lastBatchErr.replace(/^OpenRouter API error \(\d+\): /i, ''))
      });
      // If one batch failed transiently and we still have batches left, continue to next batch chunk
      if (consecutiveBatchFailures < 2 && i + 1 < maxAllowedBatches) {
        cb.onLog(
          `⚠️ Notice: Batch ${i + 1} encountered an error (${lastBatchErr.replace(/^OpenRouter API error \(\d+\): /i, '')}). Continuing with next batch to reach ${safeQuestionCount} questions...`
        );
        continue;
      }

      // Graceful Partial-Save if multiple consecutive batches fail
      if (compiledQuestions.length > 0) {
        cb.onLog(
          `⚠️ Notice: Batch ${i + 1}/${dynamicTotalBatches} returned no questions (${lastBatchErr.replace(/^OpenRouter API error \(\d+\): /i, '')}). Gracefully saving ${compiledQuestions.length} verified questions generated from earlier batches.`
        );
        break;
      }

      if (
        lastBatchErr.includes('unavailable for free') ||
        (lastBatchErr.includes('404') && isFreeModel)
      ) {
        throw new Error(
          `OpenRouter Free Model Notice: The model '${normalizedModel}' is currently unavailable for free upstream. Please switch to an active free model (e.g. 'Meta: Llama 3.3 70B (free)' or 'Google: Gemini 2.0 Flash (free)') or enter your OpenRouter API key in Settings (⚙️).`
        );
      }
      if (
        lastBatchRateLimited ||
        lastBatchErr.includes('429') ||
        lastBatchErr.toLowerCase().includes('rate-limit') ||
        lastBatchErr.toLowerCase().includes('rate limit')
      ) {
        // No price here: a fixed figure goes stale. The Studio's recovery button shows the
        // live estimate for this same model.
        const fallbackModelId = rateLimitFallbackModelId(normalizedModel);
        throw new CompileRateLimitError(
          `OpenRouter Rate Limit (429): Upstream provider for '${normalizedModel}' is temporarily rate-limited. Switch to '${fallbackModelId}' and retry, or add your free Google AI Studio key at openrouter.ai/settings/integrations.`,
          fallbackModelId
        );
      }
      throw new Error(lastBatchErr);
    }

    consecutiveBatchFailures = 0;
    const data = batchData;
    totalCostUsd += Number(data.costUsd) || 0;

    usedSourceLabel = `${data.source} (${data.modelUsed})`;
    if (
      compiledFormulaSheet.length === 0 &&
      Array.isArray(data.formulaSheet) &&
      data.formulaSheet.length > 0
    ) {
      compiledFormulaSheet = data.formulaSheet;
    }
    const rawList = Array.isArray(data.questions) ? data.questions : [];
    rawGeneratedTotal += rawList.length;
    let batchAcceptedCount = 0;
    const batchStart = compiledQuestions.length;

    for (let idx = 0; idx < rawList.length; idx++) {
      if (compiledQuestions.length >= safeQuestionCount) break;

      const raw = rawList[idx];
      const rawSourceType: QuestionSourceType | undefined = !hasPastExamResearch
        ? 'notes'
        : raw.sourceType === 'past_exam_web' ||
            raw.sourceType === 'hybrid' ||
            raw.sourceType === 'notes'
          ? raw.sourceType
          : idx % 2 === 0
            ? 'past_exam_web'
            : 'notes';

      const fallbackWebRef =
        hasPastExamResearch && activeWebSources.length > 0
          ? activeWebSources[idx % activeWebSources.length]
          : undefined;

      const resolvedSourceRef =
        raw.sourceReference && raw.sourceReference.title
          ? {
              title: String(raw.sourceReference.title),
              url: raw.sourceReference.url ? String(raw.sourceReference.url) : fallbackWebRef?.url
            }
          : rawSourceType !== 'notes' && fallbackWebRef
            ? { title: fallbackWebRef.title, url: fallbackWebRef.url }
            : undefined;

      const rawPrompt =
        raw.questionText ||
        raw.question ||
        raw.prompt ||
        raw.problem ||
        raw.stem ||
        raw.text ||
        raw.content ||
        '';

      let resolvedPrompt =
        typeof rawPrompt === 'string'
          ? rawPrompt.replace(/Question prompt missing\s*/gi, '').trim()
          : '';

      if (!resolvedPrompt) {
        const topicName = raw.topic || finalTitle;
        if (raw.type === 'parametric' && raw.parametricSpec) {
          const varNames = Object.keys(raw.parametricSpec.variables || {});
          const varList = varNames.map((v) => `{{${v}}}`).join(', ');
          resolvedPrompt = `In the quantitative modeling of ${topicName}, compute the result given dynamic parameters (${varList}) using governing formula $${raw.parametricSpec.answerFormula || ''}$.`;
        } else if (raw.type === 'numerical') {
          resolvedPrompt = `In the analysis of ${topicName}, calculate the exact magnitude required by system constraints.`;
        } else {
          resolvedPrompt = `Consider the core principles of ${topicName} and determine the correct response.`;
        }
      }

      const candidateQuestion: QuestionRecord = {
        id: `q-${bankId}-${Date.now()}-${i}-${idx}`,
        bankId,
        serialCode: 'TEMP',
        type: (raw.type as QuestionType) || 'mcq_single',
        topic: raw.topic || finalTitle,
        difficulty: (raw.difficulty as DifficultyLevel) || 'exam_level',
        questionText: resolvedPrompt,
        options: Array.isArray(raw.options) ? raw.options : [],
        correctAnswer: raw.correctAnswer ?? '',
        tolerance: raw.tolerance ?? 0.05,
        unit: raw.unit,
        decimals: raw.decimals,
        answerRemark: raw.answerRemark,
        parametricSpec: raw.parametricSpec,
        pairs: Array.isArray(raw.pairs) ? raw.pairs : undefined,
        rubric: Array.isArray(raw.rubric) ? raw.rubric : undefined,
        minKeywords: raw.minKeywords,
        wordLimit: raw.wordLimit,
        diagramSpec: raw.diagramSpec,
        playgroundSpec: raw.playgroundSpec,
        eli5Spec: raw.eli5Spec,
        socraticHints: raw.socraticHints,
        distractorAnalysis: Array.isArray(raw.distractorAnalysis)
          ? raw.distractorAnalysis
          : undefined,
        codeRunnerSpec: raw.codeRunnerSpec,
        unitAnalysis: raw.unitAnalysis,
        memoryAid: raw.memoryAid,
        examStrategy: raw.examStrategy,
        translations: raw.translations,
        sourceType: rawSourceType,
        sourceReference: resolvedSourceRef,
        steps: normalizeSolutionSteps(raw.steps),
        stats: {
          timesSeen: 0,
          timesCorrect: 0,
          timesWrong: 0,
          bookmarked: false
        },
        createdAt: Date.now()
      };

      // Normalize & validate immediately inside the batch so any dropped items are automatically replenished
      let norm;
      try {
        norm = normalizeQuestionRecord(candidateQuestion, bankId);
      } catch {
        droppedCount++;
        continue;
      }
      const report = validateQuestionRecord(norm);
      if (!report.healthy) {
        droppedCount++;
        continue;
      }

      // The student asked for specific types. Normalization can also *change* a type (e.g. a
      // malformed "numerical" item with options becomes "mcq_single"), so re-check the final
      // type rather than trusting the model's label.
      if (selectedTypes.length > 0 && !selectedTypes.includes(norm.type)) {
        droppedCount++;
        continue;
      }

      const stemKey = normalizeStemKey(norm.questionText);
      if (seenStemKeys.has(stemKey)) {
        continue;
      }
      seenStemKeys.add(stemKey);

      if (
        norm.correctAnswer !== candidateQuestion.correctAnswer ||
        norm.questionText !== candidateQuestion.questionText ||
        norm.type !== candidateQuestion.type ||
        (norm.options?.length || 0) !== (candidateQuestion.options?.length || 0) ||
        norm.tolerance !== candidateQuestion.tolerance
      ) {
        repairedCount++;
      }

      const serialNum = baseSerialOffset + compiledQuestions.length + 1;
      const typeCode =
        norm.type === 'parametric'
          ? 'P'
          : norm.type === 'numerical'
            ? 'N'
            : norm.type === 'true_false'
              ? 'T'
              : 'M';

      norm.id = `q-${bankId}-${Date.now()}-${serialNum}`;
      norm.serialCode = `${finalSubjectCode || 'EXM'}-${typeCode}${String(serialNum).padStart(2, '0')}`;

      compiledQuestions.push(norm);
      batchAcceptedCount++;
    }

    const updatedQCount = compiledQuestions.length;
    const updatedCliPrefix = renderCliProgressBar(updatedQCount, safeQuestionCount, 14);

    cb.onLog(
      `${updatedCliPrefix} • ✓ Batch ${i + 1} verified ${batchAcceptedCount} healthy questions (${compiledQuestions.length}/${safeQuestionCount} total).`
    );

    cb.onProgress({
      generatedCount: compiledQuestions.length,
      statusMessage: `Batch ${i + 1}/${dynamicTotalBatches} complete (${compiledQuestions.length}/${safeQuestionCount} questions verified).`
    });

    // Awaited: the studio writes this batch to the bank before the next paid request.
    await cb.onBatchResult({
      batchIndex: i,
      costUsd: Number(data.costUsd) || 0,
      acceptedCount: batchAcceptedCount,
      totalAccepted: compiledQuestions.length,
      repairedTotal: repairedCount,
      droppedTotal: droppedCount,
      questions: compiledQuestions.slice(batchStart),
      formulaSheet: compiledFormulaSheet
    });
  }

  if (cb.signal.aborted) {
    cb.onLog('Compile cancelled — nothing was charged for remaining batches.');
  }

  cb.onLog(
    `[Quality Guard] Validated ${rawGeneratedTotal} raw items (${repairedCount} auto-repaired, ${droppedCount} dropped). Final healthy pool: ${compiledQuestions.length}/${safeQuestionCount} questions.`
  );

  if (compiledQuestions.length === 0) {
    if (cb.signal.aborted) {
      cb.onProgress({
        stage: 'idle',
        statusMessage: 'Compile cancelled before any questions were generated.'
      });
      return {
        questions: [],
        formulaSheet: [],
        totalCostUsd,
        usedSourceLabel,
        cancelled: true,
        failedBatches
      };
    }
    throw new Error(
      'No usable questions could be compiled from the selected materials. Please try a different model or adjust your study materials.'
    );
  }

  return {
    questions: compiledQuestions,
    formulaSheet: compiledFormulaSheet,
    totalCostUsd,
    usedSourceLabel,
    cancelled: cb.signal.aborted,
    failedBatches
  };
}
