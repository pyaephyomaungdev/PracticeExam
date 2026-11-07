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
import { Spinner } from './ui';
import { safeFetchJson } from '../lib/utils';
import {
  OCR_PAGES_PER_REQUEST,
  QUESTION_TYPE_OPTIONS,
  STUDIO_DRAFT_MAX_NOTES_CHARS,
  SUB_AGENT_TEXT_MODELS,
  SUB_AGENT_VISION_MODELS,
  clearStudioDraft,
  ocrPageChunks,
  offsetOcrPageLabels,
  readStudioDraft,
  subAgentOptions,
  subAgentShortName,
  renderCliProgressBar,
  writeStudioDraft,
  type StudioDraft
} from '../lib/generatorStudioHelpers';
import { ConfigSection, FieldLabel, PageNumberInput } from './GeneratorStudioAtoms';
import {
  appendSerialOffset,
  buildExpandBankPatch,
  claimCompileRun,
  CompileRateLimitError,
  deriveCompileLabels,
  INITIAL_COMPILE_PROGRESS,
  releaseCompileRun,
  runCompile,
  translationTargets,
  type CompileProgressState
} from '../lib/compileRunner';
import { useYouTubeTranscripts } from '../hooks/useYouTubeTranscripts';

interface GeneratorStudioViewProps {
  onBankCreated: (bankId: string) => void;
  onCancel: () => void;
  appendToBank?: QuestionBankRecord;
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
  // A refresh of /create used to lose everything typed. New banks restore the light inputs
  // saved in this tab's sessionStorage (read once, before the state below is initialised).
  const [restoredDraft] = useState(() => (appendToBank ? null : readStudioDraft()));
  const initialQuestionCount = restoredDraft?.targetQuestionCount
    ? Math.max(minAllowedQuestions, Math.min(1000, restoredDraft.targetQuestionCount))
    : appendToBank
      ? 50
      : 100;
  const [bankTitle, setBankTitle] = useState(appendToBank?.title || restoredDraft?.bankTitle || '');
  const [subjectCode, setSubjectCode] = useState(
    appendToBank?.code || restoredDraft?.subjectCode || ''
  );
  const [step1Validated, setStep1Validated] = useState(false);
  const [pastedText, setPastedText] = useState(restoredDraft?.pastedText ?? '');
  const [parsedFiles, setParsedFiles] = useState<ParsedSourceMaterial[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<QuestionType[]>(
    restoredDraft?.selectedTypes ?? ['parametric', 'mcq_single', 'numerical']
  );
  const [targetQuestionCount, setTargetQuestionCount] = useState<number>(initialQuestionCount);
  const [customCountInput, setCustomCountInput] = useState<string>(String(initialQuestionCount));
  const [difficulty, setDifficulty] = useState<DifficultyLevel | 'mixed'>(
    restoredDraft?.difficulty ?? 'mixed'
  );
  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>(
    appendToBank?.outputLanguage || restoredDraft?.outputLanguage || 'bilingual'
  );
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(
    appendToBank?.languages && appendToBank.languages.length > 0
      ? appendToBank.languages
      : (restoredDraft?.selectedLanguages ?? ['my'])
  );
  const [selectedModel, setSelectedModel] = useState<string>(DEFAULT_MODEL_ID);
  const [agentRoutingMode, setAgentRoutingMode] = useState<'multi_agent' | 'single_model'>(
    'multi_agent'
  );
  // Per-task sub-agent models (user-selectable). All sub-agents use the user's own OpenRouter key.
  const [translationModel, setTranslationModel] = useState<string>(DEFAULT_SUB_AGENT_MODEL_ID);
  const [researchModel, setResearchModel] = useState<string>(DEFAULT_SUB_AGENT_MODEL_ID);
  const [visionModel, setVisionModel] = useState<string>(DEFAULT_VISION_SUB_AGENT_MODEL_ID);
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
    appendToBank ? Boolean(appendToBank.webSearchEnabled) : false
  );
  const [pastExamBlendRatio, setPastExamBlendRatio] = useState<number>(50);
  const [discoveredWebSources, setDiscoveredWebSources] = useState<WebSearchSourceItem[]>(
    appendToBank?.webSources || []
  );
  const [cachedPastExamDigest, setCachedPastExamDigest] = useState<string>('');
  const [hasUserKey, setHasUserKey] = useState<boolean>(true);

  // Inline OpenRouter key entry — lets the student fix the missing sub-agent key without
  // abandoning the wizard (wizard state lives in component state, so leaving loses progress).
  const [inlineKeyInput, setInlineKeyInput] = useState('');
  const [inlineKeyState, setInlineKeyState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle'
  );

  // Modular AI Toolbelt Orchestration state (src/tools/registry.ts)
  const [toolOrchestrationMode, setToolOrchestrationMode] = useState<'auto' | 'manual'>('auto');
  const [enabledTools, setEnabledTools] = useState<ToolId[]>(
    appendToBank?.enabledTools || ALL_TOOL_IDS
  );

