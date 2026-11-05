/**
 * Compile-runner types + pure progress-label derivation (DEBT-04/07 decomposition).
 *
 * Extracted verbatim from `GeneratorStudioView.tsx`. `deriveCompileLabels` is a pure function of
 * the values the view already computed each render (no React, no state writes), so the step
 * status/description strings can be unit-tested and the view stays a thin consumer.
 */
import { normalizeOpenRouterModelId } from './aiPricing';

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
      return `All ${compileProgress.generatedCount} questions verified with step-by-step logic, formula cheat sheets, and diagrams.`;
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
