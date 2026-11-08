import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import {
  FileUp,
  FolderUp,
  FolderTree,
  Folder,
  Sparkles,
  CheckSquare,
  Square,
  Globe,
  Layers,
  Trash2,
  Play,
  AlertCircle,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Coins,
  ExternalLink,
  Video,
  Eye,
  EyeOff,
  Wrench,
  Link2,
  Terminal,
  ChevronDown,
  ChevronUp,
  Languages,
  Heart,
  ScanText,
  X
} from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '../lib/languages';
import { Logo, waitMinLoadingDuration } from './Logo';
import {
  db,
  getDecryptedOpenRouterApiKey,
  getOrCreateSettings,
  type DifficultyLevel,
  type FormulaSheetItem,
  type OutputLanguage,
  type QuestionBankRecord,
  type QuestionType,
  type ToolId,
  type WebSearchSourceItem,
  type StudentFamiliarity
} from '../db/database';
import {
  buildStratifiedBatchChunks,
  extractFilesFromDataTransfer,
  extractYouTubeVideoIds,
  filterSupportedStudyFiles,
  parseUploadedFile,
  slicePdfPageRange,
  type ParsedSourceMaterial,
  type StratifiedSourceInput
} from '../tools/documentIngestor';
import { ALL_TOOL_IDS, TOOL_REGISTRY, autoRecommendTools } from '../tools/registry';
import {
  DEFAULT_MODEL_ID,
  DEFAULT_SUB_AGENT_MODEL_ID,
  DEFAULT_VISION_SUB_AGENT_MODEL_ID,
  IMAGES_PER_COMPILE_BATCH,
  MODEL_CATALOG,
  compileImageUsage,
  estimateBankCompilationCost,
  fetchOpenRouterModelCatalog,
  isFreeModel,
  normalizeOpenRouterModelId,
  resolveModelInfo,
  type ModelPricingInfo
} from '../lib/aiPricing';
import { CustomSelect } from './ui/CustomSelect';
import { ModelPicker } from './ui/ModelPicker';
import { Button, ConfirmModal, Spinner } from './ui';
import { safeFetchJson } from '../lib/utils';
import { scriptAttrs } from '../lib/lang';
import {
  OCR_PAGES_PER_REQUEST,
  QUESTION_TYPE_OPTIONS,
  STUDIO_DRAFT_MAX_NOTES_CHARS,
  SUB_AGENT_TEXT_MODELS,
  SUB_AGENT_VISION_MODELS,
  clearCompileMarker,
  clearStudioDraft,
  formatUploadSize,
  hadStudioSources,
  markStudioSources,
  ocrPageChunks,
  offsetOcrPageLabels,
  plainNetworkError,
  readCompileMarker,
  readStudioDraft,
  subAgentOptions,
  subAgentShortName,
  renderCliProgressBar,
  writeCompileMarker,
  writeStudioDraft,
  type CompileMarker,
  type StudioDraft
} from '../lib/generatorStudioHelpers';
import { ConfigSection, FieldLabel, PageNumberInput } from './GeneratorStudioAtoms';
import {
  appendSerialOffset,
  buildBatchSavePatch,
  buildExpandBankPatch,
  claimCompileRun,
  COMPILE_RUNNING_ELSEWHERE_MESSAGE,
  CompileRateLimitError,
  deriveCompileLabels,
  describeCompileShortfall,
  imagesForBatch,
  INITIAL_COMPILE_PROGRESS,
  isCompileRunActive,
  mergeFormulaSheets,
  runCompile,
  translationTargets,
  type BatchOutcome,
  type CompileLease,
  type CompileProgressState
} from '../lib/compileRunner';
import { useYouTubeTranscripts, type YouTubeTranscript } from '../hooks/useYouTubeTranscripts';
import { setLeaveGuard } from '../lib/leaveGuard';

interface GeneratorStudioViewProps {
  onBankCreated: (bankId: string) => void;
  onCancel: () => void;
  appendToBank?: QuestionBankRecord;
}

/**
 * The studio's inputs, kept in memory for this page session only (never written to storage).
 * They survive a remount of the studio (a trip to Settings and back, or a parent that remounts
 * the route on each step) and carry the materials into "Add the rest". Files and transcripts are
 * too big for sessionStorage, so a reload still loses them, and the studio says so.
 */
interface StudioCarry {
  route: string;
  /** A short or cancelled compile's result: kept so a remount cannot offer Create again. */
  outcome?: CompileOutcome | null;
  /** The "files aren't kept after a reload" notice is still showing. */
  lostSourcesOnReload?: boolean;
  bankTitle: string;
  subjectCode: string;
  pastedText: string;
  parsedFiles: ParsedSourceMaterial[];
  youtubeTranscripts: YouTubeTranscript[];
  selectedTypes: QuestionType[];
  targetQuestionCount: number;
  difficulty: DifficultyLevel | 'mixed';
  outputLanguage: OutputLanguage;
  selectedLanguages: string[];
  selectedModel: string;
  agentRoutingMode: 'multi_agent' | 'single_model';
  translationModel: string;
  researchModel: string;
  visionModel: string;
  enableWebSearch: boolean;
  pastExamBlendRatio: number;
  discoveredWebSources: WebSearchSourceItem[];
  cachedPastExamDigest: string;
  toolOrchestrationMode: 'auto' | 'manual';
  enabledTools: ToolId[];
  studentFamiliarity?: StudentFamiliarity;
  studentHobby: string;
}

/** One studio session at a time: the most recent studio route. */
let studioCarry: StudioCarry | null = null;

/** What a finished-short, cancelled or interrupted compile left in the bank. */
interface CompileOutcome {
  bankId: string;
  title: string;
  saved: number;
  target: number;
  /** Why the run stopped short, in plain words. */
  detail: string;
  /** The page closed mid-compile: shown as an attention band. */
  interrupted?: boolean;
}

const OFFLINE_COMPILE_MESSAGE = "You're offline. Compiling needs a connection.";
const OFFLINE_LINKS_MESSAGE = "You're offline. Reading links needs a connection.";
const COMPILE_GUARD_STATE_KEY = 'peCompileGuard';

/** navigator.onLine plus its events. Students on patchy mobile data lose the connection often. */
function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean'
      ? true
      : navigator.onLine
  );
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/** Scrolls the page and every ScrollArea viewport back to the top. */
function scrollStudioToTop() {
  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }
  const viewports = document.querySelectorAll<HTMLElement>(
    '[data-slot="scroll-area-viewport"], [data-radix-scroll-area-viewport]'
  );
  viewports.forEach((el) => {
    el.scrollTop = 0;
    el.scrollLeft = 0;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  });
}

/** Moves an alert or result panel into view and gives it focus, so it is seen and read out. */
function revealAndFocus(el: HTMLElement | null) {
  if (!el) return;
  el.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  el.focus({ preventScroll: true });
}

/** What a Vision OCR run on a scanned PDF will send, shown before it is paid for. */
function describeOcrRequest(material: ParsedSourceMaterial, visionModelName: string): string {
  const pages = material.pageImageDataUrls?.length ?? 0;
  if (pages === 0) {
    return 'Its pages could not be turned into images, so OCR cannot run on this file. Try exporting the PDF again.';
  }
  const ofTotal =
    material.pageCount && material.pageCount > pages ? ` (of ${material.pageCount} pages)` : '';
  return `Sends ${pages} page image${pages === 1 ? '' : 's'}${ofTotal} to ${visionModelName}, ${OCR_PAGES_PER_REQUEST} per request, billed to your OpenRouter key.`;
}