  // Optional Learner Persona & Tutor Q Personalization
  const [studentFamiliarity, setStudentFamiliarity] = useState<StudentFamiliarity | undefined>(
    appendToBank ? appendToBank.studentFamiliarity : restoredDraft?.studentFamiliarity
  );
  const [studentHobby, setStudentHobby] = useState<string>(
    appendToBank?.studentHobby || restoredDraft?.studentHobby || ''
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Set from a CompileRateLimitError together with its message: the switch button offers the
  // model that message names, and only while that message is the one on screen.
  const [rateLimitRecovery, setRateLimitRecovery] = useState<{
    message: string;
    modelId: string;
  } | null>(null);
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
    setErrorMsg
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

  // Scroll to top whenever wizard step changes (e.g. Next / Back) or compilation starts
  useEffect(() => {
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
  }, [step, isCompiling]);

  useEffect(() => {
    getOrCreateSettings().then((s) => {
      // A restored draft keeps the language the student had picked.
      if (!appendToBank && !restoredDraft?.outputLanguage) {
        setOutputLanguage(s.defaultOutputLanguage);
      }
      if (s.preferredModel) {
        setSelectedModel(s.preferredModel);
      }
    });
    fetchOpenRouterModelCatalog().then(setModelCatalog);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only settings/catalog hydration; re-running on appendToBank would re-fetch the catalog and clobber a language the user already picked
  }, []);

  // New-bank draft: saved 400 ms after the last change, flushed on pagehide so a reload right
  // after typing keeps it. Stopped (and cleared) by Cancel or a successful compile.
  const draftRef = useRef<StudioDraft | null>(null);
  const draftStoppedRef = useRef(false);
  // The language is saved only once the student picks one: a draft written right after mount
  // would otherwise pin today's Settings default over a later change there.
  const outputLanguageChosenRef = useRef(Boolean(restoredDraft?.outputLanguage));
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
  const stopDraft = () => {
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
    discoveredWebSourcesCount: discoveredWebSources.length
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
      setErrorMsg('Vision OCR requires your OpenRouter API key. Add it in Settings.');
      return;
    }
    setRunningOcrIds((prev) => new Set(prev).add(fileId));
    setErrorMsg(null);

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
        setErrorMsg(
          `Vision OCR found no text on the ${pages.length} page${pages.length === 1 ? '' : 's'} of ${material.fileName}. Try again, or pick another Vision / OCR model in step 2.`
        );
        return;
      }
      recordOcrResult({
        extractedText: fullText,
        charCount: fullText.length,
        isScannedPdf: false, // OCR succeeded — clear the scanned flag
        pageImageDataUrls: undefined, // free memory
        // The text layer was empty on every page; without this the page-range filter would
        // rebuild the text from those empty pages and wipe the OCR result.
        pagesText: undefined,
        selectedPageRange: [1, pages.length]
      });
    } catch (ocrErr) {
      recordOcrResult();
      const detail = ocrErr instanceof Error && ocrErr.message ? ocrErr.message : 'Unknown error';
      // Only a 401 is about the key; naming the key for every failure sent students to the
      // wrong fix.
      setErrorMsg(
        failedStatus === 401
          ? `Vision OCR failed: ${detail}. Check your OpenRouter key in Settings.`
          : `Vision OCR stopped at ${range} of ${pages.length} in ${material.fileName}: ${detail}. Try again, or pick another Vision / OCR model in step 2.`
      );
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

  const toggleQuestionType = (t: QuestionType) => {
    setSelectedTypes((prev) => {
      if (prev.includes(t)) {
        return prev.length > 1 ? prev.filter((item) => item !== t) : prev;
      }
      return [...prev, t];
    });
  };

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
      setErrorMsg(
        `No supported study files (.pdf, .docx, .html, .md, .txt, .tex, images) found in the selected folder/files.${
          skipped.length > 0 ? ` Skipped: ${describeSkipped()}.` : ''
        }`
      );
      return;
    }
    setIsParsing(true);
    setParsingProgress({
      current: 0,
      total: supportedFiles.length,
      currentFileName: ''
    });
    setErrorMsg(null);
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
        setErrorMsg(
          `Could not extract readable text or content from the selected files.${
            skipped.length > 0 ? ` Skipped: ${describeSkipped()}.` : ''
          }`
        );
      } else if (skipped.length > 0) {
        setErrorMsg(
          `Added ${successCount} file${successCount === 1 ? '' : 's'}. Skipped ${skipped.length}: ${describeSkipped()}.`
        );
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
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to parse one or more uploaded files.'
      );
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
        setErrorMsg('Failed to read dropped folder or files.');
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

  const handleCompileBank = async () => {
    setErrorMsg(null);
    setRateLimitRecovery(null);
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

    if (!combinedText && imageAttachments.length === 0 && !enableWebSearch && !appendToBank) {
      setErrorMsg(
        'Please upload at least one study document (PDF, DOCX, MD, TXT, Image), paste notes, or enable Online Past Exam Web Search.'
      );
      return;
    }

    if (!appendToBank) {
      if (!subjectCode.trim()) {
        setErrorMsg('Please enter a Course code (e.g. CS-301, MATH-201, BIO-101).');
        setStep(1);
        setStep1Validated(true);
        return;
      }
      if (!bankTitle.trim()) {
        setErrorMsg('Please enter a Title for this question bank.');
        setStep(1);
        setStep1Validated(true);
        return;
      }
    }

    const finalTitle = appendToBank ? appendToBank.title : bankTitle.trim();
    const finalSubjectCode = appendToBank ? appendToBank.code : subjectCode.trim().toUpperCase();
    if (!claimCompileRun()) {
      setErrorMsg(
        'A compilation is already running in another tab or view — reload that page to stop it first.'
      );
      return;
    }
    // Fresh controller per run: an earlier cancelled run cannot leak into this one, and
    // navigation is skipped on cancel so the user can legitimately start a fresh compile.
    const abortController = new AbortController();
    compileAbortRef.current = abortController;
    const compileStartedAt = Date.now();
    setCancelRequested(false);
    setIsCompiling(true);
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

    try {
      const decryptedApiKey = await getDecryptedOpenRouterApiKey();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (decryptedApiKey) {
        headers['X-OpenRouter-Key'] = decryptedApiKey;
      }

      // Scanned-PDF OCR was paid for on step 1 and joins this bank's single cost write.
      // Remember what was counted, so a second compile from this page cannot count it again.
      const ocrCostByFile = new Map(
        parsedFiles.flatMap((f) =>
          f.ocrCostUsd && f.ocrCostUsd > 0 ? [[f.id, f.ocrCostUsd] as const] : []
        )
      );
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
          try {
            const { ok, data: researchData } = await safeFetchJson<any>(
              '/api/research-past-exams',
              {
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
              }
            );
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
            }
          } catch {
            setCompileLogs((prev) => [
              ...prev,
              `! Online search timed out; continuing compilation with syllabus material.`
            ]);
            setCompileProgress((prev) => ({
              ...prev,
              statusMessage: 'Online past exam search skipped; proceeding with course notes...'
            }));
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

      const bankId = appendToBank ? appendToBank.id : `bank-${Date.now()}`;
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
          onBatchResult: () => {
            // Cost persistence deliberately stays in the single final db.transaction below:
            // the new record (or the expand patch) carries the runner's total, so a per-batch
            // addBankCost here would double-count once the bank record lands (plans D3).
          }
        }
      );

      const compiledQuestions = result.questions;
      const compiledFormulaSheet = result.formulaSheet;
      totalCostUsd = result.totalCostUsd;
      const usedSourceLabel = result.usedSourceLabel;

      if (result.cancelled && compiledQuestions.length === 0) {
        // The runner already logged the cancel and reset the progress state for this path.
        return;
      }

      const parametricTotal = compiledQuestions.filter((q) => q.type === 'parametric').length;
      const pastExamTotal = compiledQuestions.filter(
        (q) => q.sourceType === 'past_exam_web' || q.sourceType === 'hybrid'
      ).length;

      const newSourceLabel =
        [
          parsedFiles.map((f) => f.relativePath || f.fileName).join(', '),
          youtubeTranscripts.length > 0 ? `${youtubeTranscripts.length} YouTube Lectures` : '',
          enableWebSearch ? `Online Past Papers (${activeWebSources.length} refs)` : ''
        ]
          .filter(Boolean)
          .join(' + ') || 'Direct Lecture & Quiz Paste';

      setCompileProgress((prev) => ({
        ...prev,
        stage: 'saving',
        statusMessage: `Saving ${compiledQuestions.length} questions, formulas & offline assets to local database...`
      }));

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
        await db.transaction('rw', db.questionBanks, db.questions, async () => {
          // `appendToBank` was read when the page loaded. Writing it back would undo spend
          // recorded meanwhile (addBankCost from translations, tutor, Forge), revert edits made
          // in another tab, or recreate a bank deleted there — so re-read and patch fields.
          const fresh = await db.questionBanks.get(bankId);
          if (!fresh) {
            throw new Error(
              `This bank was deleted while the new questions were being compiled, so the ${compiledQuestions.length} new questions were not saved.`
            );
          }
          await db.questions.bulkPut(compiledQuestions);
          const inBank = () => db.questions.where('bankId').equals(bankId);
          await db.questionBanks.update(
            bankId,
            buildExpandBankPatch({
              fresh,
              questionCount: await inBank().count(),
              parametricCount: await inBank()
                .filter((q) => q.type === 'parametric')
                .count(),
              runCostUsd: totalCostUsd,
              runEstimatedCostUsd: costEstimate.totalCostUsd,
              outputLanguage,
              selectedLanguages,
              sourceLabel: newSourceLabel,
              enableWebSearch,
              webSources: activeWebSources,
              enabledTools: activeToolsForRun,
              formulaSheet: compiledFormulaSheet,
              profile,
              now: Date.now()
            })
          );
        });
      } else {
        const newBank: QuestionBankRecord = {
          id: bankId,
          code: finalSubjectCode,
          title: finalTitle,
          subject: finalSubjectCode,
          description: `Compiled from ${parsedFiles.length} file(s), ${youtubeTranscripts.length} YouTube lecture(s), ${combinedText.length.toLocaleString()} chars${
            enableWebSearch ? `, and ${activeWebSources.length} online past-exam source(s)` : ''
          } via ${usedSourceLabel}.`,
          outputLanguage,
          languages: outputLanguage === 'en' ? [] : selectedLanguages,
          sourceSummary: newSourceLabel,
          questionCount: compiledQuestions.length,
          parametricCount: parametricTotal,
          webSearchEnabled: enableWebSearch,
          webSources: activeWebSources,
          enabledTools: activeToolsForRun,
          formulaSheet: compiledFormulaSheet,
          estimatedCostUsd: costEstimate.totalCostUsd,
          actualCostUsd: totalCostUsd,
          studentFamiliarity,
          studentHobby: studentHobby.trim() || undefined,
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        await db.transaction('rw', db.questionBanks, db.questions, async () => {
          await db.questionBanks.put(newBank);
          await db.questions.bulkPut(compiledQuestions);
        });
      }

      // The OCR spend is now on a bank record; a second compile from this page (after a
      // cancel) must not record it again. OCR that finished during the compile is kept.
      if (ocrCostByFile.size > 0) {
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

      await waitMinLoadingDuration(compileStartedAt);

      // Cancelled mid-loop: the questions already paid for were persisted by the single
      // atomic write above, but we skip the bank-creation navigation side effect.
      if (compileAbortRef.current?.signal.aborted) {
        const cancelledCliPrefix = renderCliProgressBar(
          compiledQuestions.length,
          safeQuestionCount,
          14
        );
        setCompileLogs((prev) => [
          ...prev,
          `${cancelledCliPrefix} • CANCELLED: Kept the ${compiledQuestions.length} question(s) already compiled in this run (saved to local IndexedDB). Navigation skipped.`
        ]);
        setCompileProgress((prev) => ({
          ...prev,
          stage: 'idle',
          statusMessage: `Compile cancelled — kept the ${compiledQuestions.length} of ${safeQuestionCount} question(s) already compiled.`
        }));
        return;
      }

      const finalCliPrefix = renderCliProgressBar(compiledQuestions.length, safeQuestionCount, 14);
      setCompileLogs((prev) => [
        ...prev,
        `${finalCliPrefix} • COMPLETE: Saved ${compiledQuestions.length} questions (${parametricTotal} parametric, ${pastExamTotal} past-paper grounded) to local IndexedDB.`
      ]);

      setCompileProgress((prev) => ({
        ...prev,
        stage: 'done',
        statusMessage: `Complete! All ${compiledQuestions.length} questions ready for offline practice.`
      }));

      // The bank exists now; a reload must not bring the finished wizard back.
      stopDraft();
      setTimeout(() => {
        onBankCreated(bankId);
      }, 700);
    } catch (err) {
      await waitMinLoadingDuration(compileStartedAt);
      const message = err instanceof Error ? err.message : 'Batch generation failed.';
      setErrorMsg(message);
      setRateLimitRecovery(
        err instanceof CompileRateLimitError ? { message, modelId: err.fallbackModelId } : null
      );
      setCompileProgress((prev) => ({ ...prev, stage: 'idle' }));
    } finally {
      releaseCompileRun();
      setIsCompiling(false);
      setCancelRequested(false);
    }
  };

  // A reload, tab close or back-swipe mid-compile loses every paid batch (results are only
  // written at the end), so ask first. In-app navigation is already handled by the unmount
  // abort, which keeps what was compiled.
  useEffect(() => {
    if (!isCompiling) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isCompiling]);

  const handleProceedToStep2 = () => {
    setStep1Validated(true);
    if (!appendToBank) {
      if (!subjectCode.trim()) {
        setErrorMsg('Course code is required (e.g. CS-301, MATH-201, BIO-101).');
        return;
      }
      if (!bankTitle.trim()) {
        setErrorMsg('Bank title is required (e.g. Organic Chemistry Final Exam Bank).');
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
      setErrorMsg(
        'Add at least one source: upload files or a folder, paste notes, or add a YouTube or webpage link.'
      );
      return;
    }

    setErrorMsg(null);
    setStep(2);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <button
        type="button"
        onClick={
          isCompiling
            ? cancelCompile
            : step === 1
              ? () => {
                  // Leaving the wizard on purpose discards the saved draft.
                  stopDraft();
                  onCancel();
                }
              : () => {
                  // A stale compile error would otherwise reappear under the drop zone.
                  setErrorMsg(null);
                  setStep(1);
                }
        }
        disabled={isCompiling && cancelRequested}
        className={`min-h-11 sm:min-h-0 inline-flex items-center px-3 py-1.5 bg-white border shadow-tack press-tack font-mono-code text-xs font-bold cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
          isCompiling
            ? 'border-magenta text-magenta hover:bg-magenta-tint'
            : 'border-ink text-ink hover:bg-magenta-tint'
        }`}
      >
        {isCompiling ? (
          <span className="inline-flex items-center gap-1.5">
            {cancelRequested ? (
              <Spinner className="w-3.5 h-3.5" />
            ) : (
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {cancelRequested ? 'Cancelling after this batch…' : 'Cancel compile'}
          </span>
        ) : (
          <span>← {step === 1 ? 'Cancel' : 'Back to materials'}</span>
        )}
      </button>
      <div className="border-2 border-ink shadow-lift bg-white">
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-start sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <span
              className="w-6 h-6 bg-magenta text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            {/* Wraps instead of truncating: a cut-off step title ("Choose question type…") reads as broken. */}
            <span className="font-serif-exam text-base sm:text-lg font-bold leading-snug text-pretty min-w-0">
              {step === 1
                ? appendToBank
                  ? `Expand bank — ${appendToBank.title}`
                  : 'Add your study materials'
                : 'Choose question types & compile'}
            </span>
          </div>
          <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-magenta text-white shrink-0 mt-0.5 sm:mt-0">
            STEP {step} OF 2
          </span>
        </div>
        {/* Left Column: Source Material Ingestion (7 cols) */}
        <div className={`${step === 1 ? 'flex' : 'hidden'} flex-col justify-between`}>
          <div className="p-4 sm:p-8 space-y-6 sm:space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-5 sm:pb-6 border-b border-hairline">
              <div>
                <p className="text-sm text-pencil">
                  {appendToBank
                    ? `Step 1 of 2. Upload additional unit files, textbook chapters, or YouTube playlists to append to your existing ${appendToBank.questionCount} questions.`
                    : 'Step 1 of 2. Upload multiple textbooks, unit docs, HTML pages, or YouTube playlists.'}
                </p>
                <p className="text-xs text-muted mt-1">
                  Every source below is optional — use any one of them, or several together.
                </p>
              </div>
              {!appendToBank && (
                <button
                  type="button"
                  onClick={loadSampleMaterial}
                  className="py-0.5 text-sm text-magenta underline underline-offset-2 cursor-pointer"
                >
                  Use sample notes
                </button>
              )}
            </div>

            {appendToBank && (
              <div className="p-3.5 bg-amber-tint border border-amber flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-ink">
                    Adding to <strong>{appendToBank.code}</strong> ({appendToBank.questionCount}{' '}
                    questions).
                  </span>
                </div>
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
                  <input
                    id="course-code-input"
                    type="text"
                    required
                    value={subjectCode}
                    onChange={(e) => {
                      setSubjectCode(e.target.value);
                      if (step1Validated && e.target.value.trim()) {
                        setErrorMsg(null);
                      }
                    }}
                    placeholder="e.g. CS-301"
                    className={`w-full px-3.5 py-2.5 bg-white border font-mono-code text-sm font-bold text-ink transition-colors ${
                      step1Validated && !subjectCode.trim()
                        ? 'border-crimson bg-crimson-tint'
                        : 'border-ink'
                    }`}
                  />
                  {step1Validated && !subjectCode.trim() && (
                    <p className="text-xs font-semibold text-crimson mt-1">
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
                        setErrorMsg(null);
                      }
                    }}
                    placeholder="e.g. Organic Chemistry & Reaction Kinetics Final Exam Bank"
                    className={`w-full px-3.5 py-2.5 bg-white border text-sm font-semibold text-ink transition-colors ${
                      step1Validated && !bankTitle.trim()
                        ? 'border-crimson bg-crimson-tint'
                        : 'border-ink'
                    }`}
                  />
                  {step1Validated && !bankTitle.trim() && (
                    <p className="text-xs font-semibold text-crimson mt-1">
                      Bank title is required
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
                    : 'Drag & drop study folder or files here'}
                </span>
                <p className="text-sm text-muted leading-relaxed mt-1.5 max-w-md mx-auto">
                  Add a whole course folder, or single files. PDF, Word, HTML, Markdown, text and
                  images are read automatically.
                </p>

                {/* Parsing status banner */}
                {isParsing && (
                  <div className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 bg-amber-tint border border-amber text-xs font-mono-code text-amber">
                    <Spinner className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {parsingProgress
                        ? `Scanning (${parsingProgress.current}/${parsingProgress.total}): ${parsingProgress.currentFileName}`
                        : 'Reading files…'}
                    </span>
                  </div>
                )}

                {/* Real buttons: the old <label>s pointed at display:none inputs, which left the
                    main way to add materials unreachable by keyboard (WCAG 2.1.1). */}
                <div className="mt-4 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    disabled={isParsing}
                    className="min-h-11 px-4 py-2.5 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack text-white font-mono-code text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors select-none disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <FolderUp className="w-4 h-4 shrink-0" aria-hidden />
                    <span>
                      Upload folder<span className="hidden sm:inline"> (with subfolders)</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileUploadInputRef.current?.click()}
                    disabled={isParsing}
                    className="min-h-11 px-4 py-2.5 bg-white hover:bg-booklet border border-ink shadow-tack text-ink font-mono-code text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors select-none disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <FileUp className="w-4 h-4 shrink-0" aria-hidden />
                    <span>Upload files</span>
                  </button>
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

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-4 p-3 bg-crimson-tint border border-crimson text-xs text-crimson flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold">Notice:</div>
                    <div>{errorMsg}</div>
                  </div>
                </div>
              )}

              {/* The worker reads at most 3 images per batch request, and the compiler spreads
                  the images across batches in upload order. Shown only when some of them
                  cannot fit at the current question count. */}
              {imageUsage.usedImages < totalImages && (
                <div className="mt-4 p-3 bg-amber-tint border border-amber text-xs text-amber-deep flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber" aria-hidden />
                  <span>
                    Up to {IMAGES_PER_COMPILE_BATCH} images go with each batch, so{' '}
                    {imageUsage.usedImages} of your {totalImages} images will be used (
                    {costEstimate.batchCount} batch{costEstimate.batchCount === 1 ? '' : 'es'} for{' '}
                    {safeQuestionCount} questions). Put the most important screenshots first, ask
                    for more questions, or paste their text into the notes box.
                  </span>
                </div>
              )}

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

                    <button
                      type="button"
                      onClick={() => setParsedFiles([])}
                      className="py-1 text-crimson-bright hover:text-white underline underline-offset-2 cursor-pointer font-bold"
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
                              <div className="flex items-center gap-1.5 font-mono-code text-xs text-muted">
                                <Folder className="w-3.5 h-3.5 text-amber shrink-0" />
                                <span className="truncate">{f.folderPath}/</span>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                {f.fileType === 'image' ? (
                                  <ImageIcon className="w-4 h-4 text-magenta shrink-0" />
                                ) : (
                                  <FileText className="w-4 h-4 text-ink shrink-0" />
                                )}
                                <span className="font-semibold text-ink truncate max-w-[200px] sm:max-w-xs">
                                  {f.fileName}
                                </span>
                                <span className="font-mono-code text-muted uppercase">
                                  [{f.fileType}
                                  {f.pageCount ? ` • ${f.pageCount} pp` : ''}]
                                </span>
                                {f.charCount > 0 && (
                                  <span className="font-mono-code text-emerald">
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
                                    SCANNED PDF — NO TEXT LAYER
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setParsedFiles((prev) => prev.filter((item) => item.id !== f.id))
                                }
                                className="py-1 text-crimson hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
                                  This PDF has no text layer (scanned image), so the compiler cannot
                                  read it yet. Run Vision OCR with your OpenRouter key to turn its
                                  pages into text first.
                                </p>
                                {/* What a run will send, before it is paid for. */}
                                <p className="font-mono-code text-xs text-pencil leading-relaxed">
                                  {describeOcrRequest(f, subAgentShortName(visionModel))}
                                </p>
                                <button
                                  type="button"
                                  disabled={
                                    !hasUserKey ||
                                    runningOcrIds.has(f.id) ||
                                    !f.pageImageDataUrls?.length
                                  }
                                  title={
                                    !hasUserKey
                                      ? 'Add your OpenRouter API key in Settings to enable Vision OCR'
                                      : undefined
                                  }
                                  onClick={() => void handleRunOcrOnScannedPdf(f.id)}
                                  className="min-h-11 sm:min-h-8 py-1 px-2 text-xs font-mono-code font-bold border border-amber text-amber-deep bg-sheet hover:bg-amber-tint disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer"
                                >
                                  {runningOcrIds.has(f.id) ? (
                                    <>
                                      <Spinner className="w-3.5 h-3.5" />
                                      {ocrProgress[f.id] ?? 'Starting OCR…'}
                                    </>
                                  ) : (
                                    <>
                                      <ScanText className="w-3.5 h-3.5" aria-hidden />
                                      Run Vision OCR on {f.pageImageDataUrls?.length ?? 0} page
                                      {f.pageImageDataUrls?.length === 1 ? '' : 's'}
                                      {!hasUserKey && ' (OpenRouter key required)'}
                                    </>
                                  )}
                                </button>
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
            </div>

            {/* YouTube Lecture Auto-Transcriber & Transcript Viewer */}
            <div className="border-2 border-ink shadow-tack-3 bg-booklet p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Video className="w-4 h-4 text-magenta" />
                  <span className="font-bold text-sm text-ink">YouTube Lecture Transcriber</span>
                </div>
                {pastedYouTubeIds.length > 0 && (
                  <button
                    type="button"
                    disabled={isTranscribingYt}
                    onClick={handleScanPastedForYouTube}
                    className="py-1 font-mono-code text-xs text-magenta underline underline-offset-2 cursor-pointer"
                  >
                    Transcribe {pastedYouTubeIds.length} link(s) from notes
                  </button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={youtubeUrlInput}
                  onChange={(e) => setYoutubeUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && youtubeUrlInput.trim() && !isTranscribingYt) {
                      e.preventDefault();
                      void handleAddYouTubeUrl();
                    }
                  }}
                  placeholder="Paste 1 or more YouTube URLs or a Playlist link (?list=PL...)"
                  aria-label="YouTube video or playlist URLs"
                  className="flex-1 px-3 py-2 bg-white border border-ink text-base sm:text-xs font-semibold text-ink"
                />
                <button
                  type="button"
                  disabled={isTranscribingYt || !youtubeUrlInput.trim()}
                  onClick={handleAddYouTubeUrl}
                  className="px-3.5 py-2 bg-ink hover:bg-pencil disabled:opacity-40 border border-ink shadow-tack disabled:shadow-none text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <Video className="w-3.5 h-3.5 text-magenta" />
                  {isTranscribingYt ? 'Transcribing Batch…' : 'Transcribe Lecture'}
                </button>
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
                    <span className="font-mono-code text-caption text-emerald font-bold">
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
                            <div className="font-bold text-ink break-words">{yt.title}</div>
                            <div className="font-mono-code text-xs text-muted flex flex-wrap items-center gap-2 mt-0.5">
                              <span>{yt.author}</span>
                              <span>•</span>
                              <span>{yt.language}</span>
                              <span>•</span>
                              <span className="text-emerald font-bold">
                                {yt.charCount.toLocaleString()} chars
                              </span>
                              {yt.detectedFrom && (
                                <span className="px-1.5 py-0.5 bg-booklet border border-hairline text-caption">
                                  via {yt.detectedFrom}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedYtIds((prev) => ({
                                  ...prev,
                                  [yt.videoId]: !prev[yt.videoId]
                                }))
                              }
                              className="px-2.5 py-1 bg-magenta-tint border border-magenta text-magenta font-mono-code text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              {isOpen ? (
                                <>
                                  <EyeOff className="w-3 h-3" /> Hide Transcript
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3 h-3" /> View Transcript
                                </>
                              )}
                            </button>
                            <a
                              href={yt.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2 py-1 bg-booklet border border-hairline text-ink font-mono-code text-xs inline-flex items-center gap-1"
                              title="Open video on YouTube"
                            >
                              YT <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                            <button
                              type="button"
                              onClick={() =>
                                setYoutubeTranscripts((prev) =>
                                  prev.filter((item) => item.videoId !== yt.videoId)
                                )
                              }
                              className="p-1.5 -m-1.5 text-crimson hover:underline font-mono-code text-xs cursor-pointer"
                              aria-label="Remove transcript"
                              title="Remove transcript"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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
                                    <span className="text-ink">{seg.text}</span>
                                  </div>
                                ))
                              ) : (
                                <pre className="whitespace-pre-wrap font-sans text-xs text-ink">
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
            <div className="border-2 border-ink shadow-tack-3 bg-booklet p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-magenta" />
                  <span className="font-bold text-sm text-ink">
                    Direct Webpage & Syllabus URL Reader
                  </span>
                </div>
              </div>
              <p className="text-xs text-pencil leading-relaxed">
                Have an online syllabus page, OpenStax chapter, or university lecture article? Paste
                the webpage URL below to extract its clean text and any embedded YouTube lectures
                automatically.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={webpageUrlInput}
                  onChange={(e) => setWebpageUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && webpageUrlInput.trim() && !isReadingWebpage) {
                      e.preventDefault();
                      void handleReadWebpageUrl();
                    }
                  }}
                  placeholder="https://en.wikipedia.org/wiki/Quadratic_function or course syllabus URL..."
                  aria-label="Webpage or syllabus URL"
                  className="flex-1 px-3 py-2 bg-white border border-ink text-base sm:text-xs font-semibold text-ink"
                />
                <button
                  type="button"
                  disabled={isReadingWebpage || !webpageUrlInput.trim()}
                  onClick={handleReadWebpageUrl}
                  className="px-3.5 py-2 bg-ink hover:bg-pencil disabled:opacity-40 border border-ink shadow-tack disabled:shadow-none text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <Link2 className="w-3.5 h-3.5 text-magenta" />
                  {isReadingWebpage ? 'Reading URL…' : 'Extract Webpage'}
                </button>
              </div>
            </div>

            {/* Direct Paste Discussion / Quiz Text */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <label htmlFor="raw-notes-textarea" className="text-sm font-bold text-ink">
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
                className="w-full p-3.5 sm:p-4 bg-white border border-ink text-sm leading-relaxed text-ink"
              />
            </div>
          </div>

          <div className="px-4 sm:px-6 py-4 bg-panel border-t border-hairline flex flex-col sm:flex-row items-center justify-between gap-3">
            {step1Validated && !appendToBank && (!subjectCode.trim() || !bankTitle.trim()) && (
              <p className="text-xs font-semibold text-crimson flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                Please fill in the required Course Code and Title above.
              </p>
            )}
            <div className="w-full sm:w-auto sm:ml-auto">
              <button
                type="button"
                onClick={handleProceedToStep2}
                className="w-full sm:w-auto px-6 py-2.5 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack-3 active:translate-x-[1px] active:translate-y-[1px] active:shadow-press text-white font-bold text-sm cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none"
              >
                Next &rarr;
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Script Configuration & Question Type Selection (5 cols) */}
        <div className={`${step === 2 ? 'flex' : 'hidden'} flex-col justify-between bg-booklet`}>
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
                <h2 className="font-serif-exam text-xl sm:text-2xl font-bold text-ink">
                  {finalTitle}
                </h2>
                <p className="text-sm text-pencil mt-1 leading-relaxed">
                  AI is generating exam-level questions with step-by-step verified solutions,
                  formula cheat sheets, and diagrams based on your uploaded materials.
                </p>
              </div>

              {/* Primary Overall Progress Bar Card */}
              <div className="p-4 bg-white border border-ink space-y-3">
                <div className="flex items-center justify-between font-mono-code text-xs">
                  <span className="font-bold text-ink flex items-center gap-2 min-w-0">
                    <Spinner className="w-3.5 h-3.5 text-magenta shrink-0" />
                    {/* Polite live region: batch-level status reaches screen readers. */}
                    <span className="truncate" aria-live="polite">
                      {compileProgress.statusMessage || 'Preparing compilation script...'}
                    </span>
                  </span>
                  <span className="font-bold text-magenta tabular-nums text-sm shrink-0 ml-2">
                    {progressPercent}%
                  </span>
                </div>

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
                  <span>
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
                      {step2Status === 'done' ? (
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
                            !enableWebSearch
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
                      onClick={() => setShowCliLogs(!showCliLogs)}
                      className="py-1 text-xs text-panel hover:text-white underline cursor-pointer flex items-center gap-1"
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
                  Step 2 of 2. Decide what to generate, how it is explained, and who it is tuned for
                  — then compile.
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
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-ink">
                    Question types ({selectedTypes.length} selected)
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedTypes(QUESTION_TYPE_OPTIONS.map((o) => o.id))}
                    className="min-h-11 px-2 -mr-2 inline-flex items-center font-mono-code text-xs text-magenta hover:underline cursor-pointer"
                  >
                    Select all
                  </button>
                </div>

                <div className="divide-y divide-hairline border border-ink bg-white">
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
                <FieldLabel htmlFor="custom-question-count-input">
                  {appendToBank
                    ? `Additional questions to append (min ${minAllowedQuestions})`
                    : `Total questions to generate (default 100, min ${minAllowedQuestions})`}
                </FieldLabel>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {(appendToBank ? [10, 20, 30, 50, 100] : [20, 30, 50, 100, 200]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={safeQuestionCount === preset}
                      onClick={() => {
                        setTargetQuestionCount(preset);
                        setCustomCountInput(String(preset));
                      }}
                      className={`min-h-11 sm:min-h-0 py-2 px-3 border font-mono-code text-xs font-bold cursor-pointer transition-colors ${
                        safeQuestionCount === preset
                          ? 'bg-ink border-ink text-white'
                          : 'bg-white border-hairline text-ink hover:border-ink'
                      }`}
                    >
                      {appendToBank ? `+${preset} Qs` : `${preset} Qs`}
                    </button>
                  ))}
                  <div className="col-span-3 sm:col-span-1">
                    <input
                      id="custom-question-count-input"
                      type="number"
                      min={minAllowedQuestions}
                      max={1000}
                      step={1}
                      value={customCountInput}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setCustomCountInput(raw);
                        const parsed = parseInt(raw, 10);
                        if (!Number.isNaN(parsed)) {
                          setTargetQuestionCount(
                            Math.max(minAllowedQuestions, Math.min(1000, parsed))
                          );
                        }
                      }}
                      onBlur={() => {
                        const clamped = Math.max(
                          minAllowedQuestions,
                          Math.min(1000, parseInt(customCountInput, 10) || 100)
                        );
                        setTargetQuestionCount(clamped);
                        setCustomCountInput(String(clamped));
                      }}
                      placeholder={`Custom (${minAllowedQuestions}+)`}
                      className="w-full h-full min-h-[34px] px-3 py-2 bg-white border border-ink font-mono-code text-xs font-bold text-ink text-center"
                      title={`Enter custom question count (minimum ${minAllowedQuestions})`}
                    />
                  </div>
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
                    <span className="font-mono-code text-xs font-bold text-muted">
                      ORCHESTRATION MODE
                    </span>
                    <div className="flex items-center gap-2 font-mono-code text-xs">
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
                    <span className="font-mono-code text-xs font-bold text-ink">
                      Online past-exam web search
                    </span>
                  </button>
                  <span
                    className={`font-mono-code text-caption font-bold px-2 py-0.5 border ${
                      enableWebSearch
                        ? 'bg-emerald-tint border-emerald text-emerald'
                        : 'bg-booklet border-hairline text-muted'
                    }`}
                  >
                    {enableWebSearch
                      ? `ACTIVE (${pastExamBlendRatio}% PAST PAPER BLEND)`
                      : 'OFF (SYLLABUS NOTES ONLY)'}
                  </span>
                </div>

                {enableWebSearch && (
                  <div className="pt-2 border-t border-hairline space-y-2.5">
                    <div className="grid grid-cols-3 gap-2">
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
                    className="mb-2"
                  >
                    Explanation language
                  </FieldLabel>
                  <CustomSelect
                    id="compiler-lang-select"
                    value={outputLanguage}
                    onChange={(val) => {
                      outputLanguageChosenRef.current = true;
                      setOutputLanguage(val as OutputLanguage);
                    }}
                    options={[
                      {
                        value: 'bilingual',
                        label: 'Multilingual (structured)'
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
                    className="mb-2"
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

              {/* Translation Languages Selection for Multilingual Mode */}
              {outputLanguage === 'bilingual' && (
                <div className="p-4 bg-white border border-ink space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-code text-xs font-bold text-ink flex items-center gap-1.5">
                      <Languages className="w-3.5 h-3.5 text-magenta" />
                      Translation languages
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {SUPPORTED_LANGUAGES.map((lang) => {
                      const isSelected = selectedLanguages.includes(lang.code);
                      return (
                        <button
                          key={lang.code}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => {
                            setSelectedLanguages((prev) =>
                              isSelected
                                ? prev.length > 1
                                  ? prev.filter((c) => c !== lang.code)
                                  : prev
                                : [...prev, lang.code]
                            );
                          }}
                          className={`min-h-11 sm:min-h-0 px-2.5 py-1 text-xs font-mono-code flex items-center gap-1.5 border transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-ink text-white border-ink font-bold'
                              : 'bg-white text-ink border-hairline hover:border-ink'
                          }`}
                        >
                          <span>{lang.flag}</span>
                          <span>{lang.native}</span>
                          <span className="text-caption opacity-75">({lang.name})</span>
                          {isSelected && <span className="text-magenta-tint font-bold">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* ── Optional: Learner Profile & Tutor Q Personalization ── */}
              <ConfigSection
                index={3}
                title="Tutor profile (optional)"
                hint="Tell Tutor Q your level and a hobby so explanations fit you. Skip it for the default tutor."
              />
              <div className="space-y-5">
                {/* Starting Familiarity Selection */}
                <div className="space-y-2">
                  <FieldLabel>Starting familiarity</FieldLabel>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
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
                        className="py-1 font-mono-code text-xs text-magenta hover:underline cursor-pointer"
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
                    className="w-full px-3.5 py-2.5 bg-white border border-ink text-sm text-ink font-mono-code placeholder:font-normal transition-colors focus:border-magenta focus:outline-none"
                  />
                  <p className="text-xs text-muted">
                    When you are stuck, Tutor Q re-explains the idea with an analogy from this
                    hobby.
                  </p>
                </div>
              </div>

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
                        onChange={(id, cat) => {
                          setSelectedModel(id);
                          setModelCatalog(cat);
                        }}
                        recommendation={modelRecommendation}
                      />
                    </div>

                    {/* Coding-Agent Style Multi-Model Sub-Agent Router */}
                    <div className="p-4 bg-white border border-ink space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-magenta" />
                          <span className="font-mono-code text-xs font-bold text-ink">
                            AGENTIC SUB-MODEL ROUTING
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 font-mono-code text-xs">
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
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber" />
                              <div className="space-y-1.5 min-w-0 flex-1">
                                <span className="font-bold">
                                  Sub-agents need your own OpenRouter key
                                </span>
                                <p className="text-xs text-amber leading-relaxed">
                                  Sub-agents (Research, Vision, Translation) run on your own
                                  OpenRouter API key. Paste it here to stay in Multi-Agent mode, or
                                  switch to <strong>Single Model</strong> to use the shared proxy.
                                </p>
                                <div className="flex flex-col sm:flex-row gap-1.5">
                                  <input
                                    type="password"
                                    value={inlineKeyInput}
                                    onChange={(e) => {
                                      setInlineKeyInput(e.target.value);
                                      setInlineKeyState('idle');
                                    }}
                                    placeholder="sk-or-v1-…"
                                    aria-label="OpenRouter API key"
                                    autoComplete="off"
                                    className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-amber font-mono-code text-xs text-ink placeholder:text-muted"
                                  />
                                  <button
                                    type="button"
                                    onClick={handleSaveInlineKey}
                                    disabled={!inlineKeyInput.trim() || inlineKeyState === 'saving'}
                                    className="px-2.5 py-1.5 bg-amber hover:bg-amber-deep disabled:opacity-50 disabled:cursor-not-allowed text-white font-mono-code text-xs font-bold cursor-pointer shrink-0"
                                  >
                                    {inlineKeyState === 'saving'
                                      ? 'Saving…'
                                      : inlineKeyState === 'saved'
                                        ? 'Saved ✓'
                                        : 'Save key'}
                                  </button>
                                </div>
                                {inlineKeyState === 'error' && (
                                  <p className="text-xs text-crimson font-semibold">
                                    Could not encrypt and store the key — try again, or add it in
                                    Settings.
                                  </p>
                                )}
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
                              <FieldLabel
                                htmlFor="translation-model-select"
                                className="!text-xs !mb-1.5"
                              >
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
                              <FieldLabel
                                htmlFor="research-model-select"
                                className="!text-xs !mb-1.5"
                              >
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
                              <FieldLabel
                                htmlFor="vision-model-select"
                                className="!text-xs !mb-1.5"
                              >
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
                              <span className="text-caption text-emerald font-bold block">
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
                              <span className="text-caption text-amber font-bold block">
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

                  <div className="p-2.5 bg-magenta-tint border border-magenta">
                    <span className="text-caption text-magenta font-bold block">
                      TOTAL TOKENS & COST
                    </span>
                    <span className="font-bold text-ink tabular-nums">
                      ~{costEstimate.totalTokens.toLocaleString()} tok
                    </span>
                    <span className="text-caption text-magenta font-bold block mt-0.5">
                      ${costEstimate.totalCostUsd.toFixed(4)} USD one-time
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
                  role="alert"
                  className="p-4 bg-crimson-tint border border-crimson text-xs text-crimson space-y-2.5"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
                    <div className="space-y-1">
                      <span className="font-bold block">Compilation Notice:</span>
                      <p className="whitespace-pre-line leading-relaxed text-ink">{errorMsg}</p>
                    </div>
                  </div>
                  {/* Only for the runner's rate-limit error: the button offers the model its
                      message names, priced with the live estimate (no fixed figure to go stale). */}
                  {rateLimitRecovery && rateLimitRecovery.message === errorMsg && (
                    <div className="pt-2 border-t border-hairline flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedModel(rateLimitRecovery.modelId);
                          setErrorMsg(null);
                          setRateLimitRecovery(null);
                        }}
                        className="px-3 py-1.5 bg-magenta hover:bg-magenta-deep text-white font-bold text-xs cursor-pointer flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Switch to {rateLimitRecovery.modelId}
                        {rateLimitSwitchCostUsd !== null &&
                          ` (est. $${rateLimitSwitchCostUsd.toFixed(4)})`}{' '}
                        & Clear Error
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          handleCompileBank();
                        }}
                        className="px-3 py-1.5 bg-white border border-crimson text-crimson hover:bg-crimson-tint font-bold text-xs cursor-pointer flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Retry Compilation
                      </button>
                    </div>
                  )}
                </div>
              )}

              {compileLogs.length > 0 && (
                <ScrollArea className="bg-ink text-booklet font-mono-code text-xs max-h-40">
                  <div className="p-3 space-y-1">
                    {compileLogs.map((log, i) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-bright shrink-0 mt-0.5" />
                        <span>{log}</span>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </div>
          )}

          <div className="p-4 sm:p-8 border-t border-hairline bg-panel">
            <button
              type="button"
              disabled={isCompiling}
              onClick={handleCompileBank}
              className="w-full py-3 px-5 bg-magenta hover:bg-magenta-deep disabled:opacity-85 disabled:cursor-not-allowed border border-ink shadow-tack-3 active:translate-x-[1px] active:translate-y-[1px] active:shadow-press text-white font-bold text-sm flex items-center justify-center gap-2.5 cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none"
            >
              {isCompiling ? (
                <>
                  <Logo size={20} animated className="border border-white/40" />
                  <span>Compiling Question Bank ({progressPercent}%)… Please wait</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  {appendToBank
                    ? `Append +${safeQuestionCount} questions to ${appendToBank.code}`
                    : 'Create question bank'}
                </>
              )}
            </button>
            {isCompiling && (
              <p className="text-xs text-center text-muted mt-2 font-mono-code">
                Please do not close or navigate away from this tab while AI compiles your questions.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