export const GeneratorStudioView: React.FC<GeneratorStudioViewProps> = ({
  onBankCreated,
  onCancel,
  appendToBank
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const baseRoute = appendToBank ? `/banks/${appendToBank.id}/expand` : '/create';
  const step: 1 | 2 = location.pathname.endsWith('/configure') ? 2 : 1;
  const setStep = (nextStep: 1 | 2) => {
    navigate(nextStep === 2 ? `${baseRoute}/configure` : baseRoute);
  };
  const minAllowedQuestions = appendToBank ? 1 : 5;
  // The studio's own inputs from earlier in this page session (a remount, a trip to Settings,
  // or "Add the rest"). Read once, before the state below is initialised.
  const [carried] = useState<StudioCarry | null>(() =>
    studioCarry && studioCarry.route === baseRoute ? studioCarry : null
  );
  // A refresh of /create used to lose everything typed. New banks restore the light inputs
  // saved in this tab's sessionStorage (read once, before the state below is initialised).
  const [restoredDraft] = useState(() => (appendToBank || carried ? null : readStudioDraft()));
  const initialQuestionCount = carried
    ? Math.max(minAllowedQuestions, Math.min(1000, carried.targetQuestionCount))
    : restoredDraft?.targetQuestionCount
      ? Math.max(minAllowedQuestions, Math.min(1000, restoredDraft.targetQuestionCount))
      : appendToBank
        ? 50
        : 100;
  const [bankTitle, setBankTitle] = useState(
    appendToBank?.title || carried?.bankTitle || restoredDraft?.bankTitle || ''
  );
  const [subjectCode, setSubjectCode] = useState(
    appendToBank?.code || carried?.subjectCode || restoredDraft?.subjectCode || ''
  );
  const [step1Validated, setStep1Validated] = useState(false);
  const [pastedText, setPastedText] = useState(
    carried?.pastedText ?? restoredDraft?.pastedText ?? ''
  );
  const [parsedFiles, setParsedFiles] = useState<ParsedSourceMaterial[]>(
    () => carried?.parsedFiles ?? []
  );
  const [selectedTypes, setSelectedTypes] = useState<QuestionType[]>(
    carried?.selectedTypes ??
      restoredDraft?.selectedTypes ?? ['parametric', 'mcq_single', 'numerical']
  );
  const [targetQuestionCount, setTargetQuestionCount] = useState<number>(initialQuestionCount);
  const [difficulty, setDifficulty] = useState<DifficultyLevel | 'mixed'>(
    carried?.difficulty ?? restoredDraft?.difficulty ?? 'mixed'
  );
  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>(
    carried?.outputLanguage ||
      appendToBank?.outputLanguage ||
      restoredDraft?.outputLanguage ||
      'bilingual'
  );
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(
    carried?.selectedLanguages && carried.selectedLanguages.length > 0
      ? carried.selectedLanguages
      : appendToBank?.languages && appendToBank.languages.length > 0
        ? appendToBank.languages
        : (restoredDraft?.selectedLanguages ?? ['my'])
  );
  const [selectedModel, setSelectedModel] = useState<string>(
    carried?.selectedModel ?? DEFAULT_MODEL_ID
  );
  const [agentRoutingMode, setAgentRoutingMode] = useState<'multi_agent' | 'single_model'>(
    carried?.agentRoutingMode ?? 'multi_agent'
  );
  // Per-task sub-agent models (user-selectable). All sub-agents use the user's own OpenRouter key.
  const [translationModel, setTranslationModel] = useState<string>(
    carried?.translationModel ?? DEFAULT_SUB_AGENT_MODEL_ID
  );
  const [researchModel, setResearchModel] = useState<string>(
    carried?.researchModel ?? DEFAULT_SUB_AGENT_MODEL_ID
  );
  const [visionModel, setVisionModel] = useState<string>(
    carried?.visionModel ?? DEFAULT_VISION_SUB_AGENT_MODEL_ID
  );
  const [modelCatalog, setModelCatalog] = useState<ModelPricingInfo[]>(MODEL_CATALOG);
  const subAgentTextOptions = useMemo(
    () => subAgentOptions(SUB_AGENT_TEXT_MODELS, modelCatalog),
    [modelCatalog]
  );
  const subAgentVisionOptions = useMemo(
    () => subAgentOptions(SUB_AGENT_VISION_MODELS, modelCatalog),
    [modelCatalog]
  );

  // Online Past Exam Web Search state.
  // Defaults OFF for new banks: a first compile should never silently take the most expensive
  // path — turning it on is one click, with the pitch line below selling what it adds.
  const [enableWebSearch, setEnableWebSearch] = useState<boolean>(
    carried
      ? carried.enableWebSearch
      : appendToBank
        ? Boolean(appendToBank.webSearchEnabled)
        : false
  );
  const [pastExamBlendRatio, setPastExamBlendRatio] = useState<number>(
    carried?.pastExamBlendRatio ?? 50
  );
  const [discoveredWebSources, setDiscoveredWebSources] = useState<WebSearchSourceItem[]>(
    carried?.discoveredWebSources ?? appendToBank?.webSources ?? []
  );
  // A carried digest was paid for by the earlier run: reusing it avoids a second research bill.
  const [cachedPastExamDigest, setCachedPastExamDigest] = useState<string>(
    carried?.cachedPastExamDigest ?? ''
  );
  const [hasUserKey, setHasUserKey] = useState<boolean>(true);

  // Inline OpenRouter key entry — lets the student fix the missing sub-agent key without
  // abandoning the wizard (wizard state lives in component state, so leaving loses progress).
  const [inlineKeyInput, setInlineKeyInput] = useState('');
  const [inlineKeyState, setInlineKeyState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle'
  );
  // OpenRouter answered 401 to a Vision OCR run: offer the inline key field to replace the key.
  const [ocrKeyRejected, setOcrKeyRejected] = useState(false);

  // Modular AI Toolbelt Orchestration state (src/tools/registry.ts)
  const [toolOrchestrationMode, setToolOrchestrationMode] = useState<'auto' | 'manual'>(
    carried?.toolOrchestrationMode ?? 'auto'
  );
  const [enabledTools, setEnabledTools] = useState<ToolId[]>(
    carried?.enabledTools ?? appendToBank?.enabledTools ?? ALL_TOOL_IDS
  );

  // Optional Learner Persona & Tutor Q Personalization
  const [studentFamiliarity, setStudentFamiliarity] = useState<StudentFamiliarity | undefined>(
    carried
      ? carried.studentFamiliarity
      : appendToBank
        ? appendToBank.studentFamiliarity
        : restoredDraft?.studentFamiliarity
  );
  const [studentHobby, setStudentHobby] = useState<string>(
    carried?.studentHobby ?? (appendToBank?.studentHobby || restoredDraft?.studentHobby || '')
  );

  const folderInputRef = useRef<HTMLInputElement>(null);
  const fileUploadInputRef = useRef<HTMLInputElement>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  // ID of the scanned PDF currently being OCR-processed, or null when idle
  // A set, not one id: starting OCR on a second PDF used to re-enable the first PDF's button,
  // which allowed a second paid run on a file that was still being read.
  const [runningOcrIds, setRunningOcrIds] = useState<Set<string>>(() => new Set());
  // Synchronous twin of runningOcrIds: two clicks before the next render both saw an empty set
  // after the key lookup, and both started a paid run.
  const ocrInFlightRef = useRef<Set<string>>(new Set());
  // Per scanned PDF: "Reading pages 5–8 of 20…" while its OCR requests run.
  const [ocrProgress, setOcrProgress] = useState<Record<string, string>>({});
  const [parsingProgress, setParsingProgress] = useState<{
    current: number;
    total: number;
    currentFileName: string;
  } | null>(null);
  const [isCompiling, setIsCompiling] = useState(false);
  const [compileLogs, setCompileLogs] = useState<string[]>([]);
  // Step 2 / compile errors. Each step-1 area has its own message, shown next to the control it
  // is about: one shared notice under the drop zone sat ~700 px above Next on a phone.
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  /** Upload and OCR results under the drop zone. `info` is neutral (crimson is for errors). */
  const [fileNotice, setFileNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(
    null
  );
  /** YouTube and webpage errors, inside the link section. */
  const [linkError, setLinkError] = useState<string | null>(null);
  /** Next-button validation, beside the button. */
  const [step1Error, setStep1Error] = useState<string | null>(null);
  // Set from a CompileRateLimitError together with its message: the switch button offers the
  // model that message names, and only while that message is the one on screen.
  const [rateLimitRecovery, setRateLimitRecovery] = useState<{
    message: string;
    modelId: string;
  } | null>(null);
  /** The research pass failed: this run (or the last one) compiled from the notes only. */
  const [researchSkippedReason, setResearchSkippedReason] = useState<string | null>(null);
  /** A short, cancelled or interrupted compile: what was saved and where to go next. */
  const [compileOutcome, setCompileOutcome] = useState<CompileOutcome | null>(
    () => carried?.outcome ?? null
  );
  const [confirmDialog, setConfirmDialog] = useState<
    null | 'stop-compile' | 'leave-compile' | 'leave-studio' | 'clear-files'
  >(null);
  /** The last file removed, for a few seconds of Undo. */
  const [removedFile, setRemovedFile] = useState<{
    file: ParsedSourceMaterial;
    index: number;
  } | null>(null);
  /** "Keep at least one …" after a tap on the last selected type or language. */
  const [keepOneHint, setKeepOneHint] = useState<null | 'type' | 'language'>(null);
  const isOnline = useOnlineStatus();
  // Touch screens get "Upload files" as the main upload button: folder pickers mostly do not
  // exist on phones, and there is nothing to drag a file from.
  const [isCoarsePointer] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches
  );
  const [folderUploadSupported] = useState(() => {
    if (typeof document === 'undefined') return false;
    const supported = 'webkitdirectory' in document.createElement('input');
    // Android and iPhone browsers expose the property but open a plain file picker.
    const mobileBrowser =
      typeof navigator !== 'undefined' && /Android|iPhone|iPod|Mobile/i.test(navigator.userAgent);
    return supported && !mobileBrowser;
  });
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const errorAlertRef = useRef<HTMLDivElement>(null);
  const step1ErrorRef = useRef<HTMLParagraphElement>(null);
  const outcomeRef = useRef<HTMLElement>(null);
  const researchBandRef = useRef<HTMLDivElement>(null);
  const pendingErrorFocusRef = useRef(false);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  // Per-run AbortController (plan-006 cancel semantics carried over plan-014's runner seam):
  // the Cancel control and unmount abort the current run's controller, and the compile runner
  // checks `signal.aborted` at the exact plan-006 check points.
  const compileAbortRef = useRef<AbortController | null>(null);

  // Unmount cleanup: abort any in-flight compile loop so it stops issuing paid batch calls.
  useEffect(() => {
    return () => {
      compileAbortRef.current?.abort();
    };
  }, []);

  // The batch already in flight finishes before the abort lands (plan 006), so the button
  // says so instead of looking unresponsive for up to one batch.
  const [cancelRequested, setCancelRequested] = useState(false);
  const cancelCompile = useCallback(() => {
    setCancelRequested(true);
    compileAbortRef.current?.abort();
  }, []);

  // YouTube transcript + webpage-reader ingestion cluster (DEBT-04): moved verbatim into
  // src/hooks/useYouTubeTranscripts.ts. transcribeYouTubeVideoIds is also used by the file
  // ingestion path (videos embedded in uploaded files), so it is consumed from here.
  const {
    youtubeTranscripts,
    setYoutubeTranscripts,
    youtubeUrlInput,
    setYoutubeUrlInput,
    isTranscribingYt,
    ytProgress,
    expandedYtIds,
    setExpandedYtIds,
    transcribeYouTubeVideoIds,
    handleAddYouTubeUrl,
    handleScanPastedForYouTube,
    webpageUrlInput,
    setWebpageUrlInput,
    isReadingWebpage,
    handleReadWebpageUrl
  } = useYouTubeTranscripts({
    pastedText,
    setParsedFiles,
    setBankTitle,
    setErrorMsg: setLinkError,
    initialTranscripts: carried?.youtubeTranscripts
  });

  const [compileProgress, setCompileProgress] =
    useState<CompileProgressState>(INITIAL_COMPILE_PROGRESS);
  const [showCliLogs, setShowCliLogs] = useState(true);
  const cliBottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getDecryptedOpenRouterApiKey().then((k) => setHasUserKey(Boolean(k && k.trim())));
  }, []);

  const handleSaveInlineKey = async () => {
    const trimmed = inlineKeyInput.trim();
    if (!trimmed || inlineKeyState === 'saving') return;
    setInlineKeyState('saving');
    try {
      const { encryptOpenRouterKey } = await import('../lib/secretVault');
      const encrypted = await encryptOpenRouterKey(trimmed);
      const settings = await getOrCreateSettings();
      await db.settings.put({ ...settings, encryptedOpenRouterKey: encrypted });
      setHasUserKey(true);
      setOcrKeyRejected(false);
      setInlineKeyInput('');
      setInlineKeyState('saved');
      setTimeout(() => setInlineKeyState('idle'), 2500);
    } catch {
      setInlineKeyState('error');
    }
  };

  useEffect(() => {
    if (showCliLogs && cliBottomRef.current) {
      cliBottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [compileLogs, showCliLogs]);

  // Back to the top, and focus on the step title, when the step changes (Next / Back). The
  // focused button sat in the step that just became hidden, so focus fell to <body>.
  const stepFocusReadyRef = useRef(false);
  useEffect(() => {
    scrollStudioToTop();
    if (!stepFocusReadyRef.current) {
      stepFocusReadyRef.current = true;
      return;
    }
    stepHeadingRef.current?.focus({ preventScroll: true });
  }, [step]);

  // Back to the top when a compile starts. Only then: this used to also fire when a compile
  // failed or was cancelled, so a phone showed the top of a long form and never the error.
  useEffect(() => {
    if (isCompiling) scrollStudioToTop();
  }, [isCompiling]);

  // A failed compile: bring its error into view and focus it once the form is back.
  useEffect(() => {
    if (isCompiling || !errorMsg || !pendingErrorFocusRef.current) return;
    pendingErrorFocusRef.current = false;
    revealAndFocus(errorAlertRef.current);
  }, [isCompiling, errorMsg]);

  // A short, cancelled or interrupted compile: show what was saved.
  useEffect(() => {
    if (compileOutcome && !isCompiling) revealAndFocus(outcomeRef.current);
  }, [compileOutcome, isCompiling]);

  useEffect(() => {
    getOrCreateSettings().then((s) => {
      // A restored draft (or this session's own choice) keeps the language the student picked.
      if (!appendToBank && !carried && !restoredDraft?.outputLanguage) {
        setOutputLanguage(s.defaultOutputLanguage);
      }
      if (s.preferredModel && !carried) {
        setSelectedModel(s.preferredModel);
      }
    });
    fetchOpenRouterModelCatalog().then(setModelCatalog);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only settings/catalog hydration; re-running on appendToBank would re-fetch the catalog and clobber a language the user already picked
  }, []);

  // A reload on step 2 keeps the notes (draft) but not the files, transcripts, webpage or OCR
  // text, and step 2 then compiled from the notes alone without a word. A step-2 mount that did
  // not come from this page session goes back to step 1, and says what was lost.
  const [lostSourcesOnReload, setLostSourcesOnReload] = useState(() =>
    carried
      ? Boolean(carried.lostSourcesOnReload)
      : !isCompileRunActive() && hadStudioSources(baseRoute)
  );
  const [mountedOnStep2WithoutSources] = useState(() => step === 2 && !carried);
  useEffect(() => {
    if (mountedOnStep2WithoutSources) navigate(baseRoute, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only redirect
  }, []);

  // The page was closed or reloaded mid-compile last time. Batches are saved as they finish,
  // so say how far it got and offer the way on.
  const [interruptedMarker] = useState<CompileMarker | null>(() =>
    isCompileRunActive() ? null : readCompileMarker()
  );
  useEffect(() => {
    if (!interruptedMarker) return;
    let cancelled = false;
    const marker = interruptedMarker;
    const load = async () => {
      const bank = marker.bankId ? await db.questionBanks.get(marker.bankId) : undefined;
      const saved = bank
        ? await db.questions
            .where('bankId')
            .equals(bank.id)
            .filter((q) => (q.createdAt || 0) >= marker.startedAt)
            .count()
        : 0;
      // Cleared only once shown: a studio that unmounts first (a redirect that remounts it)
      // leaves the marker for the next one.
      if (cancelled) return;
      clearCompileMarker();
      setCompileOutcome({
        bankId: bank?.id ?? '',
        title: bank?.title ?? marker.title,
        saved,
        target: marker.targetCount,
        interrupted: true,
        detail:
          saved > 0
            ? 'Your last compile stopped when the page closed. The batches that finished are saved.'
            : 'Your last compile stopped when the page closed, before any questions were saved.'
      });
    };
    load().catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only recovery notice
  }, []);

  // New-bank draft: saved 400 ms after the last change, flushed on pagehide so a reload right
  // after typing keeps it. Stopped (and cleared) by Cancel or a successful compile.
  const draftRef = useRef<StudioDraft | null>(null);
  // Already stopped when this session saved a bank (a carried result): a draft written now
  // would bring that bank's title back after a reload, ready to be created a second time.
  const draftStoppedRef = useRef(Boolean(carried?.outcome && !appendToBank));
  // The language is saved only once the student picks one: a draft written right after mount
  // would otherwise pin today's Settings default over a later change there.
  const outputLanguageChosenRef = useRef(Boolean(restoredDraft?.outputLanguage || carried));
  useEffect(() => {
    if (appendToBank || draftStoppedRef.current) return;
    const draft: StudioDraft = {
      bankTitle,
      subjectCode,
      pastedText,
      selectedTypes,
      targetQuestionCount,
      outputLanguage: outputLanguageChosenRef.current ? outputLanguage : undefined,
      selectedLanguages,
      difficulty,
      studentFamiliarity,
      studentHobby
    };
    draftRef.current = draft;
    const timer = window.setTimeout(() => {
      if (!draftStoppedRef.current) writeStudioDraft(draft);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    appendToBank,
    bankTitle,
    subjectCode,
    pastedText,
    selectedTypes,
    targetQuestionCount,
    outputLanguage,
    selectedLanguages,
    difficulty,
    studentFamiliarity,
    studentHobby
  ]);
  useEffect(() => {
    if (appendToBank) return;
    const flush = () => {
      if (!draftStoppedRef.current && draftRef.current) writeStudioDraft(draftRef.current);
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [appendToBank]);

  // This page session's in-memory copy of every input (see StudioCarry). Written after each
  // render, so it is current before any navigation can remount the studio.
  const carryStoppedRef = useRef(false);
  useEffect(() => {
    if (carryStoppedRef.current) return;
    studioCarry = buildCarrySnapshot(baseRoute);
  });

  const hasUnsavedSources = parsedFiles.length > 0 || youtubeTranscripts.length > 0;
  useEffect(() => {
    if (carryStoppedRef.current) return;
    markStudioSources(baseRoute, hasUnsavedSources);
    if (hasUnsavedSources) setLostSourcesOnReload(false);
  }, [baseRoute, hasUnsavedSources]);

  /** Ends this studio session: the draft, the in-memory copy and the reload mark. */
  const stopDraft = () => {
    carryStoppedRef.current = true;
    if (studioCarry?.route === baseRoute) studioCarry = null;
    markStudioSources(baseRoute, false);
    if (appendToBank) return;
    draftStoppedRef.current = true;
    clearStudioDraft();
  };

  // Each keystroke in the notes box re-renders the whole studio. What is derived from the notes
  // (YouTube link scan, char total, estimate, model ranking) reads this deferred copy, so the
  // urgent render that echoes the keystroke skips that work.
  const deferredPastedText = useDeferredValue(pastedText);
  const pastedYouTubeIds = useMemo(
    () => extractYouTubeVideoIds(deferredPastedText),
    [deferredPastedText]
  );
  const pastedChars = deferredPastedText.trim().length;

  // The link section starts folded; anything in it (a transcript, links found in the notes, a
  // typed URL, a running request or an error) opens it, so nothing it holds is hidden.
  const linksHaveContent =
    youtubeTranscripts.length > 0 ||
    pastedYouTubeIds.length > 0 ||
    Boolean(youtubeUrlInput.trim()) ||
    Boolean(webpageUrlInput.trim()) ||
    Boolean(linkError) ||
    isTranscribingYt ||
    isReadingWebpage;
  const [linksOpen, setLinksOpen] = useState(linksHaveContent);
  useEffect(() => {
    if (linksHaveContent) setLinksOpen(true);
  }, [linksHaveContent]);

  const totalSourceChars =
    pastedChars +
    parsedFiles.filter((f) => f.fileType !== 'image').reduce((acc, f) => acc + f.charCount, 0) +
    youtubeTranscripts.reduce((acc, yt) => acc + yt.charCount, 0);
  const totalImages = parsedFiles.filter((f) => f.fileType === 'image').length;
  const safeQuestionCount = Math.max(minAllowedQuestions, targetQuestionCount || 100);

  const finalTitle = bankTitle.trim() || 'Custom Course Final Question Bank';

  const compileLabels = deriveCompileLabels({
    compileProgress,
    enableWebSearch,
    safeQuestionCount,
    selectedModel,
    parsedFilesCount: parsedFiles.length,
    youtubeTranscriptsCount: youtubeTranscripts.length,
    hasPastedText: pastedChars > 0,
    discoveredWebSourcesCount: discoveredWebSources.length,
    researchSkipped: enableWebSearch && Boolean(researchSkippedReason)
  });
  const {
    step1Status,
    step2Status,
    step3Status,
    step4Status,
    progressPercent,
    step1Description,
    step2Description,
    step3Description,
    step4Description
  } = compileLabels;

  const handleUpdatePdfPageRange = (fileId: string, startPage: number, endPage: number) => {
    setParsedFiles((prev) =>
      prev.map((f) => (f.id === fileId ? slicePdfPageRange(f, startPage, endPage) : f))
    );
  };

  /**
   * Sends the pre-rendered page images of a scanned PDF to the vision OCR sub-agent
   * (via /api/vision-ocr), OCR_PAGES_PER_REQUEST pages per request in page order, and
   * replaces the material's text with the result. One request used to carry every page, which
   * could pass the worker's 20 MB cap. The spend is kept on the material (`ocrCostUsd`) and
   * added to the bank's recorded cost at save time; it used to be dropped.
   */
  const handleRunOcrOnScannedPdf = async (fileId: string) => {
    const material = parsedFiles.find((f) => f.id === fileId);
    const pages = material?.isScannedPdf ? (material.pageImageDataUrls ?? []) : [];
    if (!material || pages.length === 0 || ocrInFlightRef.current.has(fileId)) return;
    ocrInFlightRef.current.add(fileId);
    const apiKey = await getDecryptedOpenRouterApiKey();
    if (!apiKey) {
      ocrInFlightRef.current.delete(fileId);
      // The key field sits under the OCR button: going to Settings used to drop every file.
      setHasUserKey(false);
      setFileNotice({
        tone: 'error',
        text: 'Vision OCR runs on your own OpenRouter key. Paste it in the field under the OCR button.'
      });
      return;
    }
    setRunningOcrIds((prev) => new Set(prev).add(fileId));
    setFileNotice(null);

    let spentUsd = 0;
    let range = '';
    let failedStatus: number | undefined;
    // Cost is recorded on every path, including failures: those requests were billed too.
    const recordOcrResult = (patch?: Partial<ParsedSourceMaterial>) => {
      if (!patch && spentUsd <= 0) return;
      setParsedFiles((prev) =>
        prev.map((f) =>
          f.id === fileId ? { ...f, ...patch, ocrCostUsd: (f.ocrCostUsd || 0) + spentUsd } : f
        )
      );
    };
    try {
      const texts: string[] = [];
      for (const chunk of ocrPageChunks(pages)) {
        range =
          chunk.firstPage === chunk.lastPage
            ? `page ${chunk.firstPage}`
            : `pages ${chunk.firstPage}–${chunk.lastPage}`;
        setOcrProgress((prev) => ({ ...prev, [fileId]: `Reading ${range} of ${pages.length}…` }));
        const resp = await fetch('/api/vision-ocr', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-OpenRouter-Key': apiKey
          },
          body: JSON.stringify({
            model: visionModel,
            images: chunk.pages
          })
        });
        if (!resp.ok) {
          failedStatus = resp.status;
          const errData = await resp.json().catch(() => ({}));
          throw new Error((errData as any)?.error || `OCR request failed (HTTP ${resp.status})`);
        }
        const result = (await resp.json()) as { extractedText?: string; costUsd?: number };
        spentUsd += Number(result.costUsd) || 0;
        const text = (result.extractedText || '').trim();
        if (text) texts.push(offsetOcrPageLabels(text, chunk.firstPage - 1));
      }
      const fullText = texts.join('\n\n');
      if (!fullText) {
        // Keep the scanned state (and its page images) so the student can try again.
        recordOcrResult();
        setFileNotice({
          tone: 'error',
          text: `Vision OCR found no text on the ${pages.length} page${pages.length === 1 ? '' : 's'} of ${material.fileName}. Try again, or pick another Vision / OCR model in step 2.`
        });
        return;
      }
      recordOcrResult({
        extractedText: fullText,
        charCount: fullText.length,
        isScannedPdf: false, // OCR succeeded — clear the scanned flag
        scannedReason: undefined,
        pageImageDataUrls: undefined, // free memory
        // The text layer was empty on every page; without this the page-range filter would
        // rebuild the text from those empty pages and wipe the OCR result.
        pagesText: undefined,
        selectedPageRange: [1, pages.length]
      });
    } catch (ocrErr) {
      recordOcrResult();
      const detail = plainNetworkError(
        ocrErr instanceof Error && ocrErr.message ? ocrErr.message : 'Unknown error'
      );
      // Only a 401 is about the key; naming the key for every failure sent students to the
      // wrong fix.
      if (failedStatus === 401) setOcrKeyRejected(true);
      setFileNotice({
        tone: 'error',
        text:
          failedStatus === 401
            ? `Vision OCR failed: ${detail}. OpenRouter did not accept your key: paste a new one in the field under the OCR button.`
            : `Vision OCR stopped at ${range} of ${pages.length} in ${material.fileName}: ${detail}. Try again, or pick another Vision / OCR model in step 2.`
      });
    } finally {
      ocrInFlightRef.current.delete(fileId);
      setRunningOcrIds((prev) => {
        const next = new Set(prev);
        next.delete(fileId);
        return next;
      });
      setOcrProgress((prev) => {
        const next = { ...prev };
        delete next[fileId];
        return next;
      });
    }
  };

  // The tools a compile will really use. In Auto mode the run picks autoRecommendTools(...)
  // at compile time, while the switches, the "N OF M ACTIVE" chip and the progress panel
  // showed the raw state (every tool on by default) — so the screen listed tools that never
  // ran. Everything visible now reads this, using the same inputs as the run.
  const effectiveTools: ToolId[] = useMemo(
    () =>
      toolOrchestrationMode === 'auto'
        ? autoRecommendTools({
            subjectCode,
            subjectTitle: appendToBank ? appendToBank.title : bankTitle.trim(),
            hasYoutubeLinks: youtubeTranscripts.length > 0,
            enableWebSearch,
            questionTypes: selectedTypes
          })
        : enabledTools,
    [
      toolOrchestrationMode,
      subjectCode,
      appendToBank,
      bankTitle,
      youtubeTranscripts.length,
      enableWebSearch,
      selectedTypes,
      enabledTools
    ]
  );

  const toggleToolId = (toolId: ToolId) => {
    // Leaving Auto starts from what the screen showed, not from the hidden raw state.
    const base = toolOrchestrationMode === 'auto' ? effectiveTools : enabledTools;
    setToolOrchestrationMode('manual');
    const next = base.includes(toolId) ? base.filter((id) => id !== toolId) : [...base, toolId];
    if (toolId === 'web_search') {
      setEnableWebSearch(next.includes('web_search'));
    }
    setEnabledTools(next.length > 0 ? next : [toolId]);
  };

  const handleSetAutoTools = () => {
    setToolOrchestrationMode('auto');
    const recommended = autoRecommendTools({
      subjectCode,
      subjectTitle: bankTitle,
      hasYoutubeLinks: youtubeTranscripts.length > 0,
      enableWebSearch,
      questionTypes: selectedTypes
    });
    setEnabledTools(recommended);
  };

  // Free-ness is decided from the live catalog entry (which carries `isFree`), not the id suffix:
  // `openrouter/free` and the `stealth/*` previews are $0.00 without a `:free` suffix.
  const isFreeModelSelection = isFreeModel(
    modelCatalog.find((m) => m.id === normalizeOpenRouterModelId(selectedModel)),
    selectedModel
  );

  // The +TOKENS tools this compile will run, and the languages it translates into: the
  // estimate used to ignore both, though each one adds output to every question.
  const promptToolCount = useMemo(
    () =>
      effectiveTools.filter((id) => TOOL_REGISTRY.find((t) => t.id === id)?.kind === 'prompt')
        .length,
    [effectiveTools]
  );
  const languageCount = translationTargets(outputLanguage, selectedLanguages).length;

  const estimateInput: Parameters<typeof estimateBankCompilationCost>[0] = useMemo(
    () => ({
      charCount: totalSourceChars,
      imageCount: totalImages,
      targetQuestionCount: safeQuestionCount,
      modelId: selectedModel,
      subAgentModelId: translationModel,
      subAgentModels: {
        translation: translationModel,
        research: researchModel,
        vision: visionModel
      },
      agentRoutingMode,
      languageCount,
      promptToolCount,
      enableWebSearch,
      catalog: modelCatalog
    }),
    [
      totalSourceChars,
      totalImages,
      safeQuestionCount,
      selectedModel,
      translationModel,
      researchModel,
      visionModel,
      agentRoutingMode,
      languageCount,
      promptToolCount,
      enableWebSearch,
      modelCatalog
    ]
  );
  const costEstimate = useMemo(() => estimateBankCompilationCost(estimateInput), [estimateInput]);
  const imageUsage = compileImageUsage(totalImages, costEstimate.batchCount);
  // What the images cost in mobile data: each batch uploads its own copies (imagesForBatch).
  const imageUpload = useMemo(() => {
    const sizes = parsedFiles
      .filter((f) => f.fileType === 'image' && f.imageDataUrl)
      .map((f) => f.imageDataUrl!.length);
    const storedBytes = sizes.reduce((sum, n) => sum + n, 0);
    let uploadBytes = 0;
    for (let k = 0; k < costEstimate.batchCount; k++) {
      for (const n of imagesForBatch(sizes, k, costEstimate.batchCount)) uploadBytes += n;
    }
    return { storedBytes, uploadBytes };
  }, [parsedFiles, costEstimate.batchCount]);

  // Live estimate for the model the rate-limit notice suggests (no fixed price in the copy).
  const rateLimitSwitchCostUsd = useMemo(() => {
    if (!rateLimitRecovery) return null;
    if (resolveModelInfo(rateLimitRecovery.modelId, modelCatalog).priceKnown === false) return null;
    return estimateBankCompilationCost({ ...estimateInput, modelId: rateLimitRecovery.modelId })
      .totalCostUsd;
  }, [rateLimitRecovery, modelCatalog, estimateInput]);

  const modelRecommendation = useMemo(
    () => ({
      subjectCode,
      bankTitle,
      sourceText: deferredPastedText.slice(0, 4000),
      imageCount: totalImages,
      sourceChars: totalSourceChars
    }),
    [subjectCode, bankTitle, deferredPastedText, totalImages, totalSourceChars]
  );

  // Stable, so the ModelPicker's effects do not re-run on every studio render.
  const handleMainModelChange = useCallback((id: string, cat: ModelPricingInfo[]) => {
    setSelectedModel(id);
    setModelCatalog(cat);
  }, []);

  const toggleQuestionType = (t: QuestionType) => {
    // The last selected type stays on; the tap used to do nothing without a word.
    if (selectedTypes.length === 1 && selectedTypes[0] === t) {
      setKeepOneHint('type');
      return;
    }
    setKeepOneHint(null);
    setSelectedTypes((prev) => {
      if (prev.includes(t)) {
        return prev.length > 1 ? prev.filter((item) => item !== t) : prev;
      }
      return [...prev, t];
    });
  };

  const toggleTranslationLanguage = (code: string) => {
    if (selectedLanguages.length === 1 && selectedLanguages[0] === code) {
      setKeepOneHint('language');
      return;
    }
    setKeepOneHint(null);
    setSelectedLanguages((prev) =>
      prev.includes(code)
        ? prev.length > 1
          ? prev.filter((c) => c !== code)
          : prev
        : [...prev, code]
    );
  };

  /** Removes one file and offers Undo for a few seconds (OCR text may have been paid for). */
  const removeParsedFile = (fileId: string) => {
    const index = parsedFiles.findIndex((item) => item.id === fileId);
    if (index < 0) return;
    const file = parsedFiles[index];
    setParsedFiles((prev) => prev.filter((item) => item.id !== fileId));
    setRemovedFile({ file, index });
  };
  const undoRemoveFile = () => {
    if (!removedFile) return;
    const { file, index } = removedFile;
    setParsedFiles((prev) =>
      prev.some((p) => p.id === file.id)
        ? prev
        : [...prev.slice(0, index), file, ...prev.slice(index)]
    );
    setRemovedFile(null);
  };
  useEffect(() => {
    if (!removedFile) return;
    const timer = window.setTimeout(() => setRemovedFile(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [removedFile]);

  const processSelectedFiles = async (rawFiles: File[] | FileList, sourceFolderName?: string) => {
    const allFiles = Array.from(rawFiles);
    const supportedFiles = filterSupportedStudyFiles(allFiles);
    // Every file that does not make it in is named, with the reason. Skips used to go to the
    // console only, so a folder upload could silently lose half its files.
    const skipped: string[] = allFiles
      .filter((f) => !supportedFiles.includes(f))
      .map((f) => `${f.name} (unsupported type)`);
    const describeSkipped = () =>
      `${skipped.slice(0, 5).join('; ')}${skipped.length > 5 ? `; and ${skipped.length - 5} more` : ''}`;
    if (supportedFiles.length === 0) {
      // A drop sets the busy flag before calling in; clear it here or the "Reading files…"
      // indicator spun forever after dropping only unsupported items.
      setIsParsing(false);
      setFileNotice({
        tone: 'error',
        text: `No supported study files (.pdf, .docx, .html, .md, .txt, .tex, images) found in the selected folder/files.${
          skipped.length > 0 ? ` Skipped: ${describeSkipped()}.` : ''
        }`
      });
      return;
    }
    setIsParsing(true);
    setParsingProgress({
      current: 0,
      total: supportedFiles.length,
      currentFileName: ''
    });
    setFileNotice(null);
    setStep1Error(null);
    try {
      const detectedYtMap: Array<{ ids: string[]; fileName: string }> = [];
      let successCount = 0;

      for (let i = 0; i < supportedFiles.length; i++) {
        const file = supportedFiles[i];
        const displayLabel =
          (file as any).customRelativePath || file.webkitRelativePath || file.name;
        setParsingProgress({
          current: i + 1,
          total: supportedFiles.length,
          currentFileName: displayLabel
        });
        try {
          const parsed = await parseUploadedFile(file);
          if (
            parsed.extractedText.trim().length > 0 ||
            parsed.imageDataUrl ||
            parsed.isScannedPdf ||
            (parsed.youtubeVideoIds && parsed.youtubeVideoIds.length > 0)
          ) {
            successCount++;
            setParsedFiles((prev) => {
              const fileKey = parsed.relativePath || parsed.fileName;
              if (prev.some((p) => (p.relativePath || p.fileName) === fileKey)) {
                return prev;
              }
              return [...prev, parsed];
            });
          } else {
            skipped.push(`${displayLabel} (no readable text)`);
          }
          if (parsed.youtubeVideoIds && parsed.youtubeVideoIds.length > 0) {
            detectedYtMap.push({
              ids: parsed.youtubeVideoIds,
              fileName: parsed.relativePath || parsed.fileName
            });
          }
        } catch (fileErr) {
          console.warn(`[Ingest] Skipping unreadable file ${displayLabel}:`, fileErr);
          skipped.push(
            `${displayLabel} (${fileErr instanceof Error && fileErr.message ? fileErr.message : 'unreadable'})`
          );
        }
      }

      if (successCount === 0) {
        setFileNotice({
          tone: 'error',
          text: `Could not extract readable text or content from the selected files.${
            skipped.length > 0 ? ` Skipped: ${describeSkipped()}.` : ''
          }`
        });
      } else if (skipped.length > 0) {
        // A partial result is information, not an error: the added files are fine.
        setFileNotice({
          tone: 'info',
          text: `Added ${successCount} file${successCount === 1 ? '' : 's'}. Skipped ${skipped.length}: ${describeSkipped()}.`
        });
      }

      // Fill the course code and title only while they are still empty — read the latest
      // value, not the one captured when parsing started, so anything typed during a long
      // folder parse is kept.
      if (sourceFolderName) {
        const codeMatch = sourceFolderName.match(
          /\b([A-Za-z]{2,5})[-_\s]+(\d{3,4}(?:[-_]\d{1,2})?)\b/
        );
        if (codeMatch) {
          const inferredCode = `${codeMatch[1].toUpperCase()} ${codeMatch[2].replace('_', '-')}`;
          setSubjectCode((prev) => (prev.trim() ? prev : inferredCode));
        }
      }

      let autoTitle = '';
      if (sourceFolderName) {
        const cleanTitle = sourceFolderName.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
        autoTitle = `${cleanTitle} — Final Exam Bank`;
      } else if (supportedFiles[0]) {
        const rel =
          (supportedFiles[0] as any).customRelativePath ||
          supportedFiles[0].webkitRelativePath ||
          '';
        const topFolder = rel.includes('/') ? rel.split('/')[0] : '';
        autoTitle = topFolder
          ? `${topFolder.replace(/[_-]+/g, ' ')} — Final Exam Bank`
          : `${supportedFiles[0].name.replace(/\.[^.]+$/, '')} — Final Exam Bank`;
      }
      if (autoTitle) {
        setBankTitle((prev) => (prev.trim() ? prev : autoTitle));
      }

      // Automatically transcribe any YouTube videos embedded/linked inside uploaded files (isolated)
      for (const group of detectedYtMap) {
        try {
          await transcribeYouTubeVideoIds(group.ids, group.fileName);
        } catch (ytErr) {
          console.warn('[Ingest] YouTube auto-transcribe warning:', ytErr);
        }
      }
    } catch (err) {
      setFileNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to parse one or more uploaded files.'
      });
    } finally {
      setIsParsing(false);
      setParsingProgress(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    await processSelectedFiles(files);
    e.target.value = '';
  };

  const handleFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const firstRel = files[0]?.webkitRelativePath || '';
    const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : '';
    await processSelectedFiles(files, folderName);
    e.target.value = '';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsParsing(true);
      try {
        const extractedFiles = await extractFilesFromDataTransfer(e.dataTransfer.items);
        const firstRel =
          (extractedFiles[0] as any)?.customRelativePath ||
          extractedFiles[0]?.webkitRelativePath ||
          '';
        const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : '';
        await processSelectedFiles(extractedFiles, folderName);
      } catch {
        setFileNotice({ tone: 'error', text: 'Failed to read dropped folder or files.' });
      } finally {
        setIsParsing(false);
      }
    } else if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processSelectedFiles(Array.from(e.dataTransfer.files), '');
    }
  };

  const loadSampleMaterial = () => {
    setBankTitle('Thermodynamics, Fluid Mechanics & Control Systems Final Bank');
    setSubjectCode('MECH-302');
    setPastedText(
      `Chapter 4: First and Second Laws of Thermodynamics & Heat Engines
1. Conservation of Energy in Control Volumes: The steady-flow energy equation states that heat added Q minus shaft work W equals the mass flow rate m_dot multiplied by enthalpy, kinetic, and potential energy changes.
2. Carnot Cycle Efficiency: No heat engine operating between two thermal reservoirs at absolute temperatures T_H (hot reservoir) and T_C (cold reservoir) can be more efficient than a reversible Carnot engine, where maximum thermal efficiency is eta_max = 1 - (T_C / T_H).
3. Bernoulli's Incompressible Flow Principle: Along a streamline in steady, inviscid, incompressible flow, the sum of static pressure P, dynamic pressure (1/2) * rho * v^2, and hydrostatic pressure rho * g * z remains constant.
4. PID Feedback Controller Transfer Function: Proportional-Integral-Derivative control computes actuator effort u(t) = K_p e(t) + K_i integral(e) dt + K_d de/dt. Increasing derivative gain K_d adds damping and reduces overshoot when tuned properly.`
    );
  };

  // Web research runs on the student's own key in Multi-Agent mode (the worker answers 403
  // without one). It used to fail silently mid-compile and the run went on as if it had worked.
  const researchNeedsKey =
    enableWebSearch &&
    agentRoutingMode === 'multi_agent' &&
    !hasUserKey &&
    !(cachedPastExamDigest && discoveredWebSources.length > 0);

  // Back gesture during a compile. BrowserRouter has no navigation blocker, so a compile pushes
  // a duplicate history entry for this page: Back pops it (the URL does not change, the studio
  // stays) and the studio asks before stopping. Without it, Back hid the progress, and a second
  // Back unmounted the studio and aborted the compile.
  const locationRef = useRef(location);
  useEffect(() => {
    locationRef.current = location;
  });
  const isCompilingRef = useRef(false);
  useEffect(() => {
    isCompilingRef.current = isCompiling;
    // The compile ended while its stop dialog was open: nothing left to stop.
    if (!isCompiling) {
      setConfirmDialog((open) =>
        open === 'stop-compile' || open === 'leave-compile' ? null : open
      );
    }
  }, [isCompiling]);
  // The app header's back button, logo and Settings link would unmount the studio and stop the
  // compile without asking. While compiling, they open the same stop dialog and only navigate
  // once the student confirms (src/lib/leaveGuard.ts).
  const pendingHeaderLeaveRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    setLeaveGuard((proceed) => {
      if (!isCompilingRef.current) return false;
      pendingHeaderLeaveRef.current = proceed;
      setConfirmDialog('stop-compile');
      return true;
    });
    return () => setLeaveGuard(null);
  }, []);
  const compileGuardRef = useRef(false);
  const pushCompileGuard = () => {
    navigate(locationRef.current.pathname, { state: { [COMPILE_GUARD_STATE_KEY]: true } });
    compileGuardRef.current = true;
  };
  const popCompileGuard = () => {
    if (!compileGuardRef.current) return;
    compileGuardRef.current = false;
    const state = locationRef.current.state as Record<string, unknown> | null;
    if (mountedRef.current && state?.[COMPILE_GUARD_STATE_KEY]) navigate(-1);
  };
  useEffect(() => {
    const state = location.state as Record<string, unknown> | null;
    if (!compileGuardRef.current || state?.[COMPILE_GUARD_STATE_KEY]) return;
    compileGuardRef.current = false;
    if (isCompilingRef.current) setConfirmDialog('leave-compile');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per history entry
  }, [location.key]);

  // Synchronous guard: two taps before the next render both passed the checks below.
  const compileStartingRef = useRef(false);
  const handleCompileBank = async () => {
    if (compileStartingRef.current || isCompiling) return;
    setErrorMsg(null);
    setRateLimitRecovery(null);
    setCompileOutcome(null);
    if (!isOnline) {
      setErrorMsg(OFFLINE_COMPILE_MESSAGE);
      return;
    }
    const combinedText = [
      pastedText.trim(),
      ...parsedFiles.filter((f) => f.fileType !== 'image').map((f) => f.extractedText),
      ...youtubeTranscripts.map((yt) => yt.fullTranscript)
    ]
      .filter(Boolean)
      .join('\n\n');

    const imageAttachments = parsedFiles
      .filter((f) => f.fileType === 'image' && f.imageDataUrl)
      .map((f) => ({ name: f.fileName, dataUrl: f.imageDataUrl! }));

    // A scan that has not been OCR'd contributes next to nothing. Compiling anyway would build
    // the bank from the web-search results instead of the student's pages, without saying so.
    const unreadScans = parsedFiles.filter((f) => f.isScannedPdf);
    if (unreadScans.length > 0) {
      pendingErrorFocusRef.current = true;
      setErrorMsg(
        `${unreadScans.map((f) => f.fileName).join(', ')} ${
          unreadScans.length === 1 ? 'is a scanned PDF that has' : 'are scanned PDFs that have'
        } not been read yet, so the question bank would not use ${
          unreadScans.length === 1 ? 'its' : 'their'
        } pages. Run Vision OCR on ${unreadScans.length === 1 ? 'it' : 'them'} first, or remove ${
          unreadScans.length === 1 ? 'it' : 'them'
        }.`
      );
      return;
    }

    if (!combinedText && imageAttachments.length === 0 && !enableWebSearch && !appendToBank) {
      pendingErrorFocusRef.current = true;
      setErrorMsg(
        'Please upload at least one study document (PDF, DOCX, MD, TXT, Image), paste notes, or turn on Online past-exam web search.'
      );
      return;
    }

    if (!appendToBank) {
      if (!subjectCode.trim()) {
        setStep1Validated(true);
        setStep(1);
        showStep1Error('Enter a Course code (e.g. CS-301, MATH-201, BIO-101).');
        return;
      }
      if (!bankTitle.trim()) {
        setStep1Validated(true);
        setStep(1);
        showStep1Error('Enter a Title for this question bank.');
        return;
      }
    }

    if (researchNeedsKey) {
      // The key may have been added in Settings since this page loaded.
      const storedKey = await getDecryptedOpenRouterApiKey();
      if (!storedKey?.trim()) {
        revealAndFocus(researchBandRef.current);
        return;
      }
      setHasUserKey(true);
    }

    const finalTitle = appendToBank ? appendToBank.title : bankTitle.trim();
    const finalSubjectCode = appendToBank ? appendToBank.code : subjectCode.trim().toUpperCase();
    compileStartingRef.current = true;
    let lease: CompileLease;
    try {
      const claim = await claimCompileRun();
      if (!claim.ok) {
        setErrorMsg(
          claim.reason === 'other-tab'
            ? COMPILE_RUNNING_ELSEWHERE_MESSAGE
            : 'A compile is still running on this page. Wait for it to finish, then try again.'
        );
        pendingErrorFocusRef.current = true;
        return;
      }
      lease = claim.lease;
    } finally {
      compileStartingRef.current = false;
    }
    // Fresh controller per run: an earlier cancelled run cannot leak into this one, and
    // navigation is skipped on cancel so the user can legitimately start a fresh compile.
    const abortController = new AbortController();
    compileAbortRef.current = abortController;
    const compileStartedAt = Date.now();
    setCancelRequested(false);
    setResearchSkippedReason(null);
    setIsCompiling(true);
    pushCompileGuard();
    // Read back on the next visit if this page is closed mid-compile (see interruptedMarker).
    const marker: CompileMarker = {
      route: baseRoute,
      bankId: appendToBank?.id,
      title: finalTitle,
      targetCount: safeQuestionCount,
      startedAt: compileStartedAt
    };
    writeCompileMarker(marker);
    setCompileLogs(['Initializing Question Bank Compiler Script...']);
    const batchSize = 10;
    const plannedBatches = Math.max(1, Math.ceil(safeQuestionCount / batchSize));
    setCompileProgress({
      stage: enableWebSearch ? 'researching' : 'balancing',
      currentBatch: 0,
      totalBatches: plannedBatches,
      generatedCount: 0,
      targetCount: safeQuestionCount,
      coveredSourcesCount: 0,
      totalSegmentsCount: 0,
      discoveredWebSourcesCount: 0,
      statusMessage: enableWebSearch
        ? 'Searching online past exam papers and problem banks...'
        : 'Balancing course syllabus and notes across compilation batches...'
    });

    // Scanned-PDF OCR was paid for on step 1 and is recorded with this bank's first saved batch.
    // Remember what was counted, so a second compile from this page cannot count it again.
    const ocrCostByFile = new Map(
      parsedFiles.flatMap((f) =>
        f.ocrCostUsd && f.ocrCostUsd > 0 ? [[f.id, f.ocrCostUsd] as const] : []
      )
    );
    // Each accepted batch is written to the bank as it arrives (persistBatch below), so a
    // reload or a closed tab keeps every batch already paid for. They used to wait in memory
    // for one write at the very end.
    const bankId = appendToBank ? appendToBank.id : `bank-${Date.now()}`;
    let bankRecordSaved = Boolean(appendToBank);
    let unsavedCostUsd = 0;
    let recordedCostUsd = 0;
    let savedQuestionCount = 0;
    let ocrCostRecorded = false;
    let finishedNormally = false;
    let runResearchSkipped: string | null = null;
    let finalizeBank:
      | ((run: {
          formulaSheet: FormulaSheetItem[];
          usedSourceLabel?: string;
          totalCostUsd: number;
        }) => Promise<void>)
      | null = null;

    try {
      const decryptedApiKey = await getDecryptedOpenRouterApiKey();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (decryptedApiKey) {
        headers['X-OpenRouter-Key'] = decryptedApiKey;
      }

      let totalCostUsd = Array.from(ocrCostByFile.values()).reduce((sum, c) => sum + c, 0);
      if (totalCostUsd > 0) {
        setCompileLogs((prev) => [
          ...prev,
          `[Vision OCR] Adding $${totalCostUsd.toFixed(4)} of scanned-PDF OCR spend to this bank's recorded cost.`
        ]);
      }
      // Phase 1: "Search Once, Compile Batches" Online Past Exam Research Pass
      let activePastExamDigest = cachedPastExamDigest;
      let activeWebSources: WebSearchSourceItem[] = discoveredWebSources;

      if (enableWebSearch) {
        if (activePastExamDigest && activeWebSources.length > 0) {
          // A reused digest was paid for by the earlier run that fetched it; nothing to add.
          setCompileLogs((prev) => [
            ...prev,
            `[Web Search Pass] Reusing cached online past-exam research (${activeWebSources.length} references discovered during preview).`
          ]);
          setCompileProgress((prev) => ({
            ...prev,
            discoveredWebSourcesCount: activeWebSources.length,
            statusMessage: `Reusing ${activeWebSources.length} cached past-exam references. Balancing curriculum materials...`
          }));
        } else {
          setCompileLogs((prev) => [
            ...prev,
            `[Web Search Pass] Searching online past exam papers & problem banks for "${finalTitle}"...`
          ]);
          let skippedReason: string | null = null;
          try {
            const {
              ok,
              status,
              data: researchData,
              error
            } = await safeFetchJson<any>('/api/research-past-exams', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                subjectCode: finalSubjectCode,
                subjectTitle: finalTitle,
                sampleText: combinedText.slice(0, 2500),
                customSearchQuery: '',
                agentRoutingMode,
                model: agentRoutingMode === 'multi_agent' ? researchModel : selectedModel
              })
            });
            if (ok && researchData) {
              totalCostUsd += Number(researchData.costUsd) || 0;
              activePastExamDigest = researchData.digest || '';
              activeWebSources = Array.isArray(researchData.sources) ? researchData.sources : [];
              setDiscoveredWebSources(activeWebSources);
              setCachedPastExamDigest(activePastExamDigest);
              setCompileLogs((prev) => [
                ...prev,
                `✓ Discovered ${activeWebSources.length} online past-exam reference(s) via ${researchData.searchEngine || 'Web Search'}.`
              ]);
              setCompileProgress((prev) => ({
                ...prev,
                discoveredWebSourcesCount: activeWebSources.length,
                statusMessage: `Discovered ${activeWebSources.length} past exam reference(s). Balancing curriculum materials...`
              }));
              if (!activePastExamDigest.trim()) {
                skippedReason = 'the search found no past papers for this course';
              }
            } else {
              // A 403 (Multi-Agent without a key), a rate limit or an outage used to be
              // dropped without a word, and the questions were still labelled as past-paper.
              if (status === 403 && /own OpenRouter API key/i.test(error || '')) {
                setHasUserKey(false);
              }
              skippedReason = plainNetworkError(error) || `HTTP ${status}`;
            }
          } catch (researchErr) {
            skippedReason = plainNetworkError(
              researchErr instanceof Error ? researchErr.message : 'the search timed out'
            );
          }
          if (skippedReason) {
            skippedReason = skippedReason.replace(/[.\s]+$/, '');
            runResearchSkipped = skippedReason;
            setResearchSkippedReason(skippedReason);
            setCompileLogs((prev) => [
              ...prev,
              `! Web research skipped: ${skippedReason}. Compiling from your notes only.`
            ]);
            setCompileProgress((prev) => ({
              ...prev,
              statusMessage: 'Web research skipped. Compiling from your notes only...'
            }));
            // Research was the only source: there is nothing left to compile from.
            if (!combinedText && imageAttachments.length === 0 && !appendToBank) {
              throw new Error(
                `Web research was skipped (${skippedReason}), and there are no notes or files to compile from. Add study materials in step 1, or try again later.`
              );
            }
          }
        }
      }

      const batchSize = 10;
      const totalBatches = Math.max(1, Math.ceil(safeQuestionCount / batchSize));

      setCompileProgress((prev) => ({
        ...prev,
        stage: 'balancing',
        totalBatches,
        statusMessage:
          'Stratifying and balancing all course files and lectures evenly across batches...'
      }));

      // Build Stratified Full-Syllabus Chunks across all uploaded textbooks, documents, notes, and YouTube lectures
      const stratifiedInputs: StratifiedSourceInput[] = [
        ...parsedFiles
          .filter((f) => f.fileType !== 'image' && f.extractedText.trim())
          .map((f) => ({
            label:
              f.fileType === 'pdf' && f.selectedPageRange
                ? `${f.relativePath || f.fileName} (pp. ${f.selectedPageRange[0]}–${f.selectedPageRange[1]})`
                : f.relativePath || f.fileName,
            category: 'document' as const,
            text: f.extractedText
          })),
        ...youtubeTranscripts.map((yt) => ({
          label: `${yt.title} (${yt.author})`,
          category: 'youtube' as const,
          text: yt.fullTranscript
        })),
        ...(pastedText.trim()
          ? [
              {
                label: 'Pasted Study Notes & Discussions',
                category: 'notes' as const,
                text: pastedText.trim()
              }
            ]
          : [])
      ];

      const stratified = buildStratifiedBatchChunks(stratifiedInputs, totalBatches, 4800);

      setCompileLogs((prev) => [
        ...prev,
        `[Full-Syllabus Stratified Balancer] Balanced ${stratified.coveredSourcesCount} source(s) (${stratified.totalSubChunks} chapter/lecture segments) evenly across ${totalBatches} batch(es).`,
        `Target Question Count: ${safeQuestionCount} questions across ${totalBatches} batch(es).`,
        `Estimated Tokens: ~${costEstimate.totalTokens.toLocaleString()} (${costEstimate.inputTokens.toLocaleString()} in + ${costEstimate.outputTokens.toLocaleString()} out) • Est. Cost: $${costEstimate.totalCostUsd.toFixed(4)} USD`
      ]);

      setCompileProgress((prev) => ({
        ...prev,
        stage: 'generating',
        totalBatches,
        coveredSourcesCount: stratified.coveredSourcesCount,
        totalSegmentsCount: stratified.totalSubChunks,
        statusMessage: `Balanced ${stratified.coveredSourcesCount} source(s) into ${totalBatches} batch(es). Starting question synthesis...`
      }));

      const existingBankQuestions = appendToBank
        ? await db.questions.where('bankId').equals(appendToBank.id).toArray()
        : [];
      // After the highest serial in the bank, not the count: deletions left the count below
      // the top serial, so appended codes repeated existing ones.
      const baseSerialOffset = appendToBank
        ? appendSerialOffset(existingBankQuestions.map((q) => q.serialCode))
        : 0;

      const existingSyllabusFallback =
        appendToBank && existingBankQuestions.length > 0
          ? `Course: ${finalTitle} (${finalSubjectCode})\nCovered Topics: ${Array.from(
              new Set(existingBankQuestions.map((q) => q.topic))
            ).join(', ')}\nExisting Formulas: ${(appendToBank.formulaSheet || [])
              .map((f) => `${f.name}: ${f.latex}`)
              .join(
                '; '
              )}\nGenerate new, distinct problems that do NOT duplicate these existing stems:\n${existingBankQuestions
              .slice(-15)
              .map((q, idx) => `${idx + 1}. ${q.questionText.slice(0, 100)}`)
              .join('\n')}`
          : '';

      const effectiveChunks =
        stratified.batchChunks.length > 0
          ? stratified.batchChunks
          : [
              [activePastExamDigest, existingSyllabusFallback, finalTitle.trim()]
                .filter(Boolean)
                .join('\n\n')
            ];

      const activeToolsForRun: ToolId[] =
        toolOrchestrationMode === 'auto'
          ? autoRecommendTools({
              subjectCode,
              subjectTitle: finalTitle,
              hasYoutubeLinks: youtubeTranscripts.length > 0,
              enableWebSearch,
              questionTypes: selectedTypes
            })
          : enabledTools;

      setCompileLogs((prev) => [
        ...prev,
        `[Tool Orchestrator] Active Tools (${activeToolsForRun.length}): ${activeToolsForRun.join(', ')}`
      ]);

      // Past papers count as a source only when the research pass really ran.
      const usedWebResearch = enableWebSearch && !runResearchSkipped && activeWebSources.length > 0;
      const sourceLabelForRun =
        [
          parsedFiles.map((f) => f.relativePath || f.fileName).join(', '),
          youtubeTranscripts.length > 0 ? `${youtubeTranscripts.length} YouTube Lectures` : '',
          usedWebResearch ? `Online Past Papers (${activeWebSources.length} refs)` : ''
        ]
          .filter(Boolean)
          .join(' + ') || 'Direct Lecture & Quiz Paste';
      const describeBank = (via?: string) =>
        `Compiled from ${parsedFiles.length} file(s), ${youtubeTranscripts.length} YouTube lecture(s), ${combinedText.length.toLocaleString()} chars${
          usedWebResearch ? `, and ${activeWebSources.length} online past-exam source(s)` : ''
        }${via ? ` via ${via}` : ''}.`;
      const countInBank = async () => {
        const inBank = () => db.questions.where('bankId').equals(bankId);
        return {
          questionCount: await inBank().count(),
          parametricCount: await inBank()
            .filter((q) => q.type === 'parametric')
            .count()
        };
      };
      const bankDeletedMessage = appendToBank
        ? 'This bank was deleted in another tab while new questions were being compiled, so the compile stopped.'
        : 'This bank was deleted in another tab while it was being compiled, so the compile stopped.';

      // One accepted batch: written before the next paid request starts (the runner awaits it).
      // A fresh bank's record is created with its first accepted batch; the spend of earlier
      // empty batches, scanned-PDF OCR and the research pass is recorded with it.
      const persistBatch = async (outcome: BatchOutcome) => {
        unsavedCostUsd += outcome.costUsd;
        if (!bankRecordSaved && outcome.questions.length === 0) return;
        const firstSave = !bankRecordSaved;
        await db.transaction('rw', db.questionBanks, db.questions, async () => {
          // Re-read inside the transaction: spend recorded meanwhile (translations, tutor,
          // Forge) and edits made in another tab must survive.
          let fresh = await db.questionBanks.get(bankId);
          if (!fresh) {
            if (bankRecordSaved) throw new Error(bankDeletedMessage);
            const now = Date.now();
            fresh = {
              id: bankId,
              code: finalSubjectCode,
              title: finalTitle,
              subject: finalSubjectCode,
              description: describeBank(),
              outputLanguage,
              languages: outputLanguage === 'en' ? [] : selectedLanguages,
              sourceSummary: sourceLabelForRun,
              questionCount: 0,
              parametricCount: 0,
              webSearchEnabled: enableWebSearch,
              webSources: activeWebSources,
              enabledTools: activeToolsForRun,
              formulaSheet: [],
              estimatedCostUsd: costEstimate.totalCostUsd,
              actualCostUsd: 0,
              studentFamiliarity,
              studentHobby: studentHobby.trim() || undefined,
              createdAt: now,
              updatedAt: now
            };
            await db.questionBanks.put(fresh);
          }
          if (outcome.questions.length > 0) await db.questions.bulkPut(outcome.questions);
          await db.questionBanks.update(
            bankId,
            buildBatchSavePatch({
              fresh,
              ...(await countInBank()),
              addCostUsd: unsavedCostUsd,
              formulaSheet: outcome.formulaSheet,
              now: Date.now()
            })
          );
        });
        bankRecordSaved = true;
        recordedCostUsd += unsavedCostUsd;
        unsavedCostUsd = 0;
        ocrCostRecorded = true;
        savedQuestionCount += outcome.questions.length;
        if (firstSave && !appendToBank) {
          // The bank exists now: a reload must not bring this wizard back to build a second
          // bank with the same title. The marker lets a reload say where the batches went.
          draftStoppedRef.current = true;
          clearStudioDraft();
          writeCompileMarker({ ...marker, bankId });
        }
      };

      // The rest of the bank record, once the batches are in: source summary, languages,
      // estimate and anything spent that is not on the record yet (normally nothing).
      finalizeBank = async (run) => {
        if (!bankRecordSaved) return;
        const remainder = run.totalCostUsd - recordedCostUsd;
        const extraCostUsd = remainder > 1e-9 ? remainder : 0;
        await db.transaction('rw', db.questionBanks, db.questions, async () => {
          const fresh = await db.questionBanks.get(bankId);
          if (!fresh) throw new Error(bankDeletedMessage);
          const counts = await countInBank();
          if (appendToBank) {
            // Only the tutor-profile fields changed in this wizard are written, so an edit made
            // in another tab is not reverted to the values loaded with the page.
            const hobby = studentHobby.trim() || undefined;
            const profile: Partial<QuestionBankRecord> = {};
            if (studentFamiliarity !== appendToBank.studentFamiliarity) {
              profile.studentFamiliarity = studentFamiliarity;
            }
            if (hobby !== (appendToBank.studentHobby?.trim() || undefined)) {
              profile.studentHobby = hobby;
            }
            await db.questionBanks.update(
              bankId,
              buildExpandBankPatch({
                fresh,
                ...counts,
                runCostUsd: extraCostUsd,
                runEstimatedCostUsd: costEstimate.totalCostUsd,
                outputLanguage,
                selectedLanguages,
                sourceLabel: sourceLabelForRun,
                enableWebSearch,
                webSources: activeWebSources,
                enabledTools: activeToolsForRun,
                formulaSheet: run.formulaSheet,
                profile,
                now: Date.now()
              })
            );
          } else {
            await db.questionBanks.update(bankId, {
              ...counts,
              description: describeBank(run.usedSourceLabel),
              sourceSummary: sourceLabelForRun,
              webSources: activeWebSources,
              formulaSheet: mergeFormulaSheets(fresh.formulaSheet, run.formulaSheet),
              actualCostUsd: (fresh.actualCostUsd || 0) + extraCostUsd,
              updatedAt: Date.now()
            });
          }
        });
        recordedCostUsd += extraCostUsd;
      };

      // Pre-loop spend (OCR, research) is recorded with the first saved batch.
      unsavedCostUsd = totalCostUsd;

      // Paid batch loop moved verbatim into src/lib/compileRunner.ts (plan-014): the adapter
      // wires its callbacks to the same setters in the same order, so log/progress interleaving
      // and plan-006 cancel semantics are unchanged.
      const result = await runCompile(
        {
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
          subAgentModels: {
            translation: translationModel,
            vision: visionModel,
            research: researchModel
          },
          enableWebSearch,
          pastExamBlendRatio,
          pastExamDigest: activePastExamDigest,
          pastExamSources: activeWebSources,
          enabledTools: activeToolsForRun,
          isFreeModel: isFreeModelSelection,
          bankId,
          baseSerialOffset,
          existingQuestionStems: existingBankQuestions.map((q) => q.questionText),
          researchCostUsd: totalCostUsd
        },
        {
          signal: abortController.signal,
          onLog: (line) => setCompileLogs((prev) => [...prev, line]),
          onProgress: (patch) => setCompileProgress((prev) => ({ ...prev, ...patch })),
          onBatchResult: persistBatch
        }
      );

      const compiledQuestions = result.questions;

      if (result.cancelled && compiledQuestions.length === 0) {
        // The runner already logged the cancel and reset the progress state for this path.
        return;
      }

      const parametricTotal = compiledQuestions.filter((q) => q.type === 'parametric').length;
      const pastExamTotal = compiledQuestions.filter(
        (q) => q.sourceType === 'past_exam_web' || q.sourceType === 'hybrid'
      ).length;

      setCompileProgress((prev) => ({
        ...prev,
        stage: 'saving',
        statusMessage: `Saving ${compiledQuestions.length} questions, formulas & offline assets to local database...`
      }));

      await finalizeBank({
        formulaSheet: result.formulaSheet,
        usedSourceLabel: result.usedSourceLabel,
        totalCostUsd: result.totalCostUsd
      });

      await waitMinLoadingDuration(compileStartedAt);

      const cliPrefix = renderCliProgressBar(savedQuestionCount, safeQuestionCount, 14);
      const shortfall = describeCompileShortfall({
        savedCount: savedQuestionCount,
        targetCount: safeQuestionCount,
        cancelled: result.cancelled,
        failedBatches: result.failedBatches
      });
      const researchNote = runResearchSkipped
        ? `Web research was skipped (${runResearchSkipped}), so these questions come from your notes only.`
        : '';

      if (shortfall || researchNote) {
        // A short or cancelled run is not "Complete!": say what was saved, and wait for the
        // student to choose instead of jumping to the bank after 700 ms.
        setCompileLogs((prev) => [
          ...prev,
          `${cliPrefix} • ${result.cancelled ? 'CANCELLED' : shortfall ? 'PARTIAL' : 'SAVED'}: Saved ${savedQuestionCount} of ${safeQuestionCount} questions to local IndexedDB.${shortfall ? ` ${shortfall}` : ''}`
        ]);
        setCompileProgress((prev) => ({
          ...prev,
          stage: shortfall ? 'idle' : 'done',
          statusMessage: `Saved ${savedQuestionCount} of ${safeQuestionCount} questions.`
        }));
        setCompileOutcome({
          bankId,
          title: finalTitle,
          saved: savedQuestionCount,
          target: safeQuestionCount,
          detail: [shortfall, researchNote].filter(Boolean).join(' ')
        });
        return;
      }

      setCompileLogs((prev) => [
        ...prev,
        `${cliPrefix} • COMPLETE: Saved ${savedQuestionCount} questions (${parametricTotal} parametric, ${pastExamTotal} past-paper grounded) to local IndexedDB.`
      ]);

      setCompileProgress((prev) => ({
        ...prev,
        stage: 'done',
        statusMessage: `Complete! All ${savedQuestionCount} questions ready for offline practice.`
      }));

      // The bank exists now; a reload must not bring the finished wizard back.
      finishedNormally = true;
      stopDraft();
      // The bank page replaces the guard entry (and this step): Back no longer opens an empty
      // step 2.
      compileGuardRef.current = false;
      setTimeout(() => {
        onBankCreated(bankId);
      }, 700);
    } catch (err) {
      await waitMinLoadingDuration(compileStartedAt);
      const message =
        plainNetworkError(err instanceof Error ? err.message : '') || 'Batch generation failed.';
      // Batches before the failure are already in the bank: finish its record and say so.
      let keptQuestions = false;
      if (savedQuestionCount > 0 && finalizeBank) {
        try {
          await finalizeBank({
            formulaSheet: [],
            totalCostUsd: recordedCostUsd + unsavedCostUsd
          });
          keptQuestions = true;
        } catch {
          keptQuestions = false;
        }
      }
      if (keptQuestions) {
        setCompileLogs((prev) => [
          ...prev,
          `! The compile stopped: ${message} Kept the ${savedQuestionCount} question(s) saved before it.`
        ]);
        setCompileOutcome({
          bankId,
          title: appendToBank ? appendToBank.title : bankTitle.trim(),
          saved: savedQuestionCount,
          target: safeQuestionCount,
          detail: `The compile stopped: ${message.replace(/[.\s]+$/, '')}.`
        });
      } else {
        setErrorMsg(message);
        pendingErrorFocusRef.current = true;
        setRateLimitRecovery(
          err instanceof CompileRateLimitError ? { message, modelId: err.fallbackModelId } : null
        );
      }
      setCompileProgress((prev) => ({ ...prev, stage: 'idle' }));
    } finally {
      lease.release();
      clearCompileMarker();
      // The OCR spend is now on a bank record; a second compile from this page must not record
      // it again. OCR that finished during the compile is kept.
      if (ocrCostRecorded && ocrCostByFile.size > 0) {
        setParsedFiles((prev) =>
          prev.map((f) =>
            ocrCostByFile.has(f.id)
              ? {
                  ...f,
                  ocrCostUsd: Math.max(0, (f.ocrCostUsd || 0) - (ocrCostByFile.get(f.id) || 0))
                }
              : f
          )
        );
      }
      if (!finishedNormally) popCompileGuard();
      setIsCompiling(false);
      setCancelRequested(false);
    }
  };

  // "Switch to <model> and retry": the retry starts after the re-render, so it reads the new
  // model (a direct call would still see the old one in this render's closure).
  const [retryAfterSwitch, setRetryAfterSwitch] = useState(false);
  const handleCompileRef = useRef(handleCompileBank);
  useEffect(() => {
    handleCompileRef.current = handleCompileBank;
  });
  useEffect(() => {
    if (!retryAfterSwitch) return;
    setRetryAfterSwitch(false);
    void handleCompileRef.current();
  }, [retryAfterSwitch]);

  // A reload or tab close mid-compile stops it (batches already finished are saved), so ask
  // first. The back gesture is handled by the history guard above.
  useEffect(() => {
    if (!isCompiling) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isCompiling]);

  // Keep the screen on while compiling: a phone that locks mid-compile can freeze or drop the
  // tab. Browsers release the lock when the page is hidden, so it is taken again on return.
  useEffect(() => {
    if (!isCompiling || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let stopped = false;
    const acquire = async () => {
      if (stopped || document.visibilityState !== 'visible') return;
      if (sentinel && !sentinel.released) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (stopped) {
          void next.release().catch(() => {});
          return;
        }
        sentinel = next;
      } catch {
        // Denied (battery saver, no user gesture): the compile runs without it.
      }
    };
    const onVisibilityChange = () => {
      void acquire();
    };
    void acquire();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => {});
    };
  }, [isCompiling]);

  // A step-1 problem is shown beside Next, then brought into view and focused.
  const showStep1Error = (message: string) => {
    setStep1Error(message);
    window.requestAnimationFrame(() => revealAndFocus(step1ErrorRef.current));
  };

  const handleProceedToStep2 = () => {
    setStep1Validated(true);
    if (!appendToBank) {
      if (!subjectCode.trim()) {
        showStep1Error('Course code is required (e.g. CS-301, MATH-201, BIO-101).');
        return;
      }
      if (!bankTitle.trim()) {
        showStep1Error('Title is required (e.g. Organic Chemistry Final Exam Bank).');
        return;
      }
    }

    const hasMaterials =
      Boolean(pastedText.trim()) ||
      parsedFiles.length > 0 ||
      youtubeTranscripts.length > 0 ||
      Boolean(appendToBank) ||
      (enableWebSearch && Boolean(bankTitle.trim()));

    if (!hasMaterials) {
      // The online-search switch lives on step 2, which needs materials first — so the old
      // advice ("or enable online search") pointed at a control the student could not reach.
      showStep1Error(
        'Add at least one source: upload files or a folder, paste notes, or add a YouTube or webpage link.'
      );
      return;
    }

    setStep1Error(null);
    setErrorMsg(null);
    setStep(2);
  };

  // The in-memory copy for "Add the rest": the same snapshot the carry effect writes.
  function buildCarrySnapshot(route: string): StudioCarry {
    return {
      route,
      outcome: compileOutcome,
      lostSourcesOnReload,
      bankTitle,
      subjectCode,
      pastedText,
      parsedFiles,
      youtubeTranscripts,
      selectedTypes,
      targetQuestionCount,
      difficulty,
      outputLanguage,
      selectedLanguages,
      selectedModel,
      agentRoutingMode,
      translationModel,
      researchModel,
      visionModel,
      enableWebSearch,
      pastExamBlendRatio,
      discoveredWebSources,
      cachedPastExamDigest,
      toolOrchestrationMode,
      enabledTools,
      studentFamiliarity,
      studentHobby
    };
  }

  /** "Open bank" after a short, cancelled or interrupted compile. */
  const openOutcomeBank = () => {
    if (!compileOutcome?.bankId) return;
    const id = compileOutcome.bankId;
    stopDraft();
    onBankCreated(id);
  };

  /** "Add the rest": the expand studio for that bank, with these materials and the rest to do. */
  const addTheRest = () => {
    const outcome = compileOutcome;
    if (!outcome?.bankId) return;
    const remaining = Math.max(1, Math.min(1000, outcome.target - outcome.saved));
    if (appendToBank && appendToBank.id === outcome.bankId) {
      // Already in this bank's expand studio: keep the materials and ask for the rest. After a
      // reload the files are gone, so that case stays on step 1 to add them again.
      setCompileOutcome(null);
      setTargetQuestionCount(remaining);
      if (!outcome.interrupted && step !== 2) setStep(2);
      return;
    }
    const expandRoute = `/banks/${outcome.bankId}/expand`;
    // After a reload the materials are gone, so only a run from this page carries them.
    const carry = outcome.interrupted
      ? null
      : {
          ...buildCarrySnapshot(expandRoute),
          outcome: null,
          lostSourcesOnReload: false,
          targetQuestionCount: remaining
        };
    stopDraft();
    if (carry) studioCarry = carry;
    navigate(carry ? `${expandRoute}/configure` : expandRoute, { replace: true });
  };

  /** Clears this new-bank session so a different bank can be started from scratch. */
  const startOver = () => {
    setCompileOutcome(null);
    setBankTitle('');
    setSubjectCode('');
    setPastedText('');
    setParsedFiles([]);
    setYoutubeTranscripts([]);
    setCompileLogs([]);
    setErrorMsg(null);
    setRateLimitRecovery(null);
    setResearchSkippedReason(null);
    setDiscoveredWebSources([]);
    setCachedPastExamDigest('');
    setFileNotice(null);
    setLinkError(null);
    setStep1Error(null);
    setStep1Validated(false);
    setRemovedFile(null);
    clearStudioDraft();
    draftStoppedRef.current = false;
    carryStoppedRef.current = false;
    if (step !== 1) setStep(1);
  };

  /** Step-1 "Cancel": confirm first when there is work to lose (files, links, paid OCR text). */
  const requestLeaveStudio = () => {
    if (hasUnsavedSources || pastedText.trim()) {
      setConfirmDialog('leave-studio');
      return;
    }
    stopDraft();
    onCancel();
  };

  const savedSoFarLabel =
    compileProgress.generatedCount > 0 ? `${compileProgress.generatedCount} so far` : '';
  const confirmDialogConfig = (() => {
    switch (confirmDialog) {
      case 'stop-compile':
      case 'leave-compile':
        return {
          title: 'Stop compiling?',
          description: `Questions from finished batches are already saved${
            savedSoFarLabel ? ` (${savedSoFarLabel})` : ''
          }. The batch that is running now is not kept.`,
          confirmLabel: 'Stop compile',
          cancelLabel: 'Keep compiling',
          variant: 'danger' as const,
          onConfirm: () => {
            setConfirmDialog(null);
            cancelCompile();
            // Asked from the app header (back button, logo, Settings): go where it pointed.
            const leave = pendingHeaderLeaveRef.current;
            pendingHeaderLeaveRef.current = null;
            leave?.();
          },
          onCancel: () => {
            pendingHeaderLeaveRef.current = null;
            if (confirmDialog === 'leave-compile' && isCompilingRef.current) pushCompileGuard();
            setConfirmDialog(null);
          }
        };
      case 'leave-studio':
        return {
          title: 'Discard your study materials?',
          description: `The files, links and notes you added here will be removed${
            parsedFiles.some((f) => (f.ocrCostUsd || 0) > 0) ? ', including paid OCR text' : ''
          }.`,
          confirmLabel: 'Discard',
          cancelLabel: 'Keep editing',
          variant: 'danger' as const,
          onConfirm: () => {
            setConfirmDialog(null);
            stopDraft();
            onCancel();
          },
          onCancel: () => setConfirmDialog(null)
        };
      case 'clear-files':
        return {
          title: `Remove all ${parsedFiles.length} file${parsedFiles.length === 1 ? '' : 's'}?`,
          description: parsedFiles.some((f) => (f.ocrCostUsd || 0) > 0)
            ? 'This also removes the OCR text you paid for. You would need to run OCR again.'
            : 'You can add them again from your device.',
          confirmLabel: 'Remove all',
          cancelLabel: 'Keep files',
          variant: 'danger' as const,
          onConfirm: () => {
            setConfirmDialog(null);
            setParsedFiles([]);
            setRemovedFile(null);
            setFileNotice(null);
          },
          onCancel: () => setConfirmDialog(null)
        };
      default:
        return null;
    }
  })();

  // One magenta action on step 1: the lead upload button until there is something to compile
  // from, then Next.
  const step1HasSource = hasUnsavedSources || Boolean(pastedText.trim());
  const nextIsPrimary = step1HasSource && !(compileOutcome && compileOutcome.saved > 0);
  // The drop zone's lead button: "Upload files" on touch screens (or where no folder picker
  // exists), "Upload folder" with a mouse.
  const filesLead = isCoarsePointer || !folderUploadSupported;
  const uploadFilesButton = (
    <Button
      variant={filesLead && !step1HasSource ? 'primary' : 'secondary'}
      size="lg"
      onClick={() => fileUploadInputRef.current?.click()}
      disabled={isParsing}
      leftIcon={<FileUp className="w-4 h-4 shrink-0" aria-hidden />}
      className="min-h-11 select-none"
    >
      Upload files
    </Button>
  );
  const uploadFolderButton = folderUploadSupported ? (
    <Button
      variant={!filesLead && !step1HasSource ? 'primary' : 'secondary'}
      size="lg"
      onClick={() => folderInputRef.current?.click()}
      disabled={isParsing}
      leftIcon={<FolderUp className="w-4 h-4 shrink-0" aria-hidden />}
      className="min-h-11 select-none"
    >
      <span>
        Upload folder<span className="hidden sm:inline"> (with subfolders)</span>
      </span>
    </Button>
  ) : null;

  /** The inline OpenRouter key form, used wherever a step needs the key (no trip to Settings). */
  const renderInlineKeyForm = (idSuffix: string) => (
    <div>
      <label
        htmlFor={`inline-openrouter-key-${idSuffix}`}
        className="block mb-2 text-sm font-bold text-ink"
      >
        Your OpenRouter API key
      </label>
      <div className="flex flex-col sm:flex-row gap-1.5">
        <input
          id={`inline-openrouter-key-${idSuffix}`}
          type="password"
          value={inlineKeyInput}
          onChange={(e) => {
            setInlineKeyInput(e.target.value);
            setInlineKeyState('idle');
          }}
          placeholder="sk-or-v1-…"
          autoComplete="off"
          className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-amber font-mono-code text-base sm:text-xs text-ink placeholder:text-muted"
        />
        <Button
          variant="warning"
          size="sm"
          onClick={handleSaveInlineKey}
          disabled={!inlineKeyInput.trim()}
          loading={inlineKeyState === 'saving'}
          loadingText="Saving…"
          className="min-h-11 sm:min-h-0 shrink-0"
        >
          {inlineKeyState === 'saved' ? 'Saved ✓' : 'Save key'}
        </Button>
      </div>
      {inlineKeyState === 'error' && (
        <p role="alert" className="mt-1.5 text-xs text-crimson font-semibold">
          Could not encrypt and store the key — try again, or add it in Settings.
        </p>
      )}
    </div>
  );

  const selectedLanguageSummary =
    selectedLanguages
      .map((code) => {
        const info = SUPPORTED_LANGUAGES.find((l) => l.code === code);
        return info ? `${info.native} (${info.name})` : code;
      })
      .join(', ') || 'None';
  const tutorProfileSummary =
    [
      studentFamiliarity
        ? studentFamiliarity.charAt(0).toUpperCase() + studentFamiliarity.slice(1)
        : '',
      studentHobby.trim()
    ]
      .filter(Boolean)
      .join(' · ') || 'Default tutor';

  const stepTitle = isCompiling
    ? 'Compiling your question bank'
    : step === 1
      ? appendToBank
        ? `Expand bank — ${appendToBank.title}`
        : 'Add your study materials'
      : 'Choose question types & compile';

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <Button
        variant="secondary"
        size="sm"
        onClick={
          isCompiling
            ? () => setConfirmDialog('stop-compile')
            : step === 1
              ? requestLeaveStudio
              : () => {
                  // A stale compile error would otherwise reappear on step 1.
                  setErrorMsg(null);
                  setStep(1);
                }
        }
        disabled={isCompiling && cancelRequested}
        leftIcon={
          isCompiling ? (
            cancelRequested ? (
              <Spinner className="w-3.5 h-3.5" />
            ) : (
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            )
          ) : undefined
        }
        className={`min-h-11 sm:min-h-0 disabled:cursor-wait ${
          isCompiling ? 'border-magenta text-magenta' : ''
        }`}
      >
        {isCompiling
          ? cancelRequested
            ? 'Cancelling after this batch…'
            : 'Cancel compile'
          : `← ${step === 1 ? 'Cancel' : 'Back to materials'}`}
      </Button>
      <div className="border-2 border-ink shadow-lift bg-white">
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-start sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <span
              className="w-6 h-6 bg-magenta text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            {/* The page heading, focused on each step change. Wraps instead of truncating: a
                cut-off step title ("Choose question type…") reads as broken. */}
            <h1
              ref={stepHeadingRef}
              tabIndex={-1}
              {...scriptAttrs(stepTitle)}
              className="font-serif-exam text-base sm:text-lg font-bold text-pretty min-w-0 break-words focus:outline-none"
            >
              {stepTitle}
            </h1>
          </div>
          <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-magenta text-white shrink-0 mt-0.5 sm:mt-0">
            STEP {isCompiling ? 2 : step} OF 2
          </span>
        </div>

        {/* What a short, cancelled or interrupted compile saved, and where to go next. Above
            both steps, so it is seen whichever step the student is on. */}
        {compileOutcome && !isCompiling && (
          <section
            ref={outcomeRef}
            tabIndex={-1}
            aria-labelledby="compile-outcome-title"
            className={`m-4 sm:m-8 mb-0 sm:mb-0 p-4 border space-y-3 focus:outline-none ${
              compileOutcome.interrupted ? 'bg-amber-tint border-amber' : 'bg-panel border-ink'
            }`}
          >
            <div className="flex items-start gap-2">
              {compileOutcome.interrupted && (
                <AlertCircle className="w-4 h-4 shrink-0 mt-1 text-amber" aria-hidden />
              )}
              <div className="min-w-0 space-y-1">
                <h2
                  id="compile-outcome-title"
                  className="font-bold text-sm sm:text-base text-ink break-words"
                >
                  {compileOutcome.saved > 0 && compileOutcome.bankId ? (
                    <>
                      Saved {compileOutcome.saved} of {compileOutcome.target} questions to «
                      <span {...scriptAttrs(compileOutcome.title)}>{compileOutcome.title}</span>».
                    </>
                  ) : (
                    'No questions were saved.'
                  )}
                </h2>
                <p className="text-sm text-pencil leading-relaxed break-words">
                  {compileOutcome.detail}
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
              {compileOutcome.saved > 0 && compileOutcome.bankId ? (
                <>
                  <Button
                    variant="primary"
                    size="lg"
                    onClick={openOutcomeBank}
                    className="w-full sm:w-auto min-h-11"
                  >
                    Open bank
                  </Button>
                  {compileOutcome.saved < compileOutcome.target && (
                    <Button
                      variant="secondary"
                      size="lg"
                      onClick={addTheRest}
                      className="w-full sm:w-auto min-h-11"
                    >
                      Add the rest
                    </Button>
                  )}
                  {!appendToBank && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={startOver}
                      className="w-full sm:w-auto min-h-11 sm:min-h-0"
                    >
                      Start a new bank
                    </Button>
                  )}
                </>
              ) : (
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => setCompileOutcome(null)}
                  className="w-full sm:w-auto min-h-11 sm:min-h-0"
                >
                  OK
                </Button>
              )}
            </div>
          </section>
        )}

        {/* Left Column: Source Material Ingestion (7 cols) */}
        <div
          className={`${step === 1 && !isCompiling ? 'flex' : 'hidden'} flex-col justify-between`}
        >
          <div className="p-4 sm:p-8 space-y-6 sm:space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-5 sm:pb-6 border-b border-hairline">
              <div>
                <p className="text-sm text-pencil">
                  {appendToBank
                    ? `Upload more unit files, textbook chapters, or YouTube playlists to add to your existing ${appendToBank.questionCount} questions.`
                    : 'Upload textbooks, unit docs, HTML pages, or YouTube playlists.'}
                </p>
                <p className="text-xs text-muted mt-1">
                  Every source below is optional — use any one of them, or several together.
                </p>
              </div>
              {/* Only on an empty form: one tap used to overwrite the title, code and notes. */}
              {!appendToBank && !bankTitle.trim() && !subjectCode.trim() && !pastedText.trim() && (
                <button
                  type="button"
                  onClick={loadSampleMaterial}
                  className="min-h-6 py-0.5 text-sm text-magenta underline underline-offset-2 cursor-pointer"
                >
                  Use sample notes
                </button>
              )}
            </div>

            {lostSourcesOnReload && (
              <div
                role="status"
                className="p-3.5 bg-amber-tint border border-amber text-sm text-amber-deep flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber" aria-hidden />
                <p className="min-w-0 flex-1">
                  Files aren&apos;t kept after a reload. Add them again.
                  {pastedText.trim() ? ' Your notes and settings are still here.' : ''}
                </p>
                <button
                  type="button"
                  onClick={() => setLostSourcesOnReload(false)}
                  aria-label="Dismiss"
                  className="inline-flex items-center justify-center min-h-6 min-w-6 shrink-0 text-amber-deep hover:text-ink cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden />
                </button>
              </div>
            )}

            {appendToBank && (
              <div className="p-3.5 bg-panel border border-hairline text-xs text-ink">
                Adding to <strong {...scriptAttrs(appendToBank.code)}>{appendToBank.code}</strong> (
                {appendToBank.questionCount} questions).
              </div>
            )}

            {/* Bank Metadata Row - Only shown when creating a new bank, hidden in Append / Expand mode */}
            {!appendToBank && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div className="sm:col-span-1">
                  <label
                    htmlFor="course-code-input"
                    className="block text-sm font-bold text-ink mb-2"
                  >
                    Course code <span className="text-crimson">*</span>
                  </label>
                  {/* text-base on phones: iOS zooms the page into any input under 16px. */}
                  <input
                    id="course-code-input"
                    type="text"
                    required
                    value={subjectCode}
                    onChange={(e) => {
                      setSubjectCode(e.target.value);
                      if (step1Validated && e.target.value.trim()) {
                        setStep1Error(null);
                      }
                    }}
                    placeholder="e.g. CS-301"
                    aria-invalid={step1Validated && !subjectCode.trim() ? true : undefined}
                    aria-describedby={
                      step1Validated && !subjectCode.trim() ? 'course-code-error' : undefined
                    }
                    {...scriptAttrs(subjectCode)}
                    className={`w-full px-3.5 py-2.5 bg-white border font-mono-code text-base sm:text-sm font-bold text-ink transition-colors ${
                      step1Validated && !subjectCode.trim()
                        ? 'border-crimson bg-crimson-tint'
                        : 'border-ink'
                    }`}
                  />
                  {step1Validated && !subjectCode.trim() && (
                    <p id="course-code-error" className="text-xs font-semibold text-crimson mt-1">
                      Course code is required
                    </p>
                  )}
                </div>
                <div className="sm:col-span-3">
                  <label
                    htmlFor="bank-title-input"
                    className="block text-sm font-bold text-ink mb-2"
                  >
                    Title <span className="text-crimson">*</span>
                  </label>
                  <input
                    id="bank-title-input"
                    type="text"
                    required
                    value={bankTitle}
                    onChange={(e) => {
                      setBankTitle(e.target.value);
                      if (step1Validated && e.target.value.trim()) {
                        setStep1Error(null);
                      }
                    }}
                    placeholder="e.g. Organic Chemistry & Reaction Kinetics Final Exam Bank"
                    aria-invalid={step1Validated && !bankTitle.trim() ? true : undefined}
                    aria-describedby={
                      step1Validated && !bankTitle.trim() ? 'bank-title-error' : undefined
                    }
                    {...scriptAttrs(bankTitle)}
                    className={`w-full px-3.5 py-2.5 bg-white border text-base sm:text-sm font-semibold text-ink transition-colors ${
                      step1Validated && !bankTitle.trim()
                        ? 'border-crimson bg-crimson-tint'
                        : 'border-ink'
                    }`}
                  />
                  {step1Validated && !bankTitle.trim() && (
                    <p id="bank-title-error" className="text-xs font-semibold text-crimson mt-1">
                      Title is required
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Multi-Format File & Folder Dropzone */}
            <div>
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`p-6 sm:p-8 border-2 border-dashed transition-colors text-center ${
                  isDragging
                    ? 'border-magenta bg-magenta-tint'
                    : 'border-ink bg-booklet hover:bg-magenta-tint/40'
                }`}
              >
                <div className="flex justify-center items-center gap-2 mb-2">
                  <FolderUp className="w-8 h-8 text-magenta" />
                  <FileUp className="w-6 h-6 text-ink" />
                </div>
                <span className="font-bold text-sm sm:text-base text-ink block">
                  {isDragging
                    ? 'Drop folder or files here to upload'
                    : isCoarsePointer
                      ? 'Add study files'
                      : 'Drag & drop study folder or files here'}
                </span>
                <p className="text-sm text-muted leading-relaxed mt-1.5 max-w-md mx-auto">
                  {folderUploadSupported
                    ? 'Add a whole course folder, or single files. '
                    : 'Pick one or more files. '}
                  PDF, Word, HTML, Markdown, text and images are read automatically.
                </p>

                {/* Parsing status: information, so neutral ink (amber is for action needed). */}
                {isParsing && (
                  <div
                    role="status"
                    className="mt-3 inline-flex items-start gap-2 px-3 py-1.5 bg-white border border-hairline text-xs font-mono-code text-ink text-left max-w-full"
                  >
                    <Spinner className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span
                      className="min-w-0 [overflow-wrap:anywhere]"
                      {...scriptAttrs(parsingProgress?.currentFileName)}
                    >
                      {parsingProgress
                        ? `Scanning (${parsingProgress.current}/${parsingProgress.total}): ${parsingProgress.currentFileName}`
                        : 'Reading files…'}
                    </span>
                  </div>
                )}

                {/* Real buttons: the old <label>s pointed at display:none inputs, which left the
                    main way to add materials unreachable by keyboard (WCAG 2.1.1). On touch
                    screens "Upload files" leads, and "Upload folder" only appears where the
                    browser can open a folder picker. */}
                <div className="mt-4 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-center gap-3">
                  {isCoarsePointer || !folderUploadSupported ? (
                    <>
                      {uploadFilesButton}
                      {uploadFolderButton}
                    </>
                  ) : (
                    <>
                      {uploadFolderButton}
                      {uploadFilesButton}
                    </>
                  )}
                </div>

                <input
                  ref={fileUploadInputRef}
                  id="material-file-upload"
                  type="file"
                  multiple
                  tabIndex={-1}
                  aria-hidden="true"
                  accept=".pdf,.docx,.html,.htm,.xhtml,.md,.markdown,.txt,.tex,.rtf,.json,.csv,.png,.jpg,.jpeg,.webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <input
                  ref={folderInputRef}
                  id="material-folder-upload"
                  type="file"
                  multiple
                  tabIndex={-1}
                  aria-hidden="true"
                  {...({ webkitdirectory: '', directory: '' } as any)}
                  onChange={handleFolderChange}
                  className="hidden"
                />
              </div>

              {/* Upload and OCR results, right under the drop zone they are about. Crimson only
                  for a real error; "Added 3 files, skipped 1" is information. */}
              {fileNotice &&
                (fileNotice.tone === 'error' ? (
                  <div
                    role="alert"
                    className="mt-4 p-3 bg-crimson-tint border border-crimson text-xs text-crimson flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                    <p className="min-w-0 [overflow-wrap:anywhere]">{fileNotice.text}</p>
                  </div>
                ) : (
                  <div
                    role="status"
                    className="mt-4 p-3 bg-panel border border-hairline text-xs text-ink flex items-start gap-2"
                  >
                    <FileText className="w-4 h-4 shrink-0 mt-0.5 text-pencil" aria-hidden />
                    <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{fileNotice.text}</p>
                    <button
                      type="button"
                      onClick={() => setFileNotice(null)}
                      aria-label="Dismiss"
                      className="inline-flex items-center justify-center min-h-6 min-w-6 shrink-0 text-pencil hover:text-ink cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden />
                    </button>
                  </div>
                ))}

              {/* Images go with the batches: up to 3 per request, spread across batches in
                  upload order. Shown with the upload size, which students pay for on mobile
                  data; amber only when some images cannot fit at this question count. */}
              {totalImages > 0 &&
                (imageUsage.usedImages < totalImages ? (
                  <div className="mt-4 p-3 bg-amber-tint border border-amber text-xs text-amber-deep flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber" aria-hidden />
                    <span>
                      Up to {IMAGES_PER_COMPILE_BATCH} images go with each batch, so{' '}
                      {imageUsage.usedImages} of your {totalImages} images will be used (
                      {costEstimate.batchCount} batch{costEstimate.batchCount === 1 ? '' : 'es'} for{' '}
                      {safeQuestionCount} questions), about{' '}
                      {formatUploadSize(imageUpload.uploadBytes)} of upload. Put the most important
                      screenshots first, ask for more questions, or paste their text into the notes
                      box.
                    </span>
                  </div>
                ) : (
                  <p className="mt-4 p-3 bg-panel border border-hairline text-xs text-ink">
                    {totalImages} image{totalImages === 1 ? '' : 's'} (
                    {formatUploadSize(imageUpload.storedBytes)}). Up to {IMAGES_PER_COMPILE_BATCH}{' '}
                    go with each batch, so this compile uploads about{' '}
                    {formatUploadSize(imageUpload.uploadBytes)} of images.
                  </p>
                ))}

              {parsedFiles.length > 0 && (
                <div className="mt-4 space-y-2">
                  {/* Summary bar across folders */}
                  <div className="px-3.5 py-2 bg-ink text-booklet flex flex-wrap items-center justify-between gap-2 text-xs font-mono-code">
                    <div className="flex flex-wrap items-center gap-2">
                      <FolderTree className="w-4 h-4 text-magenta-bright shrink-0" />
                      <span className="font-bold">
                        {parsedFiles.length} FILE{parsedFiles.length > 1 ? 'S' : ''} INGESTED
                      </span>
                      {(() => {
                        const folderSet = new Set(
                          parsedFiles.map((f) => f.folderPath).filter(Boolean)
                        );
                        if (folderSet.size > 0) {
                          return (
                            <span className="px-1.5 py-0.5 bg-pencil text-panel">
                              ACROSS {folderSet.size} FOLDER{folderSet.size > 1 ? 'S' : ''} / UNITS
                            </span>
                          );
                        }
                        return null;
                      })()}
                      <span className="text-border">
                        ({parsedFiles.reduce((sum, f) => sum + f.charCount, 0).toLocaleString()}{' '}
                        chars total)
                      </span>
                    </div>

                    {/* Confirmed: one tap used to discard every file, including paid OCR text. */}
                    <button
                      type="button"
                      onClick={() => setConfirmDialog('clear-files')}
                      className="min-h-6 py-1 text-crimson-bright hover:text-white underline underline-offset-2 cursor-pointer font-bold"
                    >
                      Clear all files
                    </button>
                  </div>

                  <div className="border border-hairline bg-booklet">
                    <ScrollArea className="max-h-[380px]">
                      <div className="divide-y divide-hairline">
                        {parsedFiles.map((f) => (
                          <div key={f.id} className="px-3.5 py-2.5 space-y-2 text-xs">
                            {f.folderPath && (
                              <div className="flex items-start gap-1.5 font-mono-code text-xs text-muted">
                                <Folder className="w-3.5 h-3.5 text-pencil shrink-0 mt-0.5" />
                                <span
                                  className="min-w-0 [overflow-wrap:anywhere]"
                                  {...scriptAttrs(f.folderPath)}
                                >
                                  {f.folderPath}/
                                </span>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                {f.fileType === 'image' ? (
                                  <ImageIcon className="w-4 h-4 text-magenta shrink-0" />
                                ) : (
                                  <FileText className="w-4 h-4 text-ink shrink-0" />
                                )}
                                {/* Wraps: Myanmar and long file names were cut at 200 px. */}
                                <span
                                  className="font-semibold text-ink min-w-0 [overflow-wrap:anywhere]"
                                  {...scriptAttrs(f.fileName)}
                                >
                                  {f.fileName}
                                </span>
                                <span className="font-mono-code text-muted uppercase">
                                  [{f.fileType}
                                  {f.pageCount ? ` • ${f.pageCount} pp` : ''}]
                                </span>
                                {f.charCount > 0 && (
                                  <span className="font-mono-code text-pencil">
                                    {f.charCount.toLocaleString()} chars
                                  </span>
                                )}
                                {f.youtubeVideoIds && f.youtubeVideoIds.length > 0 && (
                                  <span className="font-mono-code text-caption px-1.5 py-0.5 bg-magenta-tint border border-magenta text-magenta font-bold">
                                    {f.youtubeVideoIds.length} YT VIDEO
                                    {f.youtubeVideoIds.length > 1 ? 'S' : ''} FOUND
                                  </span>
                                )}
                                {f.isScannedPdf && (
                                  <span className="font-mono-code text-caption px-1.5 py-0.5 bg-amber-tint border border-amber text-amber-deep font-bold inline-flex items-center gap-1">
                                    <AlertCircle className="w-3 h-3" aria-hidden />
                                    {f.scannedReason === 'sparse_text'
                                      ? 'SCANNED PDF — MOSTLY IMAGES'
                                      : 'SCANNED PDF — NO TEXT LAYER'}
                                  </span>
                                )}
                              </div>
                              {/* Undo is offered below the list for a few seconds. */}
                              <button
                                type="button"
                                onClick={() => removeParsedFile(f.id)}
                                aria-label={`Remove ${f.fileName}`}
                                className="min-h-6 py-1 text-crimson hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden />
                                Remove
                              </button>
                            </div>

                            {/* Textbook Page-Range Slicer for Multi-Page PDFs (not for OCR text,
                                which has no per-page text layer to slice) */}
                            {f.fileType === 'pdf' &&
                              f.pageCount &&
                              f.pageCount > 1 &&
                              !f.isScannedPdf &&
                              Boolean(f.pagesText?.length) && (
                                <div className="pt-1.5 border-t border-panel flex flex-wrap items-center justify-between gap-2 font-mono-code text-xs">
                                  <span className="text-pencil">
                                    Textbook Page Range Filter (1–{f.pageCount}):
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    <span>Page</span>
                                    <PageNumberInput
                                      min={1}
                                      max={f.pageCount}
                                      value={f.selectedPageRange?.[0] ?? 1}
                                      onCommit={(start) => {
                                        const end = f.selectedPageRange?.[1] ?? f.pageCount!;
                                        handleUpdatePdfPageRange(f.id, start, Math.max(start, end));
                                      }}
                                      ariaLabel="Page range start"
                                      className="w-16 min-h-6 px-2 py-0.5 bg-white border border-ink font-bold text-base sm:text-xs text-ink"
                                    />
                                    <span>to</span>
                                    <PageNumberInput
                                      min={1}
                                      max={f.pageCount}
                                      value={f.selectedPageRange?.[1] ?? f.pageCount}
                                      onCommit={(end) => {
                                        const start = f.selectedPageRange?.[0] ?? 1;
                                        handleUpdatePdfPageRange(f.id, Math.min(start, end), end);
                                      }}
                                      ariaLabel="Page range end"
                                      className="w-16 min-h-6 px-2 py-0.5 bg-white border border-ink font-bold text-base sm:text-xs text-ink"
                                    />
                                    <span className="text-muted">of {f.pageCount}</span>
                                  </div>
                                </div>
                              )}

                            {/* Scanned PDF OCR notice */}
                            {f.isScannedPdf && (
                              <div className="pt-1.5 border-t border-panel space-y-1.5">
                                {/* Honest copy: scanned pages are never sent to the compiler on
                                    their own (only uploaded images are), so OCR is the only way
                                    this file's content reaches the question bank. */}
                                <p className="font-mono-code text-xs text-amber-deep leading-relaxed">
                                  {f.scannedReason === 'sparse_text'
                                    ? `This PDF is mostly scanned images: only ${f.charCount.toLocaleString()} characters of text were found across ${f.pageCount ?? 'its'} pages (likely page headers), so the compiler would miss almost all of it. `
                                    : 'This PDF has no text layer (scanned image), so the compiler cannot read it yet. '}
                                  Run Vision OCR with your OpenRouter key to turn its pages into
                                  text first.
                                </p>
                                {/* What a run will send, before it is paid for. */}
                                <p className="font-mono-code text-xs text-pencil leading-relaxed">
                                  {describeOcrRequest(f, subAgentShortName(visionModel))}
                                </p>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={
                                    !hasUserKey ||
                                    !isOnline ||
                                    runningOcrIds.has(f.id) ||
                                    !f.pageImageDataUrls?.length
                                  }
                                  onClick={() => void handleRunOcrOnScannedPdf(f.id)}
                                  leftIcon={
                                    runningOcrIds.has(f.id) ? (
                                      <Spinner className="w-3.5 h-3.5" />
                                    ) : (
                                      <ScanText className="w-3.5 h-3.5" aria-hidden />
                                    )
                                  }
                                  className="min-h-11 sm:min-h-8 text-left"
                                >
                                  {runningOcrIds.has(f.id)
                                    ? (ocrProgress[f.id] ?? 'Starting OCR…')
                                    : `Run Vision OCR on ${f.pageImageDataUrls?.length ?? 0} page${
                                        f.pageImageDataUrls?.length === 1 ? '' : 's'
                                      }${!hasUserKey ? ' (OpenRouter key required)' : ''}`}
                                </Button>
                                {!isOnline && (
                                  <p className="text-xs text-pencil">
                                    You&apos;re offline. OCR needs a connection.
                                  </p>
                                )}
                                {/* The key field is right here: going to Settings for it used
                                    to drop every uploaded file. */}
                                {(!hasUserKey || ocrKeyRejected) && (
                                  <div className="p-2.5 bg-amber-tint border border-amber space-y-1.5">
                                    <p className="text-xs text-amber-deep leading-relaxed">
                                      {ocrKeyRejected && hasUserKey
                                        ? 'OpenRouter did not accept your key. Paste a new one to run OCR.'
                                        : 'Vision OCR runs on your own OpenRouter key. Paste it here to run OCR; your files stay on this page.'}
                                    </p>
                                    {renderInlineKeyForm(`ocr-${f.id}`)}
                                  </div>
                                )}
                                {/* Present before the run starts, so each progress step is read out. */}
                                <span className="sr-only" role="status" aria-live="polite">
                                  {runningOcrIds.has(f.id) ? (ocrProgress[f.id] ?? '') : ''}
                                </span>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                      <ScrollBar orientation="vertical" />
                    </ScrollArea>
                  </div>
                </div>
              )}

              {removedFile && (
                <div
                  role="status"
                  className="mt-2 px-3 py-2 bg-panel border border-hairline text-xs text-ink flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    Removed{' '}
                    <span {...scriptAttrs(removedFile.file.fileName)}>
                      {removedFile.file.fileName}
                    </span>
                    .
                  </span>
                  <button
                    type="button"
                    onClick={undoRemoveFile}
                    className="min-h-6 font-bold text-magenta underline underline-offset-2 cursor-pointer"
                  >
                    Undo
                  </button>
                </div>
              )}
            </div>

            {/* YouTube + webpage links, folded away on phones until wanted (opened by itself
                when it holds anything). */}
            <details
              open={linksOpen}
              onToggle={(e) => setLinksOpen(e.currentTarget.open)}
              className="border-2 border-ink shadow-tack-3 bg-booklet group"
            >
              <summary className="min-h-11 px-4 sm:px-5 py-3 cursor-pointer select-none flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-bold text-sm text-ink">
                  <Link2 className="w-4 h-4 text-magenta" aria-hidden />
                  Add a YouTube or web link
                </span>
                <span className="flex items-center gap-2 font-mono-code text-caption text-pencil">
                  {youtubeTranscripts.length > 0
                    ? `${youtubeTranscripts.length} video${youtubeTranscripts.length === 1 ? '' : 's'} added`
                    : 'Optional'}
                  <ChevronDown
                    className="w-4 h-4 text-ink transition-transform group-open:rotate-180 motion-reduce:transition-none"
                    aria-hidden
                  />
                </span>
              </summary>
              <div className="px-4 sm:px-5 pb-4 sm:pb-5 pt-1 space-y-5 border-t border-hairline">
                {linkError && (
                  <div
                    role="alert"
                    className="mt-3 p-3 bg-crimson-tint border border-crimson text-xs text-crimson flex items-start gap-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                    <p className="min-w-0 [overflow-wrap:anywhere]">{linkError}</p>
                  </div>
                )}
                {!isOnline && <p className="mt-3 text-xs text-pencil">{OFFLINE_LINKS_MESSAGE}</p>}
                {/* YouTube Lecture Auto-Transcriber & Transcript Viewer */}
                <div className="pt-3 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Video className="w-4 h-4 text-magenta" aria-hidden />
                      <span className="font-bold text-sm text-ink">
                        YouTube Lecture Transcriber
                      </span>
                    </div>
                    {pastedYouTubeIds.length > 0 && (
                      <button
                        type="button"
                        disabled={isTranscribingYt || !isOnline}
                        onClick={handleScanPastedForYouTube}
                        className="min-h-6 py-1 font-mono-code text-xs text-magenta underline underline-offset-2 cursor-pointer disabled:text-muted disabled:no-underline disabled:cursor-not-allowed"
                      >
                        {isTranscribingYt
                          ? 'Transcribing…'
                          : `Transcribe ${pastedYouTubeIds.length} link(s) from notes`}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={youtubeUrlInput}
                      onChange={(e) => setYoutubeUrlInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'Enter' &&
                          youtubeUrlInput.trim() &&
                          !isTranscribingYt &&
                          isOnline
                        ) {
                          e.preventDefault();
                          void handleAddYouTubeUrl();
                        }
                      }}
                      placeholder="Paste 1 or more YouTube URLs or a Playlist link (?list=PL...)"
                      aria-label="YouTube video or playlist URLs"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      className="flex-1 min-w-0 px-3 py-2 bg-white border border-ink text-base sm:text-xs font-semibold text-ink"
                    />
                    <Button
                      variant="dark"
                      size="md"
                      disabled={isTranscribingYt || !youtubeUrlInput.trim() || !isOnline}
                      onClick={handleAddYouTubeUrl}
                      leftIcon={<Video className="w-3.5 h-3.5 text-magenta-bright" aria-hidden />}
                      className="min-h-11 sm:min-h-0 shrink-0"
                    >
                      {isTranscribingYt ? 'Transcribing Batch…' : 'Transcribe Lecture'}
                    </Button>
                  </div>

                  {isTranscribingYt && (
                    <div className="px-3 py-2 bg-white border border-hairline font-mono-code text-xs text-magenta flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Spinner className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {ytProgress
                            ? `Parallel Batch Transcriber: ${ytProgress.done} / ${ytProgress.total} lecture video(s) completed…`
                            : 'Resolving YouTube playlist & timed lecture captions…'}
                        </span>
                      </div>
                      {ytProgress && (
                        <span className="font-bold">
                          {Math.round((ytProgress.done / Math.max(ytProgress.total, 1)) * 100)}%
                        </span>
                      )}
                    </div>
                  )}

                  {youtubeTranscripts.length > 0 && (
                    <div className="bg-white border border-ink divide-y divide-hairline">
                      <div className="px-3 py-1.5 bg-panel flex items-center justify-between">
                        <span className="font-mono-code text-caption font-bold text-ink">
                          TRANSCRIBED YOUTUBE LECTURES ({youtubeTranscripts.length})
                        </span>
                        <span className="font-mono-code text-caption text-pencil font-bold">
                          {youtubeTranscripts.reduce((a, b) => a + b.charCount, 0).toLocaleString()}{' '}
                          CHARS ADDED
                        </span>
                      </div>

                      {youtubeTranscripts.map((yt) => {
                        const isOpen = Boolean(expandedYtIds[yt.videoId]);
                        return (
                          <div key={yt.videoId} className="p-3 space-y-2 text-xs">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div
                                  className="font-bold text-ink break-words"
                                  {...scriptAttrs(yt.title)}
                                >
                                  {yt.title}
                                </div>
                                <div className="font-mono-code text-xs text-muted flex flex-wrap items-center gap-2 mt-0.5">
                                  <span className="min-w-0 break-words" {...scriptAttrs(yt.author)}>
                                    {yt.author}
                                  </span>
                                  <span aria-hidden>•</span>
                                  <span>{yt.language}</span>
                                  <span aria-hidden>•</span>
                                  <span className="text-pencil font-bold">
                                    {yt.charCount.toLocaleString()} chars
                                  </span>
                                  {yt.detectedFrom && (
                                    <span
                                      className="px-1.5 py-0.5 bg-booklet border border-hairline text-caption min-w-0 [overflow-wrap:anywhere]"
                                      {...scriptAttrs(yt.detectedFrom)}
                                    >
                                      via {yt.detectedFrom}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <Button
                                  variant="secondary"
                                  size="xs"
                                  aria-expanded={isOpen}
                                  onClick={() =>
                                    setExpandedYtIds((prev) => ({
                                      ...prev,
                                      [yt.videoId]: !prev[yt.videoId]
                                    }))
                                  }
                                  leftIcon={
                                    isOpen ? (
                                      <EyeOff className="w-3 h-3" aria-hidden />
                                    ) : (
                                      <Eye className="w-3 h-3" aria-hidden />
                                    )
                                  }
                                  className="min-h-6"
                                >
                                  {isOpen ? 'Hide Transcript' : 'View Transcript'}
                                </Button>
                                <a
                                  href={yt.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-6 px-2 py-1 bg-booklet border border-hairline text-ink font-mono-code text-xs inline-flex items-center gap-1"
                                  title="Open video on YouTube"
                                >
                                  YT <ExternalLink className="w-2.5 h-2.5" aria-hidden />
                                </a>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setYoutubeTranscripts((prev) =>
                                      prev.filter((item) => item.videoId !== yt.videoId)
                                    )
                                  }
                                  className="inline-flex items-center justify-center min-h-6 min-w-6 text-crimson hover:underline font-mono-code text-xs cursor-pointer"
                                  aria-label={`Remove transcript: ${yt.title}`}
                                  title="Remove transcript"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden />
                                </button>
                              </div>
                            </div>

                            {isOpen && (
                              <ScrollArea className="mt-2 bg-booklet border border-hairline max-h-60">
                                <div className="p-3 space-y-2">
                                  {yt.segments.length > 0 ? (
                                    yt.segments.map((seg, sIdx) => (
                                      <div
                                        key={sIdx}
                                        className="flex items-start gap-2.5 text-xs leading-relaxed"
                                      >
                                        <span className="font-mono-code text-caption font-bold px-1.5 py-0.5 bg-white border border-hairline text-magenta shrink-0 mt-0.5 tabular-nums">
                                          {seg.timestamp}
                                        </span>
                                        <span
                                          className="text-ink min-w-0 break-words"
                                          {...scriptAttrs(seg.text)}
                                        >
                                          {seg.text}
                                        </span>
                                      </div>
                                    ))
                                  ) : (
                                    <pre
                                      className="whitespace-pre-wrap break-words font-sans text-xs text-ink"
                                      {...scriptAttrs(yt.fullTranscript.slice(0, 400))}
                                    >
                                      {yt.fullTranscript}
                                    </pre>
                                  )}
                                </div>
                              </ScrollArea>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Direct Webpage & Online Syllabus Reader Tool */}
                <div className="pt-4 border-t border-hairline space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Link2 className="w-4 h-4 text-magenta" aria-hidden />
                      <span className="font-bold text-sm text-ink">
                        Direct Webpage & Syllabus URL Reader
                      </span>
                    </div>
                  </div>
                  <p className="text-xs text-pencil leading-relaxed">
                    Have an online syllabus page, OpenStax chapter, or university lecture article?
                    Paste the webpage URL below to extract its clean text and any embedded YouTube
                    lectures automatically.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      value={webpageUrlInput}
                      onChange={(e) => setWebpageUrlInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (
                          e.key === 'Enter' &&
                          webpageUrlInput.trim() &&
                          !isReadingWebpage &&
                          isOnline
                        ) {
                          e.preventDefault();
                          void handleReadWebpageUrl();
                        }
                      }}
                      placeholder="https://en.wikipedia.org/wiki/Quadratic_function or course syllabus URL..."
                      aria-label="Webpage or syllabus URL"
                      autoCapitalize="off"
                      autoCorrect="off"
                      spellCheck={false}
                      className="flex-1 min-w-0 px-3 py-2 bg-white border border-ink text-base sm:text-xs font-semibold text-ink"
                    />
                    <Button
                      variant="dark"
                      size="md"
                      disabled={isReadingWebpage || !webpageUrlInput.trim() || !isOnline}
                      onClick={handleReadWebpageUrl}
                      leftIcon={<Link2 className="w-3.5 h-3.5 text-magenta-bright" aria-hidden />}
                      className="min-h-11 sm:min-h-0 shrink-0"
                    >
                      {isReadingWebpage ? 'Reading URL…' : 'Extract Webpage'}
                    </Button>
                  </div>
                </div>
              </div>
            </details>

            {/* Direct Paste Discussion / Quiz Text */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <label htmlFor="raw-notes-textarea" className="block text-sm font-bold text-ink">
                  Or paste notes, quizzes or discussions
                </label>
                <span className="font-mono-code text-xs text-muted">
                  {pastedText.length.toLocaleString()} chars
                  {!appendToBank && pastedText.length > STUDIO_DRAFT_MAX_NOTES_CHARS && (
                    <span className="text-amber-deep"> · too long to keep if the page reloads</span>
                  )}
                </span>
              </div>
              <textarea
                id="raw-notes-textarea"
                rows={6}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste raw quiz questions, professor forum discussions, formulas, or syllabus study guides here..."
                {...scriptAttrs(deferredPastedText.slice(0, 2000))}
                className="w-full p-3.5 sm:p-4 bg-white border border-ink text-base sm:text-sm leading-relaxed text-ink"
              />
            </div>
          </div>

          {/* The step's main button. Sticky on phones, so moving on needs no long scroll; it
              sits in the flow, so it never covers the last field, and clears the home bar. */}
          <div className="sticky bottom-0 z-20 sm:static px-4 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:py-4 bg-panel border-t border-hairline flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 sm:gap-3">
            {step1Error ? (
              <p
                ref={step1ErrorRef}
                tabIndex={-1}
                role="alert"
                className="text-xs font-semibold text-crimson flex items-start gap-1.5 focus:outline-none"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden />
                <span className="min-w-0">{step1Error}</span>
              </p>
            ) : (
              step1Validated &&
              !appendToBank &&
              (!subjectCode.trim() || !bankTitle.trim()) && (
                <p className="text-xs font-semibold text-crimson flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden />
                  Fill in the Course code and Title above.
                </p>
              )
            )}
            {/* Primary once there is a source (the upload button leads before that), and
                secondary while a saved result above offers "Open bank": one primary per step. */}
            <Button
              variant={nextIsPrimary ? 'primary' : 'secondary'}
              size="lg"
              onClick={handleProceedToStep2}
              className="w-full sm:w-auto sm:ml-auto min-h-11 px-6"
            >
              Next &rarr;
            </Button>
          </div>
        </div>

        {/* Right Column: Script Configuration & Question Type Selection (5 cols). The compile
            view lives here and shows whatever the step: the back gesture used to switch to
            step 1 mid-compile and hide the progress. */}
        <div
          className={`${step === 2 || isCompiling ? 'flex' : 'hidden'} flex-col justify-between bg-booklet`}
        >
          {isCompiling ? (
            <div className="p-4 sm:p-8 space-y-6">
              {/* Header */}
              <div className="pb-5 border-b border-hairline">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="font-mono-code text-xs font-bold px-2.5 py-0.5 bg-magenta-tint border border-magenta text-magenta flex items-center gap-1.5 uppercase tracking-wide">
                    <Spinner className="w-3.5 h-3.5 shrink-0" />
                    COMPILATION IN PROGRESS
                  </span>
                  <span className="font-mono-code text-xs font-bold text-ink">
                    {compileProgress.stage === 'done'
                      ? '100% COMPLETE'
                      : `BATCH ${Math.max(1, compileProgress.currentBatch)} OF ${compileProgress.totalBatches}`}
                  </span>
                </div>
                <h2
                  className="font-serif-exam text-xl sm:text-2xl font-bold text-ink break-words"
                  {...scriptAttrs(appendToBank ? appendToBank.title : finalTitle)}
                >
                  {appendToBank ? appendToBank.title : finalTitle}
                </h2>
                <p className="text-sm text-pencil mt-1 leading-relaxed">
                  AI is generating exam-level questions with step-by-step verified solutions,
                  formula cheat sheets, and diagrams based on your uploaded materials. Each batch is
                  saved as soon as it is ready.
                </p>
              </div>

              {/* Primary Overall Progress Bar Card */}
              <div className="p-4 bg-white border border-ink space-y-3">
                <div className="flex items-start justify-between font-mono-code text-xs">
                  <span className="font-bold text-ink flex items-start gap-2 min-w-0">
                    <Spinner className="w-3.5 h-3.5 text-magenta shrink-0 mt-0.5" />
                    {/* Wraps instead of truncating. Not a live region itself: it also carries
                        per-second countdowns, which a screen reader would read every second. */}
                    <span className="min-w-0 break-words">
                      {compileProgress.statusMessage || 'Preparing compilation script...'}
                    </span>
                  </span>
                  <span className="font-bold text-magenta tabular-nums text-sm shrink-0 ml-2">
                    {progressPercent}%
                  </span>
                </div>
                {/* Batch-level announcements only. */}
                <span className="sr-only" role="status" aria-live="polite">
                  {compileProgress.stage === 'generating'
                    ? `Batch ${Math.max(1, compileProgress.currentBatch)} of ${compileProgress.totalBatches}. ${compileProgress.generatedCount} of ${safeQuestionCount} questions ready.`
                    : compileProgress.stage === 'saving'
                      ? 'Saving the questions.'
                      : compileProgress.stage === 'done'
                        ? 'Compile complete.'
                        : 'Preparing the compile.'}
                </span>

                {/* Progress track & bar */}
                <div
                  role="progressbar"
                  aria-label="Compile progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progressPercent}
                  className="w-full h-3 bg-panel border border-ink overflow-hidden"
                >
                  <div
                    className="h-full bg-magenta transition-[width] duration-500 ease-out"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 font-mono-code text-xs text-muted">
                  <span>
                    Generated:{' '}
                    <strong className="text-ink">{compileProgress.generatedCount}</strong> /{' '}
                    {safeQuestionCount} Questions Ready
                  </span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    Active Model:{' '}
                    <strong className="text-ink">
                      {normalizeOpenRouterModelId(selectedModel)}
                    </strong>
                  </span>
                </div>
              </div>

              {/* Step-by-Step Progress Pipeline */}
              <div className="space-y-3">
                <span className="font-mono-code text-xs font-bold text-ink block uppercase tracking-wide">
                  COMPILATION PIPELINE
                </span>

                {/* Step 1: Materials & Syllabus Balancing */}
                <div
                  className={`p-4 border transition-colors ${
                    step1Status === 'active'
                      ? 'bg-magenta-tint border-magenta'
                      : step1Status === 'done'
                        ? 'bg-white border-ink'
                        : 'bg-booklet border-hairline opacity-80'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {step1Status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald" />
                      ) : step1Status === 'active' ? (
                        <Spinner className="w-5 h-5 text-magenta" />
                      ) : (
                        <div className="w-5 h-5 border border-border bg-white text-muted text-caption font-bold flex items-center justify-center font-mono-code">
                          1
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <h3 className="min-w-0 font-bold text-sm text-ink text-pretty">
                          1. Syllabus & Material Balancing
                        </h3>
                        <span
                          className={`shrink-0 whitespace-nowrap font-mono-code text-xs font-bold px-2.5 py-0.5 border ${
                            step1Status === 'done'
                              ? 'bg-emerald-tint border-emerald/40 text-emerald'
                              : step1Status === 'active'
                                ? 'bg-magenta-tint border-magenta-bright text-magenta flex items-center gap-1'
                                : 'bg-panel border-hairline text-muted'
                          }`}
                        >
                          {step1Status === 'done'
                            ? '✓ Balanced'
                            : step1Status === 'active'
                              ? 'Balancing...'
                              : 'Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-pencil mt-1.5 leading-relaxed">
                        {step1Description}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Step 2: Past Exam Papers Research */}
                <div
                  className={`p-4 border transition-colors ${
                    step2Status === 'active'
                      ? 'bg-magenta-tint border-magenta'
                      : step2Status === 'done'
                        ? 'bg-white border-ink'
                        : 'bg-booklet border-hairline opacity-80'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {step2Status === 'done' && researchSkippedReason && enableWebSearch ? (
                        <div className="w-5 h-5 border border-border bg-white text-muted text-caption font-bold flex items-center justify-center font-mono-code">
                          2
                        </div>
                      ) : step2Status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald" />
                      ) : step2Status === 'active' ? (
                        <Spinner className="w-5 h-5 text-magenta" />
                      ) : (
                        <div className="w-5 h-5 border border-border bg-white text-muted text-caption font-bold flex items-center justify-center font-mono-code">
                          2
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <h3 className="min-w-0 font-bold text-sm text-ink text-pretty">
                          2. Past Exam Paper Research
                        </h3>
                        <span
                          className={`shrink-0 whitespace-nowrap font-mono-code text-xs font-bold px-2.5 py-0.5 border ${
                            !enableWebSearch || researchSkippedReason
                              ? 'bg-booklet border-hairline text-muted'
                              : step2Status === 'done'
                                ? 'bg-emerald-tint border-emerald/40 text-emerald'
                                : step2Status === 'active'
                                  ? 'bg-magenta-tint border-magenta-bright text-magenta flex items-center gap-1'
                                  : 'bg-panel border-hairline text-muted'
                          }`}
                        >
                          {!enableWebSearch
                            ? 'Direct Notes'
                            : researchSkippedReason
                              ? 'Skipped'
                              : step2Status === 'done'
                                ? '✓ Grounded'
                                : step2Status === 'active'
                                  ? 'Searching...'
                                  : 'Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-pencil mt-1.5 leading-relaxed">
                        {step2Description}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Step 3: AI Question Synthesis & Verification */}
                <div
                  className={`p-4 border transition-colors ${
                    step3Status === 'active'
                      ? 'bg-magenta-tint border-magenta'
                      : step3Status === 'done'
                        ? 'bg-white border-ink'
                        : 'bg-booklet border-hairline opacity-80'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {step3Status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald" />
                      ) : step3Status === 'active' ? (
                        <Spinner className="w-5 h-5 text-magenta" />
                      ) : (
                        <div className="w-5 h-5 border border-border bg-white text-muted text-caption font-bold flex items-center justify-center font-mono-code">
                          3
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <h3 className="min-w-0 font-bold text-sm text-ink text-pretty">
                          3. AI Question & Solution Synthesis
                        </h3>
                        <span
                          className={`shrink-0 whitespace-nowrap font-mono-code text-xs font-bold px-2.5 py-0.5 border ${
                            step3Status === 'done'
                              ? 'bg-emerald-tint border-emerald/40 text-emerald'
                              : step3Status === 'active'
                                ? 'bg-magenta-tint border-magenta text-magenta flex items-center gap-1'
                                : 'bg-panel border-hairline text-muted'
                          }`}
                        >
                          {step3Status === 'done'
                            ? '✓ Generated'
                            : step3Status === 'active'
                              ? `Batch ${compileProgress.currentBatch}/${compileProgress.totalBatches}`
                              : 'Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-pencil mt-1.5 leading-relaxed">
                        {step3Description}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Step 4: Offline Bank Indexing */}
                <div
                  className={`p-4 border transition-colors ${
                    step4Status === 'active'
                      ? 'bg-magenta-tint border-magenta'
                      : step4Status === 'done'
                        ? 'bg-white border-ink'
                        : 'bg-booklet border-hairline opacity-80'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {step4Status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald" />
                      ) : step4Status === 'active' ? (
                        <Spinner className="w-5 h-5 text-magenta" />
                      ) : (
                        <div className="w-5 h-5 border border-border bg-white text-muted text-caption font-bold flex items-center justify-center font-mono-code">
                          4
                        </div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                        <h3 className="min-w-0 font-bold text-sm text-ink text-pretty">
                          4. Offline Library Indexing
                        </h3>
                        <span
                          className={`shrink-0 whitespace-nowrap font-mono-code text-xs font-bold px-2.5 py-0.5 border ${
                            step4Status === 'done'
                              ? 'bg-emerald-tint border-emerald/40 text-emerald'
                              : step4Status === 'active'
                                ? 'bg-magenta-tint border-magenta-bright text-magenta flex items-center gap-1'
                                : 'bg-panel border-hairline text-muted'
                          }`}
                        >
                          {step4Status === 'done'
                            ? '✓ Saved'
                            : step4Status === 'active'
                              ? 'Saving...'
                              : 'Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-pencil mt-1.5 leading-relaxed">
                        {step4Description}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Active Study Tools Overview */}
              <div className="p-3 bg-white border border-ink">
                <div className="flex items-center gap-1.5 font-mono-code text-xs font-bold text-ink mb-2">
                  <Wrench className="w-3.5 h-3.5 text-magenta" />
                  <span>ACTIVE STUDY SUITE ({effectiveTools.length} TOOLS)</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {effectiveTools.map((tid) => {
                    const toolDef = TOOL_REGISTRY.find((t) => t.id === tid);
                    return (
                      <span
                        key={tid}
                        className="font-mono-code text-caption px-2 py-0.5 bg-booklet border border-hairline text-ink font-medium"
                      >
                        {toolDef ? toolDef.name : tid}
                      </span>
                    );
                  })}
                </div>
              </div>

              {/* Technical Developer Logs (CLI Terminal Mode) */}
              <div className="border border-ink bg-ink text-booklet overflow-hidden">
                <div className="p-2.5 bg-ink-raised border-b border-pencil flex items-center justify-between font-mono-code text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="font-bold text-booklet flex items-center gap-1.5 ml-1">
                      <Terminal className="w-3.5 h-3.5 text-magenta" />
                      compiler-cli &bull; live stream ({compileLogs.length} events)
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-border font-bold tabular-nums">
                      {compileProgress.generatedCount} / {safeQuestionCount} Qs
                    </span>
                    <button
                      type="button"
                      aria-expanded={showCliLogs}
                      onClick={() => setShowCliLogs(!showCliLogs)}
                      className="min-h-6 py-1 text-xs text-panel hover:text-white underline cursor-pointer flex items-center gap-1"
                    >
                      <span>{showCliLogs ? 'Collapse' : 'Expand CLI'}</span>
                      {showCliLogs ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Sticky CLI Progress Header Bar */}
                <div className="px-3 py-2 bg-ink-raised border-b border-ink-raised flex flex-wrap items-center justify-between gap-2 font-mono-code text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-[#38BDF8] font-bold">CLI PROGRESS:</span>
                    <span className="text-emerald-bright font-bold font-mono">
                      {renderCliProgressBar(compileProgress.generatedCount, safeQuestionCount, 16)}
                    </span>
                  </div>
                  <span className="text-border">
                    {compileProgress.stage === 'done'
                      ? '✓ Complete'
                      : `Batch ${Math.max(1, compileProgress.currentBatch)}/${compileProgress.totalBatches}`}
                  </span>
                </div>

                {showCliLogs && (
                  <ScrollArea className="bg-ink text-booklet font-mono-code text-xs max-h-64">
                    <div className="p-3 space-y-1.5">
                      {compileLogs.map((log, i) => {
                        const isComplete = log.includes('✓') || log.includes('COMPLETE');
                        const isCompiling =
                          log.includes('Compiling Batch') || log.includes('Searching online');
                        return (
                          <div key={i} className="flex items-start gap-2">
                            {isComplete ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-bright shrink-0 mt-0.5" />
                            ) : isCompiling ? (
                              <Spinner className="w-3.5 h-3.5 text-[#38BDF8] shrink-0 mt-0.5" />
                            ) : (
                              <span className="text-muted font-bold shrink-0 mt-0.5 font-mono">
                                &gt;
                              </span>
                            )}
                            <span className="leading-relaxed break-all font-mono">{log}</span>
                          </div>
                        );
                      })}
                      <div ref={cliBottomRef} />
                    </div>
                  </ScrollArea>
                )}
              </div>
            </div>
          ) : (
            <div className="p-4 sm:p-8 space-y-6 sm:space-y-8">
              <div className="pb-5 sm:pb-6 border-b border-hairline">
                <p className="text-sm text-pencil">
                  Decide what to generate, how it is explained, and who it is tuned for — then
                  compile.
                </p>
                <p className="text-xs text-muted mt-1">
                  Defaults are tuned for a full final-exam bank; every setting below is adjustable.
                </p>
              </div>

              {/* ── Group: WHAT TO GENERATE ── sources, mix, and volume. */}
              <ConfigSection
                index={1}
                title="What to generate"
                hint="Question formats, study tools, past-paper research and bank size."
                first
              />
              {/* Explicit Question Type Checkboxes */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <FieldLabel id="question-types-label">
                    Question types ({selectedTypes.length} selected)
                  </FieldLabel>
                  <button
                    type="button"
                    onClick={() => {
                      setKeepOneHint(null);
                      setSelectedTypes(QUESTION_TYPE_OPTIONS.map((o) => o.id));
                    }}
                    className="min-h-11 px-2 -mr-2 inline-flex items-center font-mono-code text-xs text-magenta hover:underline cursor-pointer"
                  >
                    Select all
                  </button>
                </div>
                {keepOneHint === 'type' && (
                  <p role="status" className="text-xs text-pencil">
                    Keep at least one type.
                  </p>
                )}

                <div
                  role="group"
                  aria-labelledby="question-types-label"
                  className="divide-y divide-hairline border border-ink bg-white"
                >
                  {QUESTION_TYPE_OPTIONS.map((opt) => {
                    const active = selectedTypes.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleQuestionType(opt.id)}
                        className={`w-full text-left p-3 flex items-start gap-3 transition-colors cursor-pointer ${
                          active ? 'bg-magenta-tint' : 'hover:bg-booklet'
                        }`}
                      >
                        <div className="mt-0.5 text-magenta" aria-hidden>
                          {active ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4 text-muted" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <span className="font-bold text-sm text-ink">{opt.label}</span>
                          <p className="text-xs text-pencil mt-0.5 leading-snug">{opt.desc}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Question Bank Size (Default 100, supports 20, 30, 50, etc.) */}
              <div className="space-y-3">
                <FieldLabel id="question-count-label">
                  {appendToBank
                    ? `Additional questions to append (min ${minAllowedQuestions})`
                    : `Total questions to generate (default 100, min ${minAllowedQuestions})`}
                </FieldLabel>

                <div
                  role="group"
                  aria-labelledby="question-count-label"
                  className="grid grid-cols-3 sm:grid-cols-5 gap-2"
                >
                  {(appendToBank ? [10, 20, 30, 50, 100] : [20, 30, 50, 100, 200]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={safeQuestionCount === preset}
                      onClick={() => setTargetQuestionCount(preset)}
                      className={`min-h-11 sm:min-h-0 py-2 px-3 border font-mono-code text-xs font-bold cursor-pointer transition-colors ${
                        safeQuestionCount === preset
                          ? 'bg-ink border-ink text-white'
                          : 'bg-white border-hairline text-ink hover:border-ink'
                      }`}
                    >
                      {appendToBank ? `+${preset} Qs` : `${preset} Qs`}
                    </button>
                  ))}
                </div>
                {/* Commits on blur or Enter, like the page-range fields: clamping each
                    keystroke turned "150" into 5 → 15 → 150, and an emptied field jumped to 100.
                    An empty or invalid entry goes back to the current count. */}
                <div>
                  <FieldLabel htmlFor="custom-question-count-input">
                    Custom count ({minAllowedQuestions}–1000)
                  </FieldLabel>
                  <PageNumberInput
                    id="custom-question-count-input"
                    min={minAllowedQuestions}
                    max={1000}
                    value={safeQuestionCount}
                    onCommit={(next) => setTargetQuestionCount(next)}
                    placeholder={`${minAllowedQuestions}–1000`}
                    className="w-32 min-h-11 sm:min-h-9 px-3 py-2 bg-white border border-ink font-mono-code text-base sm:text-xs font-bold text-ink tabular-nums"
                  />
                </div>
                <p className="text-xs text-muted">
                  Uses <strong>Stratified Full-Syllabus Sampling</strong> so every uploaded textbook
                  chapter, document, and YouTube lecture is evenly represented across all
                  compilation batches.
                </p>
              </div>

              {/* Modular AI Toolbelt & Pedagogical Suite Selector (src/tools/registry.ts).
                  Collapsed by default: Auto-Orchestrate already enables the recommended set, so
                  the nine per-tool switches only need to surface when a student curates cost. */}
              <details className="border border-ink bg-white">
                <summary className="px-3.5 py-2.5 cursor-pointer flex flex-wrap items-center justify-between gap-2 select-none">
                  <span className="flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-magenta" />
                    <span className="font-mono-code text-xs font-bold text-ink">
                      MODULAR AI TOOLBELT
                    </span>
                  </span>
                  <span className="font-mono-code text-caption font-bold px-2 py-0.5 bg-panel border border-hairline text-pencil">
                    {promptToolCount} OF {TOOL_REGISTRY.filter((t) => t.kind === 'prompt').length}{' '}
                    ACTIVE
                  </span>
                </summary>

                <div className="px-3.5 pb-3.5 pt-3 space-y-3 border-t border-hairline">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <FieldLabel id="orchestration-mode-label">Orchestration mode</FieldLabel>
                    <div
                      role="group"
                      aria-labelledby="orchestration-mode-label"
                      className="flex items-center gap-2 font-mono-code text-xs"
                    >
                      <button
                        type="button"
                        aria-pressed={toolOrchestrationMode === 'auto'}
                        onClick={handleSetAutoTools}
                        className={`min-h-11 sm:min-h-0 px-3 sm:px-2 py-1 border font-bold cursor-pointer ${
                          toolOrchestrationMode === 'auto'
                            ? 'bg-ink border-ink text-white'
                            : 'bg-white border-hairline text-pencil'
                        }`}
                      >
                        Auto-Orchestrate
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setToolOrchestrationMode('manual');
                          setEnabledTools(ALL_TOOL_IDS);
                        }}
                        className="min-h-11 sm:min-h-6 inline-flex items-center text-magenta hover:underline cursor-pointer"
                      >
                        Enable all {TOOL_REGISTRY.filter((t) => t.kind === 'prompt').length}
                      </button>
                    </div>
                  </div>

                  <p className="font-mono-code text-xs text-pencil leading-relaxed">
                    Tools marked{' '}
                    <span className="px-1 bg-magenta-tint border border-magenta text-magenta font-bold">
                      +TOKENS
                    </span>{' '}
                    ask the model for extra structured output on every batch — that means a longer
                    compile and a higher bill. Turn off the ones this subject does not need.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {TOOL_REGISTRY.filter((tool) => tool.kind === 'prompt').map((tool) => {
                      const isChecked = effectiveTools.includes(tool.id);
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          role="switch"
                          aria-checked={isChecked}
                          onClick={() => toggleToolId(tool.id)}
                          className={`p-3 border text-left flex items-start gap-2.5 transition-colors cursor-pointer ${
                            isChecked
                              ? 'bg-white border-ink'
                              : 'bg-panel/60 border-hairline opacity-75'
                          }`}
                        >
                          <div className="mt-0.5 text-magenta shrink-0">
                            {isChecked ? (
                              <CheckSquare className="w-4 h-4" />
                            ) : (
                              <Square className="w-4 h-4 text-muted" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-bold text-xs text-ink">{tool.name}</span>
                              <span className="font-mono-code text-caption px-1.5 py-0.5 bg-magenta-tint border border-magenta text-magenta font-bold">
                                {tool.badge}
                              </span>
                            </div>
                            <p className="text-xs text-pencil mt-1 leading-snug">
                              {tool.description}
                            </p>
                            <span className="inline-block mt-1 font-mono-code text-caption font-bold px-1 py-0.5 border bg-magenta-tint border-magenta text-magenta">
                              +TOKENS PER BATCH
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Tools that are not part of the generation prompt. Showing them as switches here
                    implied they could be enabled/disabled per compile, which was never true. */}
                  <details className="border border-hairline bg-booklet">
                    <summary className="px-3 py-2 font-mono-code text-xs font-bold text-pencil cursor-pointer">
                      Always available ({TOOL_REGISTRY.filter((t) => t.kind !== 'prompt').length}) —
                      no token cost, no setup
                    </summary>
                    <div className="px-3 pb-3 space-y-2">
                      {TOOL_REGISTRY.filter((tool) => tool.kind !== 'prompt').map((tool) => (
                        <div
                          key={tool.id}
                          className="p-2.5 bg-white border border-hairline space-y-0.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-bold text-xs text-ink">{tool.name}</span>
                            <span className="font-mono-code text-caption px-1 py-0.5 bg-emerald-tint border border-emerald text-emerald font-bold">
                              FREE
                            </span>
                          </div>
                          <p className="text-xs text-pencil leading-snug">{tool.description}</p>
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              </details>

              {/* Online Past Exam Web Search & Blend Ratio Control */}
              <div className="p-4 bg-white border border-ink space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enableWebSearch}
                    onClick={() => setEnableWebSearch((v) => !v)}
                    className="min-h-11 sm:min-h-0 flex items-center gap-2.5 text-left cursor-pointer"
                  >
                    <div className="text-magenta" aria-hidden>
                      {enableWebSearch ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-muted" />
                      )}
                    </div>
                    <span className="text-sm font-bold text-ink">Online past-exam web search</span>
                  </button>
                  {/* A setting, not a verified result: neutral ink, not the emerald stamp. */}
                  <span
                    className={`font-mono-code text-caption font-bold px-2 py-0.5 border ${
                      enableWebSearch
                        ? 'bg-panel border-ink text-ink'
                        : 'bg-booklet border-hairline text-muted'
                    }`}
                  >
                    {enableWebSearch
                      ? `ON (${pastExamBlendRatio}% PAST PAPER BLEND)`
                      : 'OFF (SYLLABUS NOTES ONLY)'}
                  </span>
                </div>

                {/* Asked before anything is spent: in Multi-Agent mode the research sub-agent
                    runs on the student's key, and the worker refuses without one. */}
                {researchNeedsKey && (
                  <div
                    ref={researchBandRef}
                    tabIndex={-1}
                    role="region"
                    aria-labelledby="research-key-band-title"
                    className="p-3 bg-amber-tint border border-amber text-amber-deep space-y-2.5 focus:outline-none"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber" aria-hidden />
                      <div className="space-y-1 min-w-0">
                        <p id="research-key-band-title" className="text-sm font-bold">
                          Web research needs your own OpenRouter key
                        </p>
                        <p className="text-xs leading-relaxed">
                          In Multi-Agent mode the research sub-agent runs on your key. Add it here,
                          or switch to Single Model to use the shared key.
                        </p>
                      </div>
                    </div>
                    {renderInlineKeyForm('research')}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setAgentRoutingMode('single_model')}
                      className="w-full sm:w-auto min-h-11 sm:min-h-0"
                    >
                      Switch to Single Model
                    </Button>
                  </div>
                )}

                {researchSkippedReason && enableWebSearch && !isCompiling && (
                  <p
                    role="status"
                    className="p-2.5 bg-panel border border-hairline text-xs text-ink"
                  >
                    Web research was skipped in the last compile ({researchSkippedReason}). Those
                    questions came from your notes only.
                  </p>
                )}

                {enableWebSearch && (
                  <div className="pt-2 border-t border-hairline space-y-2.5">
                    <div
                      role="group"
                      aria-label="Past-paper blend"
                      className="grid grid-cols-3 gap-2"
                    >
                      {[
                        { ratio: 30, label: '30% Past Papers', sub: '70% Your Notes' },
                        { ratio: 50, label: '50% Hybrid Mix', sub: 'Balanced Exam' },
                        { ratio: 70, label: '70% Past Papers', sub: 'Past Exam Heavy' }
                      ].map((opt) => (
                        <button
                          key={opt.ratio}
                          type="button"
                          aria-pressed={pastExamBlendRatio === opt.ratio}
                          onClick={() => setPastExamBlendRatio(opt.ratio)}
                          className={`p-2 border text-left cursor-pointer ${
                            pastExamBlendRatio === opt.ratio
                              ? 'bg-magenta-tint border-magenta text-ink'
                              : 'bg-booklet border-hairline text-pencil hover:border-ink'
                          }`}
                        >
                          <span className="font-mono-code text-xs font-bold block">
                            {opt.label}
                          </span>
                          <span className="text-xs text-muted block">{opt.sub}</span>
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-muted">
                      Runs 1 pre-compilation web research pass across university problem archives,
                      then blends past-paper patterns into all {costEstimate.batchCount} compilation
                      batches.
                    </p>
                  </div>
                )}
              </div>

              {/* ── Group: LANGUAGE & RIGOR ── */}
              <ConfigSection
                index={2}
                title="Language & difficulty"
                hint="How explanations are written and how hard the questions are."
              />
              {/* Output Language & Difficulty Custom Dropdowns */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <FieldLabel
                    htmlFor="compiler-lang-select"
                    icon={<Globe className="w-3.5 h-3.5 text-magenta" />}
                  >
                    Explanation language
                  </FieldLabel>
                  <CustomSelect
                    id="compiler-lang-select"
                    value={outputLanguage}
                    wrapLabels
                    onChange={(val) => {
                      outputLanguageChosenRef.current = true;
                      setOutputLanguage(val as OutputLanguage);
                    }}
                    options={[
                      {
                        value: 'bilingual',
                        label: 'English + translations (Myanmar by default)'
                      },
                      {
                        value: 'en',
                        label: 'Academic English Only'
                      },
                      {
                        value: 'my',
                        label: 'Myanmar only (မြန်မာ)'
                      }
                    ]}
                  />
                </div>

                <div>
                  <FieldLabel
                    htmlFor="compiler-difficulty-select"
                    icon={<Layers className="w-3.5 h-3.5 text-magenta" />}
                  >
                    Difficulty
                  </FieldLabel>
                  <CustomSelect
                    id="compiler-difficulty-select"
                    value={difficulty}
                    onChange={(val) => setDifficulty(val as DifficultyLevel | 'mixed')}
                    options={[
                      {
                        value: 'mixed',
                        label: 'Balanced Final Exam Mix'
                      },
                      {
                        value: 'exam_level',
                        label: 'Standard Final Exam Rigor'
                      },
                      {
                        value: 'challenging',
                        label: 'Advanced / Challenging Derivations'
                      },
                      {
                        value: 'foundation',
                        label: 'Foundation Concept Check'
                      }
                    ]}
                  />
                </div>
              </div>

              {/* Translation languages: Myanmar is preselected, so the chips sit behind
                  "Change languages" and the summary says what is on. */}
              {outputLanguage === 'bilingual' && (
                <details className="border border-ink bg-white">
                  <summary className="min-h-11 px-4 py-2.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <span className="flex items-start gap-1.5 text-sm text-ink min-w-0">
                      <Languages className="w-3.5 h-3.5 text-magenta shrink-0 mt-1" aria-hidden />
                      <span className="min-w-0 break-words">
                        <span className="font-bold">Translations: </span>
                        <span {...scriptAttrs(selectedLanguageSummary)}>
                          {selectedLanguageSummary}
                        </span>
                      </span>
                    </span>
                    <span className="font-mono-code text-xs text-magenta underline underline-offset-2">
                      Change languages
                    </span>
                  </summary>
                  <div className="px-4 pb-4 pt-3 border-t border-hairline space-y-2.5">
                    <FieldLabel id="translation-languages-label">Translation languages</FieldLabel>
                    {keepOneHint === 'language' && (
                      <p role="status" className="text-xs text-pencil">
                        Keep at least one language.
                      </p>
                    )}
                    <div
                      role="group"
                      aria-labelledby="translation-languages-label"
                      className="flex flex-wrap gap-1.5"
                    >
                      {SUPPORTED_LANGUAGES.map((lang) => {
                        const isSelected = selectedLanguages.includes(lang.code);
                        return (
                          <button
                            key={lang.code}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => toggleTranslationLanguage(lang.code)}
                            className={`min-h-11 sm:min-h-0 px-2.5 py-1 text-xs font-mono-code flex items-center gap-1.5 border transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-ink text-white border-ink font-bold'
                                : 'bg-white text-ink border-hairline hover:border-ink'
                            }`}
                          >
                            <span aria-hidden>{lang.flag}</span>
                            <span {...scriptAttrs(lang.native)}>{lang.native}</span>
                            <span className="text-caption opacity-75">({lang.name})</span>
                            {isSelected && (
                              <span className="text-magenta-tint font-bold" aria-hidden>
                                ✓
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </details>
              )}

              {/* ── Optional: Learner Profile & Tutor Q Personalization ── */}
              <ConfigSection
                index={3}
                title="Tutor profile (optional)"
                hint="Tell Tutor Q your level and a hobby so explanations fit you. Skip it for the default tutor."
              />
              <details className="border border-ink bg-white">
                <summary className="min-h-11 px-4 py-2.5 cursor-pointer select-none flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="text-sm text-ink min-w-0 break-words">
                    <span className="font-bold">Tutor profile: </span>
                    <span {...scriptAttrs(studentHobby)}>{tutorProfileSummary}</span>
                  </span>
                  <span className="font-mono-code text-xs text-magenta underline underline-offset-2">
                    Change tutor profile
                  </span>
                </summary>
                <div className="px-4 pb-4 pt-3 border-t border-hairline space-y-5">
                  {/* Starting Familiarity Selection */}
                  <div className="space-y-2">
                    <FieldLabel id="starting-familiarity-label">Starting familiarity</FieldLabel>
                    <div
                      role="group"
                      aria-labelledby="starting-familiarity-label"
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                    >
                      {[
                        {
                          id: 'beginner',
                          title: 'Beginner',
                          sub: 'Builds from the basics with intuitive, step-by-step guidance.'
                        },
                        {
                          id: 'intermediate',
                          title: 'Intermediate',
                          sub: 'Focuses on typical final-exam problem types and derivation steps.'
                        },
                        {
                          id: 'advanced',
                          title: 'Advanced',
                          sub: 'Emphasizes rigorous proofs, speed shortcuts, and edge cases.'
                        }
                      ].map((lvl) => {
                        const isSelected = studentFamiliarity === lvl.id;
                        return (
                          <button
                            key={lvl.id}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() =>
                              setStudentFamiliarity(
                                isSelected ? undefined : (lvl.id as StudentFamiliarity)
                              )
                            }
                            className={`p-3 text-left border transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-magenta-tint border-magenta shadow-tack-magenta'
                                : 'bg-white border-hairline hover:border-ink'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono-code text-xs font-bold text-ink">
                                {lvl.title}
                              </span>
                              {isSelected && (
                                <span className="font-mono-code text-caption font-bold px-1.5 py-0.5 bg-magenta text-white border border-magenta">
                                  SELECTED ✓
                                </span>
                              )}
                            </div>
                            <p className="text-xs mt-1.5 leading-snug text-pencil">{lvl.sub}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Favorite Hobby Input */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <FieldLabel
                        htmlFor="tutor-hobby-input"
                        icon={<Heart className="w-3.5 h-3.5 text-magenta" />}
                      >
                        Favorite hobby or passion
                      </FieldLabel>
                      {studentHobby && (
                        <button
                          type="button"
                          onClick={() => setStudentHobby('')}
                          className="min-h-6 py-1 font-mono-code text-xs text-magenta hover:underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <input
                      id="tutor-hobby-input"
                      type="text"
                      maxLength={60}
                      value={studentHobby}
                      onChange={(e) => setStudentHobby(e.target.value)}
                      placeholder="e.g. Football, Gaming, Photography, Chess"
                      {...scriptAttrs(studentHobby)}
                      className="w-full px-3.5 py-2.5 bg-white border border-ink text-base sm:text-sm text-ink font-mono-code placeholder:font-normal transition-colors focus:border-magenta"
                    />
                    <p className="text-xs text-muted">
                      When you are stuck, Tutor Q re-explains the idea with an analogy from this
                      hobby.
                    </p>
                  </div>
                </div>
              </details>

              {/* ── Group: COST & START ── */}
              <ConfigSection
                index={4}
                title="Cost & start"
                hint="Pick the model, review the estimate, then compile."
              />
              {/* AI Model Selector & Real-Time Token + Cost Estimator */}
              <div className="p-4 sm:p-5 bg-white border border-ink space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-hairline">
                  <div className="flex items-center gap-2">
                    <Coins className="w-4 h-4 text-magenta" />
                    <span className="font-mono-code text-xs font-bold text-ink">
                      AI MODEL &amp; COST ESTIMATE
                    </span>
                  </div>
                  {/* The authoritative total lives in the ledger below — the header only carries the savings signal. */}
                  {agentRoutingMode === 'multi_agent' && costEstimate.savingsPercent > 0 && (
                    <span className="font-mono-code text-caption font-bold px-2 py-0.5 bg-emerald-tint border border-emerald text-emerald">
                      SAVES ~{costEstimate.savingsPercent}% (${costEstimate.savedUsd.toFixed(4)})
                    </span>
                  )}
                </div>

                {/* Model routing is genuinely technical, so it sits behind one disclosure — the
                    engineering register stays, it just stops competing with the student's own
                    decisions. The summary carries the states worth seeing without expanding. */}
                <details className="border border-hairline bg-booklet">
                  <summary className="px-3 py-2.5 cursor-pointer font-mono-code text-xs font-bold select-none flex flex-wrap items-center justify-between gap-2 text-ink">
                    <span>
                      ADVANCED — MODEL ROUTING{' '}
                      {!hasUserKey && agentRoutingMode === 'multi_agent'
                        ? '(SUB-AGENT KEY NOT SET — ADD INSIDE)'
                        : '(RECOMMENDED DEFAULTS ACTIVE)'}
                    </span>
                    <span className="font-mono-code text-caption font-bold px-2 py-0.5 bg-white border border-hairline text-muted">
                      {agentRoutingMode === 'multi_agent' ? 'MULTI-AGENT' : 'SINGLE MODEL'} ·{' '}
                      {normalizeOpenRouterModelId(selectedModel)}
                    </span>
                  </summary>
                  <div className="px-3 pb-3 pt-3 space-y-4 border-t border-hairline">
                    <div>
                      <FieldLabel>Main control model</FieldLabel>
                      <p className="text-xs text-muted mb-2 leading-snug">
                        Writes the exam questions and checks the math derivations.
                      </p>
                      {/* The recommended models for this bank are the top of this list, not a second
                          panel: the engine ranks the live catalog for *this* bank's subject, so a maths
                          bank does not end up on a tiny fast model that invents wrong answers. */}
                      <ModelPicker
                        value={selectedModel}
                        onChange={handleMainModelChange}
                        recommendation={modelRecommendation}
                      />
                    </div>

                    {/* Coding-Agent Style Multi-Model Sub-Agent Router */}
                    <div className="p-4 bg-white border border-ink space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-magenta" aria-hidden />
                          <span
                            id="agent-routing-label"
                            className="font-mono-code text-xs font-bold text-ink"
                          >
                            AGENTIC SUB-MODEL ROUTING
                          </span>
                        </div>
                        <div
                          role="group"
                          aria-labelledby="agent-routing-label"
                          className="flex flex-wrap items-center gap-1.5 font-mono-code text-xs"
                        >
                          <button
                            type="button"
                            aria-pressed={agentRoutingMode === 'multi_agent'}
                            onClick={() => setAgentRoutingMode('multi_agent')}
                            className={`min-h-11 sm:min-h-0 px-2.5 py-1 border font-bold cursor-pointer ${
                              agentRoutingMode === 'multi_agent'
                                ? 'bg-ink border-ink text-white'
                                : 'bg-white border-hairline text-pencil'
                            }`}
                          >
                            Multi-Agent (Recommended)
                          </button>
                          <button
                            type="button"
                            aria-pressed={agentRoutingMode === 'single_model'}
                            onClick={() => setAgentRoutingMode('single_model')}
                            className={`min-h-11 sm:min-h-0 px-2.5 py-1 border font-bold cursor-pointer ${
                              agentRoutingMode === 'single_model'
                                ? 'bg-ink border-ink text-white'
                                : 'bg-white border-hairline text-pencil'
                            }`}
                          >
                            Single Model
                          </button>
                        </div>
                      </div>

                      {agentRoutingMode === 'multi_agent' ? (
                        <div className="space-y-3 text-xs text-pencil">
                          {!hasUserKey && (
                            <div className="p-2.5 bg-amber-tint border border-amber text-amber-deep text-xs flex items-start gap-2">
                              <AlertCircle
                                className="w-4 h-4 shrink-0 mt-0.5 text-amber"
                                aria-hidden
                              />
                              <div className="space-y-1.5 min-w-0 flex-1">
                                <span className="font-bold">
                                  Sub-agents need your own OpenRouter key
                                </span>
                                <p className="text-xs text-amber-deep leading-relaxed">
                                  Sub-agents (Research, Vision, Translation) run on your own
                                  OpenRouter API key. Paste it here to stay in Multi-Agent mode, or
                                  switch to <strong>Single Model</strong> to use the shared proxy.
                                </p>
                                {renderInlineKeyForm('routing')}
                              </div>
                            </div>
                          )}
                          <p className="leading-snug">
                            Works like a Coding Agent: your chosen{' '}
                            <strong>Main Control Model</strong> focuses purely on exam problem
                            design &amp; verified math derivations, while lightweight{' '}
                            <strong>Sub-Agents</strong> handle translations, web search digests, and
                            image OCR to cut token costs and prevent truncation:
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="min-w-0">
                              <FieldLabel htmlFor="translation-model-select">
                                Translation model
                              </FieldLabel>
                              <CustomSelect
                                id="translation-model-select"
                                value={translationModel}
                                onChange={(val) => setTranslationModel(val)}
                                options={subAgentTextOptions}
                              />
                            </div>
                            <div className="min-w-0">
                              <FieldLabel htmlFor="research-model-select">
                                Research model
                              </FieldLabel>
                              <CustomSelect
                                id="research-model-select"
                                value={researchModel}
                                onChange={(val) => setResearchModel(val)}
                                options={subAgentTextOptions}
                              />
                            </div>
                            <div className="min-w-0">
                              <FieldLabel htmlFor="vision-model-select">
                                Vision / OCR model
                              </FieldLabel>
                              <CustomSelect
                                id="vision-model-select"
                                value={visionModel}
                                onChange={(val) => setVisionModel(val)}
                                options={subAgentVisionOptions}
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono-code text-xs">
                            <div className="p-2.5 bg-white border border-hairline min-w-0">
                              <span className="text-caption text-magenta font-bold block">
                                1. Main control agent
                              </span>
                              <span className="font-bold text-ink break-words block">
                                {subAgentShortName(selectedModel)}
                              </span>
                              <span className="text-caption text-muted block">
                                Exam stems &amp; 3-step math
                              </span>
                            </div>
                            <div className="p-2.5 bg-white border border-hairline min-w-0">
                              <span className="text-caption text-pencil font-bold block">
                                2. Translation sub-agent
                              </span>
                              <span className="font-bold text-ink break-words block">
                                {subAgentShortName(translationModel)}
                              </span>
                              <span className="text-caption text-muted block">
                                Burmese / multilingual i18n
                              </span>
                            </div>
                            <div className="p-2.5 bg-white border border-hairline min-w-0">
                              <span className="text-caption text-pencil font-bold block">
                                3. Research &amp; OCR agent
                              </span>
                              <span className="font-bold text-ink break-words block">
                                {subAgentShortName(researchModel)} /{' '}
                                {subAgentShortName(visionModel)}
                              </span>
                              <span className="text-caption text-muted block">
                                Past papers &amp; vision OCR
                              </span>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-muted leading-snug">
                          Single-Model Mode: All tasks (research, math derivations, tool specs, and
                          translations) run on{' '}
                          <strong>{normalizeOpenRouterModelId(selectedModel)}</strong>.
                        </p>
                      )}
                    </div>
                  </div>
                </details>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono-code text-xs">
                  <div className="p-2.5 bg-booklet border border-hairline">
                    <span className="text-caption text-muted block">EST. INPUT TOKENS</span>
                    <span className="font-bold text-ink tabular-nums">
                      ~{costEstimate.inputTokens.toLocaleString()}
                    </span>
                    <span className="text-caption text-muted block mt-0.5">
                      ${costEstimate.inputCostUsd.toFixed(5)} ({costEstimate.batchCount} batches)
                    </span>
                  </div>

                  <div className="p-2.5 bg-booklet border border-hairline">
                    <span className="text-caption text-muted block">EST. OUTPUT TOKENS</span>
                    <span className="font-bold text-ink tabular-nums">
                      ~{costEstimate.outputTokens.toLocaleString()}
                    </span>
                    {/* Names what the output estimate covers: tools and languages add to it. */}
                    <span className="text-caption text-muted block mt-0.5">
                      ${costEstimate.outputCostUsd.toFixed(5)} ({safeQuestionCount} Qs + steps ·{' '}
                      {promptToolCount} tool{promptToolCount === 1 ? '' : 's'} · {languageCount}{' '}
                      language{languageCount === 1 ? '' : 's'})
                    </span>
                  </div>

                  {/* The price is the figure students decide on, so it leads at reading size;
                      the token count is the caption. */}
                  <div className="p-2.5 bg-magenta-tint border border-magenta">
                    <span className="text-caption text-magenta font-bold block">
                      TOTAL COST (ESTIMATE)
                    </span>
                    <span className="block text-base font-bold text-ink tabular-nums">
                      ${costEstimate.totalCostUsd.toFixed(4)} USD
                    </span>
                    <span className="text-caption text-pencil block mt-0.5 tabular-nums">
                      One-time · ~{costEstimate.totalTokens.toLocaleString()} tokens
                    </span>
                  </div>
                </div>

                <p className="text-xs text-muted leading-relaxed">
                  AI is only called once to build this {safeQuestionCount}-question bank. All exam
                  sessions, randomized retries, and parametric number mutations run 100% offline in
                  your browser at <strong>$0.00</strong> cost.
                </p>
              </div>

              {errorMsg && (
                <div
                  ref={errorAlertRef}
                  tabIndex={-1}
                  role="alert"
                  className="p-4 bg-crimson-tint border border-crimson text-xs text-crimson space-y-2.5 focus:outline-none"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                    <div className="space-y-1 min-w-0">
                      <span className="font-bold block">Compilation Notice:</span>
                      <p className="whitespace-pre-line leading-relaxed text-ink [overflow-wrap:anywhere]">
                        {errorMsg}
                      </p>
                    </div>
                  </div>
                  {/* Only for the runner's rate-limit error: the button offers the model its
                      message names, priced with the live estimate (no fixed figure to go stale). */}
                  {rateLimitRecovery && rateLimitRecovery.message === errorMsg && (
                    <div className="pt-2 border-t border-hairline flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
                      <Button
                        variant="primary"
                        size="lg"
                        onClick={() => {
                          setSelectedModel(rateLimitRecovery.modelId);
                          setErrorMsg(null);
                          setRateLimitRecovery(null);
                          // Started after the re-render, so the run uses the new model.
                          setRetryAfterSwitch(true);
                        }}
                        leftIcon={<Sparkles className="w-3.5 h-3.5" aria-hidden />}
                        className="w-full sm:w-auto min-h-11 text-left"
                      >
                        Switch to {resolveModelInfo(rateLimitRecovery.modelId, modelCatalog).name}{' '}
                        and retry
                        {rateLimitSwitchCostUsd !== null &&
                          ` (est. $${rateLimitSwitchCostUsd.toFixed(4)})`}
                      </Button>
                      <Button
                        variant="secondary"
                        size="lg"
                        onClick={() => {
                          setErrorMsg(null);
                          void handleCompileBank();
                        }}
                        leftIcon={<Play className="w-3.5 h-3.5" aria-hidden />}
                        className="w-full sm:w-auto min-h-11"
                      >
                        Retry
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {/* The last run's log. Plain markers: a green check on every line, warnings and
                  cancels included, read as if everything had worked. */}
              {compileLogs.length > 0 && (
                <ScrollArea className="bg-ink text-booklet font-mono-code text-xs max-h-40">
                  <div className="p-3 space-y-1">
                    {compileLogs.map((log, i) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <span className="text-muted font-bold shrink-0 font-mono" aria-hidden>
                          &gt;
                        </span>
                        <span className="min-w-0 break-words">{log}</span>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </div>
          )}

          {/* The step's main button, with the price beside it. Sticky on phones, so accepting the
              defaults needs no long scroll; it sits in the flow, so it never covers the last
              field, and clears the home bar (safe-area inset). */}
          <div className="sticky bottom-0 z-20 sm:static px-4 sm:px-8 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:py-8 border-t border-hairline bg-panel">
            {compileOutcome && compileOutcome.saved > 0 && !isCompiling ? (
              // Create stays hidden while the saved result is shown: tapping it again used to
              // build a second bank with the same title.
              <p className="text-xs text-pencil">
                Your questions are saved. Choose <strong>Open bank</strong>
                {compileOutcome.saved < compileOutcome.target ? (
                  <>
                    {' '}
                    or <strong>Add the rest</strong>
                  </>
                ) : null}{' '}
                above.
              </p>
            ) : (
              <>
                {!isCompiling && (
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 sm:hidden">
                    <span className="text-xs text-pencil">Estimated cost</span>
                    <span className="text-base font-bold text-ink tabular-nums">
                      ${costEstimate.totalCostUsd.toFixed(4)} USD
                    </span>
                  </div>
                )}
                <Button
                  // Secondary while the rate-limit block offers "Switch … and retry": one
                  // primary per step.
                  variant={
                    rateLimitRecovery && rateLimitRecovery.message === errorMsg && !isCompiling
                      ? 'secondary'
                      : 'primary'
                  }
                  size="lg"
                  fullWidth
                  disabled={isCompiling || !isOnline}
                  onClick={() => void handleCompileBank()}
                  leftIcon={
                    isCompiling ? (
                      <Logo size={20} animated className="border border-white/40" />
                    ) : (
                      <Play className="w-4 h-4" aria-hidden />
                    )
                  }
                  className="min-h-11 py-3 disabled:opacity-85"
                >
                  {isCompiling ? (
                    <span>Compiling Question Bank ({progressPercent}%)… Please wait</span>
                  ) : appendToBank ? (
                    <span className="min-w-0 break-words">
                      Append +{safeQuestionCount} questions to{' '}
                      <span {...scriptAttrs(appendToBank.code)}>{appendToBank.code}</span>
                    </span>
                  ) : (
                    'Create question bank'
                  )}
                </Button>
                {!isOnline && !isCompiling && (
                  <p role="status" className="mt-2 text-xs text-center text-pencil">
                    {OFFLINE_COMPILE_MESSAGE}
                  </p>
                )}
                {isCompiling && (
                  <p className="text-xs text-center text-muted mt-2 font-mono-code">
                    Keep this tab open while AI compiles your questions. Each finished batch is
                    saved.
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {confirmDialogConfig && (
        <ConfirmModal
          open
          title={confirmDialogConfig.title}
          description={confirmDialogConfig.description}
          confirmLabel={confirmDialogConfig.confirmLabel}
          cancelLabel={confirmDialogConfig.cancelLabel}
          variant={confirmDialogConfig.variant}
          onConfirm={confirmDialogConfig.onConfirm}
          onCancel={confirmDialogConfig.onCancel}
        />
      )}
    </div>
  );
};
