import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import {
  FileUp,
  FolderUp,
  FolderTree,
  Folder,
  RefreshCw,
  Sparkles,
  CheckSquare,
  Square,
  Globe,
  Layers,
  Trash2,
  Play,
  Sliders,
  AlertCircle,
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  Coins,
  Search,
  ExternalLink,
  Video,
  Eye,
  EyeOff,
  Wrench,
  Link2,
  Terminal,
  Loader2,
  ChevronDown,
  ChevronUp,
  Languages,
  Heart,
  X
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, languageInfo } from '../lib/languages';
import { Logo, waitMinLoadingDuration } from './Logo';
import {
  db,
  getDecryptedOpenRouterApiKey,
  getOrCreateSettings,
  type DifficultyLevel,
  type FormulaSheetItem,
  type OutputLanguage,
  type QuestionBankRecord,
  type QuestionRecord,
  type QuestionSourceType,
  type QuestionType,
  type ToolId,
  type WebSearchSourceItem,
  type StudentFamiliarity
} from '../db/database';
import {
  buildStratifiedBatchChunks,
  extractFilesFromDataTransfer,
  extractYouTubePlaylistUrls,
  extractYouTubeVideoIds,
  filterSupportedStudyFiles,
  parseUploadedFile,
  pickDirectoryFilesViaFileSystemAccess,
  readWebpageUrl,
  resolveYouTubePlaylist,
  slicePdfPageRange,
  type ParsedSourceMaterial,
  type StratifiedSourceInput
} from '../tools/documentIngestor';
import {
  ALL_TOOL_IDS,
  TOOL_REGISTRY,
  autoRecommendTools
} from '../tools/registry';
import { normalizeSolutionSteps } from '../lib/parametricEngine';
import { normalizeQuestionRecord, validateQuestionRecord } from '../lib/questionQuality';
import {
  DEFAULT_MODEL_ID,
  DEFAULT_SUB_AGENT_MODEL_ID,
  MODEL_CATALOG,
  estimateBankCompilationCost,
  fetchOpenRouterModelCatalog,
  formatPrice,
  normalizeOpenRouterModelId,
  type ModelPricingInfo
} from '../lib/aiPricing';
import { CustomSelect, type SelectOption } from './ui/CustomSelect';
import { ModelPicker } from './ui/ModelPicker';
import { safeFetchJson } from '../lib/utils';


/** Numbered section heading so a long configuration form reads as ordered, titled steps. */
const ConfigSection: React.FC<{ index: number; title: string; hint: string; first?: boolean }> = ({
  index,
  title,
  hint,
  first
}) => (
  <div className={`flex items-start gap-3 ${first ? '' : 'pt-6 border-t border-[#D4D4D8]'}`}>
    <span
      className="w-6 h-6 bg-[#18181B] text-white font-mono-code text-xs font-bold flex items-center justify-center shrink-0"
      aria-hidden="true"
    >
      {index}
    </span>
    <div className="min-w-0">
      <h3 className="font-serif-exam text-base font-bold text-[#18181B] leading-tight">{title}</h3>
      <p className="text-xs text-[#52525B] mt-0.5 leading-snug">{hint}</p>
    </div>
  </div>
);

/** One label style for every field in the form (sentence case, text-sm, bold, graphite, 8px mb per DESIGN.md). */
const FieldLabel: React.FC<{
  htmlFor?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ htmlFor, icon, children, className = '' }) => (
  <label
    htmlFor={htmlFor}
    className={`flex items-center gap-1.5 text-sm font-bold text-[#18181B] mb-2 ${className}`}
  >
    {icon}
    {children}
  </label>
);

interface GeneratorStudioViewProps {
  onBankCreated: (bankId: string) => void;
  onCancel: () => void;
  appendToBank?: QuestionBankRecord;
}

const QUESTION_TYPE_OPTIONS: Array<{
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
    }
  ];

// Cheap, specialised sub-agent models. `label` stays short so the trigger never truncates in a
// narrow column. Prices are NOT stored here: they come from the live OpenRouter catalog at render
// time, so the dropdown always shows what OpenRouter charges today. `note` is capability only.
const SUB_AGENT_TEXT_MODELS: Array<{ value: string; label: string; note?: string }> = [
  { value: 'google/gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', note: 'multilingual' },
  { value: 'openai/gpt-5-nano', label: 'GPT-5 Nano' },
  { value: 'qwen/qwen3-235b-a22b-2507', label: 'Qwen3 235B' },
  { value: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
  { value: 'mistralai/mistral-small-3.2-24b-instruct', label: 'Mistral Small 3.2' }
];
const SUB_AGENT_VISION_MODELS: Array<{ value: string; label: string; note?: string }> = [
  { value: 'google/gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', note: 'image + PDF' },
  { value: 'openai/gpt-4.1-nano', label: 'GPT-4.1 Nano', note: 'image' },
  { value: 'mistralai/mistral-small-3.2-24b-instruct', label: 'Mistral Small 3.2', note: 'image' }
];

/** Dropdown options with the live OpenRouter price line; the trigger shows only `label`. */
function subAgentOptions(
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
function subAgentShortName(modelId: string): string {
  const option = [...SUB_AGENT_TEXT_MODELS, ...SUB_AGENT_VISION_MODELS].find((o) => o.value === modelId);
  return option?.label ?? normalizeOpenRouterModelId(modelId);
}

function renderCliProgressBar(current: number, total: number, barLength: number = 14): string {
  const safeTotal = Math.max(1, total);
  const pct = Math.min(100, Math.round((current / safeTotal) * 100));
  const filled = Math.round((barLength * pct) / 100);
  const empty = Math.max(0, barLength - filled);
  const bar = '█'.repeat(filled) + '░'.repeat(empty);
  return `[${bar}] ${String(pct).padStart(3, ' ')}% (${current}/${safeTotal} Qs)`;
}

// OpenRouter free models: enforce 60s pacing (1 req/min limit) so free tier runs smoothly without upstream 429 errors.
const FREE_TIER_INTERVAL_SEC = 60;
const FREE_TIER_UPSTREAM_COOLDOWN_SEC = 60;

// Module-level guard: `isCompiling` state is per-mount, so re-entering /create could otherwise
// start a second concurrent compile (double-spending and interleaving IndexedDB writes).
let compileInFlight = false;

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
  const [bankTitle, setBankTitle] = useState(appendToBank?.title || '');
  const [subjectCode, setSubjectCode] = useState(appendToBank?.code || '');
  const [step1Validated, setStep1Validated] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [parsedFiles, setParsedFiles] = useState<ParsedSourceMaterial[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<QuestionType[]>([
    'parametric',
    'mcq_single',
    'numerical'
  ]);
  const [targetQuestionCount, setTargetQuestionCount] = useState<number>(
    appendToBank ? 50 : 100
  );
  const [customCountInput, setCustomCountInput] = useState<string>(
    appendToBank ? '50' : '100'
  );
  const [difficulty, setDifficulty] = useState<DifficultyLevel | 'mixed'>('mixed');
  const [outputLanguage, setOutputLanguage] = useState<OutputLanguage>(
    appendToBank?.outputLanguage || 'bilingual'
  );
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(
    appendToBank?.languages && appendToBank.languages.length > 0
      ? appendToBank.languages
      : ['my']
  );
  const [selectedModel, setSelectedModel] = useState<string>(DEFAULT_MODEL_ID);
  const [agentRoutingMode, setAgentRoutingMode] = useState<'multi_agent' | 'single_model'>(
    'multi_agent'
  );
  // Per-task sub-agent models (user-selectable). All sub-agents use the user's own OpenRouter key.
  const [translationModel, setTranslationModel] = useState<string>(DEFAULT_SUB_AGENT_MODEL_ID);
  const [researchModel, setResearchModel] = useState<string>(DEFAULT_SUB_AGENT_MODEL_ID);
  const [visionModel, setVisionModel] = useState<string>(DEFAULT_SUB_AGENT_MODEL_ID);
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
  const [customSearchQuery, setCustomSearchQuery] = useState<string>('');
  const [pastExamBlendRatio, setPastExamBlendRatio] = useState<number>(50);
  const [discoveredWebSources, setDiscoveredWebSources] = useState<WebSearchSourceItem[]>(
    appendToBank?.webSources || []
  );
  const [cachedPastExamDigest, setCachedPastExamDigest] = useState<string>('');
  const [previewResearchCostUsd, setPreviewResearchCostUsd] = useState<number>(0);
  const [hasUserKey, setHasUserKey] = useState<boolean>(true);
  const [isSearchingWeb, setIsSearchingWeb] = useState<boolean>(false);

  // Inline OpenRouter key entry — lets the student fix the missing sub-agent key without
  // abandoning the wizard (wizard state lives in component state, so leaving loses progress).
  const [inlineKeyInput, setInlineKeyInput] = useState('');
  const [inlineKeyState, setInlineKeyState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  // YouTube Lecture Transcripts state (auto-extracted from HTML/files or added directly)
  const [youtubeTranscripts, setYoutubeTranscripts] = useState<
    Array<{
      videoId: string;
      url: string;
      title: string;
      author: string;
      language: string;
      charCount: number;
      fullTranscript: string;
      segments: Array<{ startSec: number; timestamp: string; text: string }>;
      detectedFrom?: string;
    }>
  >([]);
  const [youtubeUrlInput, setYoutubeUrlInput] = useState<string>('');
  const [isTranscribingYt, setIsTranscribingYt] = useState<boolean>(false);
  const [ytProgress, setYtProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [expandedYtIds, setExpandedYtIds] = useState<Record<string, boolean>>({});

  // Direct Webpage & Syllabus Reader tool state
  const [webpageUrlInput, setWebpageUrlInput] = useState<string>('');
  const [isReadingWebpage, setIsReadingWebpage] = useState<boolean>(false);

  // Modular AI Toolbelt Orchestration state (src/tools/registry.ts)
  const [toolOrchestrationMode, setToolOrchestrationMode] = useState<'auto' | 'manual'>('auto');
  const [enabledTools, setEnabledTools] = useState<ToolId[]>(
    appendToBank?.enabledTools || ALL_TOOL_IDS
  );

  // Optional Learner Persona & Tutor Q Personalization
  const [studentFamiliarity, setStudentFamiliarity] = useState<StudentFamiliarity | undefined>(
    appendToBank?.studentFamiliarity
  );
  const [studentHobby, setStudentHobby] = useState<string>(
    appendToBank?.studentHobby || ''
  );

  const folderInputRef = useRef<HTMLInputElement>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [parsingProgress, setParsingProgress] = useState<{
    current: number;
    total: number;
    currentFileName: string;
  } | null>(null);
  const [isCompiling, setIsCompiling] = useState(false);
  const [compileLogs, setCompileLogs] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const compileCancelledRef = useRef(false);

  // Unmount cleanup: flag any in-flight compile loop so it stops issuing paid batch calls.
  // The setup reset keeps the flag usable across StrictMode's dev remount simulation.
  useEffect(() => {
    compileCancelledRef.current = false;
    return () => {
      compileCancelledRef.current = true;
    };
  }, []);

  const cancelCompile = useCallback(() => {
    compileCancelledRef.current = true;
  }, []);

  interface CompileProgressState {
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

  const [compileProgress, setCompileProgress] = useState<CompileProgressState>({
    stage: 'idle',
    currentBatch: 0,
    totalBatches: 1,
    generatedCount: 0,
    targetCount: 100,
    coveredSourcesCount: 0,
    totalSegmentsCount: 0,
    discoveredWebSourcesCount: 0,
    statusMessage: ''
  });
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
      if (!appendToBank) {
        setOutputLanguage(s.defaultOutputLanguage);
      }
      if (s.preferredModel) {
        setSelectedModel(s.preferredModel);
      }
    });
    fetchOpenRouterModelCatalog().then(setModelCatalog);
  }, []);

  const totalSourceChars =
    pastedText.trim().length +
    parsedFiles
      .filter((f) => f.fileType !== 'image')
      .reduce((acc, f) => acc + f.charCount, 0) +
    youtubeTranscripts.reduce((acc, yt) => acc + yt.charCount, 0);
  const totalImages = parsedFiles.filter((f) => f.fileType === 'image').length;
  const safeQuestionCount = Math.max(
    minAllowedQuestions,
    targetQuestionCount || 100
  );

  const finalTitle =
    bankTitle.trim() ||
    customSearchQuery.trim() ||
    'Custom Course Final Question Bank';

  const step1Status: 'done' | 'active' | 'pending' =
    compileProgress.stage === 'balancing'
      ? 'active'
      : ['generating', 'saving', 'done'].includes(compileProgress.stage)
        ? 'done'
        : 'pending';

  const step2Status: 'done' | 'active' | 'pending' = !enableWebSearch
    ? 'done'
    : compileProgress.stage === 'researching'
      ? 'active'
      : ['balancing', 'generating', 'saving', 'done'].includes(compileProgress.stage)
        ? 'done'
        : 'pending';

  const step3Status: 'done' | 'active' | 'pending' =
    compileProgress.stage === 'generating'
      ? 'active'
      : ['saving', 'done'].includes(compileProgress.stage)
        ? 'done'
        : 'pending';

  const step4Status: 'done' | 'active' | 'pending' =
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
          ? ((compileProgress.currentBatch - 1) / compileProgress.totalBatches) * (80 / compileProgress.totalBatches)
          : 0;
      return Math.min(95, Math.max(15, Math.round(14 + questionPortion + batchPortion)));
    }
    return 0;
  })();

  const getStep1Description = () => {
    if (step1Status === 'done') {
      const sourceCount =
        compileProgress.coveredSourcesCount ||
        parsedFiles.length ||
        (youtubeTranscripts.length > 0 ? youtubeTranscripts.length : 0) ||
        (pastedText.trim() ? 1 : 0);
      const segmentCount = compileProgress.totalSegmentsCount
        ? `${compileProgress.totalSegmentsCount.toLocaleString()} segments`
        : 'all segments';
      return `Balanced ${sourceCount > 0 ? `${sourceCount} source(s)` : 'course material'} (${segmentCount}) evenly across ${compileProgress.totalBatches} compilation batch(es).`;
    }
    return 'Analyzing uploaded files, textbooks, and lecture transcripts across all batches to ensure balanced syllabus coverage...';
  };

  const getStep2Description = () => {
    if (!enableWebSearch) {
      return 'Web search disabled. Generating exam questions directly from your uploaded course notes and documents.';
    }
    if (step2Status === 'done') {
      const count = compileProgress.discoveredWebSourcesCount || discoveredWebSources.length;
      return `Discovered ${count} online past-exam reference(s). Integrated problem patterns and syllabus benchmarks.`;
    }
    return 'Searching university exam archives and past paper problem banks online to match authentic test formats...';
  };

  const getStep3Description = () => {
    if (step3Status === 'done') {
      return `All ${compileProgress.generatedCount} questions verified with step-by-step logic, formula cheat sheets, and diagrams.`;
    }
    if (step3Status === 'active') {
      return `Compiling Batch ${compileProgress.currentBatch} of ${compileProgress.totalBatches} via ${normalizeOpenRouterModelId(selectedModel)} (${compileProgress.generatedCount} / ${safeQuestionCount} questions ready)...`;
    }
    return `Synthesizing ${safeQuestionCount} exam-level questions with step-by-step verified derivations and pedagogical tools.`;
  };

  const getStep4Description = () => {
    if (step4Status === 'done') {
      return 'All questions, formulas, and references saved to local browser storage (IndexedDB). Ready for 100% offline practice.';
    }
    return 'Compiling questions, formula cheat sheets, and offline assets into local browser storage...';
  };

  const handleUpdatePdfPageRange = (
    fileId: string,
    startPage: number,
    endPage: number
  ) => {
    setParsedFiles((prev) =>
      prev.map((f) => (f.id === fileId ? slicePdfPageRange(f, startPage, endPage) : f))
    );
  };

  const transcribeYouTubeVideoIds = async (
    videoInputs: string[],
    detectedFromLabel?: string
  ) => {
    const existingIds = new Set(youtubeTranscripts.map((y) => y.videoId));
    const uniqueQueue = Array.from(new Set(videoInputs)).filter(
      (v) => !existingIds.has(v)
    );
    if (uniqueQueue.length === 0) return;

    setIsTranscribingYt(true);
    setYtProgress({ done: 0, total: uniqueQueue.length });
    try {
      const concurrency = 4;
      let completedCount = 0;

      for (let i = 0; i < uniqueQueue.length; i += concurrency) {
        const batch = uniqueQueue.slice(i, i + concurrency);
        await Promise.allSettled(
          batch.map(async (videoInput) => {
            const { ok, data, error } = await safeFetchJson<any>('/api/youtube-transcript', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ videoInput })
            });
            completedCount += 1;
            setYtProgress({ done: completedCount, total: uniqueQueue.length });
            if (!ok) {
              throw new Error(
                error || `Failed to transcribe YouTube video (${videoInput}).`
              );
            }
            setYoutubeTranscripts((prev) => {
              if (prev.some((item) => item.videoId === data.videoId)) return prev;
              return [
                ...prev,
                {
                  videoId: data.videoId,
                  url: data.url,
                  title: data.title,
                  author: data.author,
                  language: data.language,
                  charCount: data.charCount || 0,
                  fullTranscript: data.fullTranscript || '',
                  segments: Array.isArray(data.segments) ? data.segments : [],
                  detectedFrom: detectedFromLabel
                }
              ];
            });
          })
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to transcribe YouTube lecture video.'
      );
    } finally {
      setIsTranscribingYt(false);
      setYtProgress(null);
    }
  };

  const handleAddYouTubeUrl = async () => {
    const raw = youtubeUrlInput.trim();
    if (!raw) return;
    setErrorMsg(null);

    // 1. Check if the input contains any YouTube Playlist URLs (?list=PL...)
    const playlistUrls = extractYouTubePlaylistUrls(raw);
    const collectedIds = new Set<string>(extractYouTubeVideoIds(raw));

    if (playlistUrls.length > 0) {
      setIsTranscribingYt(true);
      try {
        for (const plUrl of playlistUrls) {
          const plData = await resolveYouTubePlaylist(plUrl);
          for (const vid of plData.videoIds) {
            collectedIds.add(vid);
          }
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Failed to resolve YouTube playlist.'
        );
      } finally {
        setIsTranscribingYt(false);
      }
    }

    const targets =
      collectedIds.size > 0
        ? Array.from(collectedIds)
        : raw
          .split(/[\s,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);

    await transcribeYouTubeVideoIds(
      targets,
      playlistUrls.length > 0 ? 'YouTube Lecture Playlist' : 'Direct YouTube Link'
    );
    setYoutubeUrlInput('');
  };

  const handleScanPastedForYouTube = async () => {
    const ids = extractYouTubeVideoIds(pastedText);
    if (ids.length === 0) {
      setErrorMsg('No YouTube video links were found in the pasted notes.');
      return;
    }
    setErrorMsg(null);
    await transcribeYouTubeVideoIds(ids, 'Pasted Notes');
  };

  const handleReadWebpageUrl = async () => {
    const rawUrl = webpageUrlInput.trim();
    if (!rawUrl) return;
    setErrorMsg(null);
    setIsReadingWebpage(true);
    try {
      const res = await readWebpageUrl(rawUrl);
      const item: ParsedSourceMaterial = {
        id: `web-${Date.now()}`,
        fileName: `${res.title} (${res.url})`,
        fileType: 'html',
        extractedText: res.extractedText,
        charCount: res.charCount,
        youtubeVideoIds: res.youtubeVideoIds
      };
      setParsedFiles((prev) => [...prev, item]);
      if (!bankTitle.trim() && res.title) {
        setBankTitle(`${res.title} — Final Exam Bank`);
      }
      setWebpageUrlInput('');
      if (res.youtubeVideoIds && res.youtubeVideoIds.length > 0) {
        await transcribeYouTubeVideoIds(res.youtubeVideoIds, res.title);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to extract content from webpage URL.'
      );
    } finally {
      setIsReadingWebpage(false);
    }
  };

  const toggleToolId = (toolId: ToolId) => {
    setToolOrchestrationMode('manual');
    setEnabledTools((prev) => {
      const next = prev.includes(toolId)
        ? prev.filter((id) => id !== toolId)
        : [...prev, toolId];
      if (toolId === 'web_search') {
        setEnableWebSearch(next.includes('web_search'));
      }
      return next.length > 0 ? next : [toolId];
    });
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

  const costEstimate = estimateBankCompilationCost({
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
    hasTranslations: outputLanguage !== 'en',
    enableWebSearch,
    catalog: modelCatalog
  });

  const handlePreviewWebSearch = async () => {
    setErrorMsg(null);
    setIsSearchingWeb(true);
    try {
      const decryptedApiKey = await getDecryptedOpenRouterApiKey();
      const combinedText = [
        pastedText.trim(),
        ...parsedFiles.filter((f) => f.fileType !== 'image').map((f) => f.extractedText)
      ]
        .filter(Boolean)
        .join('\n\n');

      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (decryptedApiKey) {
        headers['X-OpenRouter-Key'] = decryptedApiKey;
      }

      const { ok, data, error } = await safeFetchJson<any>('/api/research-past-exams', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          subjectCode: subjectCode.trim() || 'EXAM',
          subjectTitle: bankTitle.trim() || customSearchQuery.trim() || 'University Course Exam',
          sampleText: combinedText.slice(0, 2500),
          customSearchQuery: customSearchQuery.trim(),
          agentRoutingMode,
          model: agentRoutingMode === 'multi_agent' ? researchModel : selectedModel
        })
      });

      if (!ok) {
        throw new Error(error || 'Failed to search online past exam references.');
      }

      const sources: WebSearchSourceItem[] = Array.isArray(data.sources) ? data.sources : [];
      setDiscoveredWebSources(sources);
      setCachedPastExamDigest(typeof data.digest === 'string' ? data.digest : '');
      setPreviewResearchCostUsd(Number(data.costUsd) || 0);

      if (!bankTitle.trim() && customSearchQuery.trim()) {
        const firstSourceTitle = sources[0]?.title?.split('—')[0]?.trim();
        setBankTitle(
          firstSourceTitle && firstSourceTitle.length > 5
            ? `${firstSourceTitle} — Final Exam Bank`
            : `${customSearchQuery.trim()} — Final Exam Bank`
        );
      }
      if (!subjectCode.trim() && customSearchQuery.trim()) {
        const codeMatch = customSearchQuery.match(/\b([A-Za-z]{2,5})\s*[-_]?\s*(\d{3,4}[A-Za-z]?)\b/);
        if (codeMatch) {
          setSubjectCode(`${codeMatch[1].toUpperCase()}-${codeMatch[2].toUpperCase()}`);
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Online past exam search failed.'
      );
    } finally {
      setIsSearchingWeb(false);
    }
  };

  const toggleQuestionType = (t: QuestionType) => {
    setSelectedTypes((prev) => {
      if (prev.includes(t)) {
        return prev.length > 1 ? prev.filter((item) => item !== t) : prev;
      }
      return [...prev, t];
    });
  };

  const processSelectedFiles = async (
    rawFiles: File[] | FileList,
    sourceFolderName?: string
  ) => {
    const supportedFiles = filterSupportedStudyFiles(rawFiles);
    if (supportedFiles.length === 0) {
      setErrorMsg(
        'No supported study files (.pdf, .docx, .html, .md, .txt, .tex, images) found in the selected folder/files.'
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
          (file as any).customRelativePath ||
          file.webkitRelativePath ||
          file.name;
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
            (parsed.youtubeVideoIds && parsed.youtubeVideoIds.length > 0)
          ) {
            successCount++;
            setParsedFiles((prev) => {
              const fileKey = parsed.relativePath || parsed.fileName;
              if (
                prev.some(
                  (p) => (p.relativePath || p.fileName) === fileKey
                )
              ) {
                return prev;
              }
              return [...prev, parsed];
            });
          }
          if (parsed.youtubeVideoIds && parsed.youtubeVideoIds.length > 0) {
            detectedYtMap.push({
              ids: parsed.youtubeVideoIds,
              fileName: parsed.relativePath || parsed.fileName
            });
          }
        } catch (fileErr) {
          console.warn(`[Ingest] Skipping unreadable file ${displayLabel}:`, fileErr);
        }
      }

      if (successCount === 0) {
        setErrorMsg('Could not extract readable text or content from the selected files.');
      }

      // Automatically infer course code if still empty
      if (!subjectCode.trim() && sourceFolderName) {
        const codeMatch = sourceFolderName.match(
          /\b([A-Za-z]{2,5})[-_\s]+(\d{3,4}(?:[-_]\d{1,2})?)\b/
        );
        if (codeMatch) {
          setSubjectCode(`${codeMatch[1].toUpperCase()} ${codeMatch[2].replace('_', '-')}`);
        }
      }

      if (!bankTitle.trim()) {
        if (sourceFolderName) {
          const cleanTitle = sourceFolderName
            .replace(/[_-]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          setBankTitle(`${cleanTitle} — Final Exam Bank`);
        } else if (supportedFiles[0]) {
          const rel =
            (supportedFiles[0] as any).customRelativePath ||
            supportedFiles[0].webkitRelativePath ||
            '';
          const topFolder = rel.includes('/') ? rel.split('/')[0] : '';
          if (topFolder) {
            setBankTitle(`${topFolder.replace(/[_-]+/g, ' ')} — Final Exam Bank`);
          } else {
            const cleanName = supportedFiles[0].name.replace(/\.[^.]+$/, '');
            setBankTitle(`${cleanName} — Final Exam Bank`);
          }
        }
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
        err instanceof Error
          ? err.message
          : 'Failed to parse one or more uploaded files.'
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
        const extractedFiles = await extractFilesFromDataTransfer(
          e.dataTransfer.items
        );
        const firstRel =
          (extractedFiles[0] as any)?.customRelativePath ||
          extractedFiles[0]?.webkitRelativePath ||
          '';
        const folderName = firstRel.includes('/') ? firstRel.split('/')[0] : '';
        await processSelectedFiles(extractedFiles, folderName);
      } catch (err) {
        setErrorMsg('Failed to read dropped folder or files.');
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

    const finalTitle = appendToBank
      ? appendToBank.title
      : bankTitle.trim();
    const finalSubjectCode = appendToBank
      ? appendToBank.code
      : subjectCode.trim().toUpperCase();
    if (compileInFlight) {
      setErrorMsg('A compilation is already running in another tab or view — reload that page to stop it first.');
      return;
    }
    compileInFlight = true;
    // Reset from any earlier cancelled run on this mount (navigation is skipped on cancel,
    // so the user can legitimately start a fresh compile afterwards).
    compileCancelledRef.current = false;
    const compileStartedAt = Date.now();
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

      let totalCostUsd = 0;
      // Phase 1: "Search Once, Compile Batches" Online Past Exam Research Pass
      let activePastExamDigest = cachedPastExamDigest;
      let activeWebSources: WebSearchSourceItem[] = discoveredWebSources;

      if (enableWebSearch) {
        if (activePastExamDigest && activeWebSources.length > 0) {
          totalCostUsd += previewResearchCostUsd;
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
            const { ok, data: researchData } = await safeFetchJson<any>('/api/research-past-exams', {
              method: 'POST',
              headers,
              body: JSON.stringify({
                subjectCode: finalSubjectCode,
                subjectTitle: finalTitle,
                sampleText: combinedText.slice(0, 2500),
                customSearchQuery: customSearchQuery.trim(),
                agentRoutingMode,
                model: agentRoutingMode === 'multi_agent' ? researchModel : selectedModel
              })
            });
            if (ok && researchData) {
              totalCostUsd += Number(researchData.costUsd) || 0;
              activePastExamDigest = researchData.digest || '';
              activeWebSources = Array.isArray(researchData.sources)
                ? researchData.sources
                : [];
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
        statusMessage: 'Stratifying and balancing all course files and lectures evenly across batches...'
      }));

      // Build Stratified Full-Syllabus Chunks across all uploaded textbooks, documents, notes, and YouTube lectures
      const stratifiedInputs: StratifiedSourceInput[] = [
        ...parsedFiles
          .filter((f) => f.fileType !== 'image' && f.extractedText.trim())
          .map((f) => ({
            label:
              f.fileType === 'pdf' && f.selectedPageRange
                ? `${f.relativePath || f.fileName} (pp. ${f.selectedPageRange[0]}–${f.selectedPageRange[1]})`
                : (f.relativePath || f.fileName),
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

      const stratified = buildStratifiedBatchChunks(
        stratifiedInputs,
        totalBatches,
        4800
      );

      const rawChunks =
        stratified.batchChunks.length > 0
          ? stratified.batchChunks
          : [activePastExamDigest || `${finalTitle} ${customSearchQuery}`.trim()];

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
      const baseSerialOffset = existingBankQuestions.length;
      let compiledQuestions: QuestionRecord[] = [];
      let compiledFormulaSheet: FormulaSheetItem[] = [];
      let usedSourceLabel = 'openrouter';

      const existingSyllabusFallback =
        appendToBank && existingBankQuestions.length > 0
          ? `Course: ${finalTitle} (${finalSubjectCode})\nCovered Topics: ${Array.from(
            new Set(existingBankQuestions.map((q) => q.topic))
          ).join(', ')}\nExisting Formulas: ${(appendToBank.formulaSheet || [])
            .map((f) => `${f.name}: ${f.latex}`)
            .join('; ')}\nGenerate new, distinct problems that do NOT duplicate these existing stems:\n${existingBankQuestions
              .slice(-15)
              .map((q, idx) => `${idx + 1}. ${q.questionText.slice(0, 100)}`)
              .join('\n')}`
          : '';

      const effectiveChunks =
        stratified.batchChunks.length > 0
          ? stratified.batchChunks
          : [
            [
              activePastExamDigest,
              existingSyllabusFallback,
              `${finalTitle} ${customSearchQuery}`.trim()
            ]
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

      // Track seen question stems to prevent duplicates across batches or existing bank items
      const normalizeStemKey = (text: string) =>
        text
          .toLowerCase()
          .replace(/\s+/g, ' ')
          .trim();
      const seenStemKeys = new Set<string>(
        existingBankQuestions.map((q) => normalizeStemKey(q.questionText))
      );

      const maxAllowedBatches = Math.max(totalBatches + 4, Math.ceil(totalBatches * 2));
      let consecutiveBatchFailures = 0;
      let repairedCount = 0;
      let droppedCount = 0;
      let rawGeneratedTotal = 0;

      for (let i = 0; i < maxAllowedBatches && compiledQuestions.length < safeQuestionCount; i++) {
        if (compileCancelledRef.current) break;
        const remainingNeeded = safeQuestionCount - compiledQuestions.length;
        const currentBatchCount = Math.min(batchSize, remainingNeeded);
        if (currentBatchCount <= 0) break;

        const dynamicTotalBatches = Math.max(
          totalBatches,
          i + Math.ceil(remainingNeeded / batchSize)
        );
        const isTopUpBatch = i >= totalBatches;

        const chunkForBatch = effectiveChunks[i % effectiveChunks.length];
        const normalizedModel = normalizeOpenRouterModelId(selectedModel);
        const isFreeModel = normalizedModel.endsWith(':free');

        // Free models: pace requests to stay under OpenRouter's 1 req/min limit (selected model always respected)
        if (i > 0 && isFreeModel) {
          for (let remaining = FREE_TIER_INTERVAL_SEC; remaining > 0; remaining--) {
            setCompileProgress((prev) => ({
              ...prev,
              totalBatches: dynamicTotalBatches,
              statusMessage: `Free tier pacing (OpenRouter 1 req/min limit). Next batch (${i + 1}/${dynamicTotalBatches}) in ${remaining}s...`
            }));
            await new Promise((resolve) => setTimeout(resolve, 1000));
            if (compileCancelledRef.current) break;
          }
          if (compileCancelledRef.current) break;
        }

        const currentQCount = compiledQuestions.length;
        const cliPrefix = renderCliProgressBar(currentQCount, safeQuestionCount, 14);

        setCompileLogs((prev) => [
          ...prev,
          `${cliPrefix} • Compiling ${isTopUpBatch ? `Replenishment Batch ${i + 1}` : `Batch ${i + 1}/${dynamicTotalBatches}`} (${currentBatchCount} questions${enableWebSearch ? ` • ${pastExamBlendRatio}% Past Paper Blend` : ''}) via ${normalizedModel}...`
        ]);

        setCompileProgress((prev) => ({
          ...prev,
          stage: 'generating',
          currentBatch: i + 1,
          totalBatches: dynamicTotalBatches,
          statusMessage: `Compiling Batch ${i + 1}/${dynamicTotalBatches} (${currentBatchCount} questions needed to reach ${safeQuestionCount}) via ${normalizedModel}...`
        }));

        let batchData: any = null;
        let lastBatchErr = '';

        for (let attempt = 1; attempt <= 3; attempt++) {
          if (compileCancelledRef.current) break;
          const { ok, status, data, error } = await safeFetchJson<any>('/api/generate-questions', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              chunkText: chunkForBatch,
              images: i === 0 ? imageAttachments : [],
              questionTypes: selectedTypes,
              count: currentBatchCount,
              difficulty,
              outputLanguage,
              languages:
                outputLanguage === 'en'
                  ? []
                  : selectedLanguages
                    .map((c) => {
                      const info = languageInfo(c);
                      return info ? { code: info.code, name: info.name } : null;
                    })
                    .filter(Boolean),
              subjectTitle: finalTitle,
              model: normalizedModel,
              agentRoutingMode,
              subAgentModels: { translation: translationModel, vision: visionModel, research: researchModel },
              enableWebSearch,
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
            setCompileLogs((prev) => [
              ...prev,
              `⚠️ Upstream rate limit on ${normalizedModel}. Cooling down for ${cooldownSec}s before retrying Batch ${i + 1}/${dynamicTotalBatches} (attempt ${attempt + 1}/3)...`
            ]);
            setCompileProgress((prev) => ({
              ...prev,
              statusMessage: `Rate limit cooldown (${cooldownSec}s) — retrying Batch ${i + 1}/${dynamicTotalBatches}...`
            }));
            // Sleep in 1s slices so a cancel during cooldown takes effect quickly.
            for (let cooldownRemaining = cooldownSec; cooldownRemaining > 0; cooldownRemaining--) {
              await new Promise((r) => setTimeout(r, 1000));
              if (compileCancelledRef.current) break;
            }
            if (compileCancelledRef.current) break;
            continue;
          }

          lastBatchErr = error || `Batch ${i + 1} failed to compile.`;
          break;
        }

        if (compileCancelledRef.current) break;

        if (!batchData) {
          consecutiveBatchFailures++;
          // If one batch failed transiently and we still have batches left, continue to next batch chunk
          if (consecutiveBatchFailures < 2 && i + 1 < maxAllowedBatches) {
            setCompileLogs((prev) => [
              ...prev,
              `⚠️ Notice: Batch ${i + 1} encountered an error (${lastBatchErr.replace(/^OpenRouter API error \(\d+\): /i, '')}). Continuing with next batch to reach ${safeQuestionCount} questions...`
            ]);
            continue;
          }

          // Graceful Partial-Save if multiple consecutive batches fail
          if (compiledQuestions.length > 0) {
            setCompileLogs((prev) => [
              ...prev,
              `⚠️ Notice: Batch ${i + 1}/${dynamicTotalBatches} returned no questions (${lastBatchErr.replace(/^OpenRouter API error \(\d+\): /i, '')}). Gracefully saving ${compiledQuestions.length} verified questions generated from earlier batches.`
            ]);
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
            lastBatchErr.includes('429') ||
            lastBatchErr.toLowerCase().includes('rate-limit') ||
            lastBatchErr.toLowerCase().includes('rate limit')
          ) {
            throw new Error(
              `OpenRouter Rate Limit (429): Upstream provider for '${normalizedModel}' is temporarily rate-limited. Switch to 'Google: Gemini 2.5 Flash Lite' or 'Google: Gemini 2.0 Flash' (which costs ~$0.01 with zero rate limits), or add your free Google AI Studio key at openrouter.ai/settings/integrations.`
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

        for (let idx = 0; idx < rawList.length; idx++) {
          if (compiledQuestions.length >= safeQuestionCount) break;

          const raw = rawList[idx];
          const rawSourceType: QuestionSourceType | undefined =
            raw.sourceType === 'past_exam_web' ||
              raw.sourceType === 'hybrid' ||
              raw.sourceType === 'notes'
              ? raw.sourceType
              : enableWebSearch && idx % 2 === 0
                ? 'past_exam_web'
                : 'notes';

          const fallbackWebRef =
            enableWebSearch && activeWebSources.length > 0
              ? activeWebSources[idx % activeWebSources.length]
              : undefined;

          const resolvedSourceRef =
            raw.sourceReference && raw.sourceReference.title
              ? {
                title: String(raw.sourceReference.title),
                url: raw.sourceReference.url
                  ? String(raw.sourceReference.url)
                  : fallbackWebRef?.url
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

          let resolvedPrompt = typeof rawPrompt === 'string'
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
            diagramSpec: raw.diagramSpec,
            playgroundSpec: raw.playgroundSpec,
            eli5Spec: raw.eli5Spec,
            socraticHints: raw.socraticHints,
            distractorAnalysis: Array.isArray(raw.distractorAnalysis) ? raw.distractorAnalysis : undefined,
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
          const norm = normalizeQuestionRecord(candidateQuestion, bankId);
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

        setCompileLogs((prev) => [
          ...prev,
          `${updatedCliPrefix} • ✓ Batch ${i + 1} verified ${batchAcceptedCount} healthy questions (${compiledQuestions.length}/${safeQuestionCount} total).`
        ]);

        setCompileProgress((prev) => ({
          ...prev,
          generatedCount: compiledQuestions.length,
          statusMessage: `Batch ${i + 1}/${dynamicTotalBatches} complete (${compiledQuestions.length}/${safeQuestionCount} questions verified).`
        }));
      }

      if (compileCancelledRef.current) {
        setCompileLogs((prev) => [
          ...prev,
          'Compile cancelled — nothing was charged for remaining batches.'
        ]);
      }

      setCompileLogs((prev) => [
        ...prev,
        `[Quality Guard] Validated ${rawGeneratedTotal} raw items (${repairedCount} auto-repaired, ${droppedCount} dropped). Final healthy pool: ${compiledQuestions.length}/${safeQuestionCount} questions.`
      ]);

      if (compiledQuestions.length === 0) {
        if (compileCancelledRef.current) {
          setCompileProgress((prev) => ({
            ...prev,
            stage: 'idle',
            statusMessage: 'Compile cancelled before any questions were generated.'
          }));
          return;
        }
        throw new Error('No usable questions could be compiled from the selected materials. Please try a different model or adjust your study materials.');
      }

      const parametricTotal = compiledQuestions.filter((q) => q.type === 'parametric').length;
      const pastExamTotal = compiledQuestions.filter(
        (q) => q.sourceType === 'past_exam_web' || q.sourceType === 'hybrid'
      ).length;

      const mergedWebSources = [
        ...(appendToBank?.webSources || []),
        ...activeWebSources
      ].filter(
        (item, index, self) =>
          item.url && self.findIndex((other) => other.url === item.url) === index
      );

      const mergedFormulaSheet = [
        ...(appendToBank?.formulaSheet || []),
        ...compiledFormulaSheet
      ].filter(
        (item, index, self) =>
          item.name && self.findIndex((other) => other.name === item.name) === index
      );

      const newSourceLabel =
        [
          parsedFiles.map((f) => f.relativePath || f.fileName).join(', '),
          youtubeTranscripts.length > 0 ? `${youtubeTranscripts.length} YouTube Lectures` : '',
          enableWebSearch ? `Online Past Papers (${activeWebSources.length} refs)` : ''
        ]
          .filter(Boolean)
          .join(' + ') || 'Direct Lecture & Quiz Paste';

      const newBank: QuestionBankRecord = appendToBank
        ? {
          ...appendToBank,
          code: (subjectCode || appendToBank.code).toUpperCase(),
          title: finalTitle,
          outputLanguage,
          languages:
            outputLanguage === 'en'
              ? []
              : Array.from(new Set([...(appendToBank.languages || []), ...selectedLanguages])),
          sourceSummary: `${appendToBank.sourceSummary} + ${newSourceLabel}`,
          questionCount: baseSerialOffset + compiledQuestions.length,
          parametricCount: (appendToBank.parametricCount || 0) + parametricTotal,
          webSearchEnabled: Boolean(appendToBank.webSearchEnabled || enableWebSearch),
          webSources: mergedWebSources,
          enabledTools: activeToolsForRun,
          formulaSheet: mergedFormulaSheet,
          estimatedCostUsd: (appendToBank.estimatedCostUsd || 0) + costEstimate.totalCostUsd,
          actualCostUsd: (appendToBank.actualCostUsd || 0) + totalCostUsd,
          studentFamiliarity,
          studentHobby: studentHobby.trim() || undefined,
          updatedAt: Date.now()
        }
        : {
          id: bankId,
          code: finalSubjectCode,
          title: finalTitle,
          subject: finalSubjectCode,
          description: `Compiled from ${parsedFiles.length} file(s), ${youtubeTranscripts.length} YouTube lecture(s), ${combinedText.length.toLocaleString()} chars${enableWebSearch ? `, and ${activeWebSources.length} online past-exam source(s)` : ''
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

      setCompileProgress((prev) => ({
        ...prev,
        stage: 'saving',
        statusMessage: `Saving ${compiledQuestions.length} questions, formulas & offline assets to local database...`
      }));

      await db.transaction('rw', db.questionBanks, db.questions, async () => {
        await db.questionBanks.put(newBank);
        await db.questions.bulkPut(compiledQuestions);
      });

      await waitMinLoadingDuration(compileStartedAt);

      // Cancelled mid-loop: the questions already paid for were persisted by the single
      // atomic write above, but we skip the bank-creation navigation side effect.
      if (compileCancelledRef.current) {
        const cancelledCliPrefix = renderCliProgressBar(compiledQuestions.length, safeQuestionCount, 14);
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

      setTimeout(() => {
        onBankCreated(bankId);
      }, 700);
    } catch (err) {
      await waitMinLoadingDuration(compileStartedAt);
      setErrorMsg(err instanceof Error ? err.message : 'Batch generation failed.');
      setCompileProgress((prev) => ({ ...prev, stage: 'idle' }));
    } finally {
      compileInFlight = false;
      setIsCompiling(false);
    }
  };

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
      (enableWebSearch && Boolean(bankTitle.trim() || customSearchQuery.trim()));

    if (!hasMaterials) {
      setErrorMsg('Please add study materials: upload a document or folder, paste notes, or enable online search.');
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
              ? onCancel
              : () => setStep(1)
        }
        className={`min-h-11 sm:min-h-0 inline-flex items-center px-3 py-1.5 bg-white border shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold cursor-pointer transition-all ${isCompiling
          ? 'border-[#BE185D] text-[#BE185D] hover:bg-[#FDF2F8]'
          : 'border-[#18181B] text-[#18181B] hover:bg-[#FDF2F8]'
          }`}
      >
        {isCompiling ? (
          <span className="inline-flex items-center gap-1.5">
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            Cancel compile
          </span>
        ) : (
          <span>← {step === 1 ? 'Cancel' : 'Back to materials'}</span>
        )}
      </button>
      <div className="border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white">
        <div className="px-4 sm:px-5 py-3.5 bg-[#18181B] text-[#F4F4F6] flex items-start sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <span
              className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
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
          <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-[#BE185D] text-white shrink-0 mt-0.5 sm:mt-0">
            STEP {step} OF 2
          </span>
        </div>
        {/* Left Column: Source Material Ingestion (7 cols) */}
        <div className={`${step === 1 ? 'flex' : 'hidden'} flex-col justify-between`}>
          <div className="p-4 sm:p-8 space-y-6 sm:space-y-8">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-5 sm:pb-6 border-b border-[#D4D4D8]">
              <div>
                <p className="text-sm text-[#3F3F46]">
                  {appendToBank
                    ? `Step 1 of 2. Upload additional unit files, textbook chapters, or YouTube playlists to append to your existing ${appendToBank.questionCount} questions.`
                    : 'Step 1 of 2. Upload multiple textbooks, unit docs, HTML pages, or YouTube playlists.'}
                </p>
                <p className="text-xs text-[#52525B] mt-1">
                  Every source below is optional — use any one of them, or several together.
                </p>
              </div>
              {!appendToBank && (
                <button
                  type="button"
                  onClick={loadSampleMaterial}
                  className="text-sm text-[#BE185D] underline underline-offset-2 cursor-pointer"
                >
                  Use sample notes
                </button>
              )}
            </div>

            {appendToBank && (
              <div className="p-3.5 bg-[#FFFBEB] border border-[#B45309] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-[#18181B]">
                    New questions will be added directly to <strong>{appendToBank.code}</strong> (currently {appendToBank.questionCount} questions).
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
                    className="block text-sm font-bold text-[#18181B] mb-2"
                  >
                    Course code <span className="text-[#B91C1C]">*</span>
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
                    className={`w-full px-3.5 py-2.5 bg-white border font-mono-code text-sm font-bold text-[#18181B] transition-colors ${step1Validated && !subjectCode.trim()
                      ? 'border-[#B91C1C] bg-[#FEF2F2]'
                      : 'border-[#18181B]'
                      }`}
                  />
                  {step1Validated && !subjectCode.trim() && (
                    <p className="text-xs font-semibold text-[#B91C1C] mt-1">
                      Course code is required
                    </p>
                  )}
                </div>
                <div className="sm:col-span-3">
                  <label
                    htmlFor="bank-title-input"
                    className="block text-sm font-bold text-[#18181B] mb-2"
                  >
                    Title <span className="text-[#B91C1C]">*</span>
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
                    className={`w-full px-3.5 py-2.5 bg-white border text-sm font-semibold text-[#18181B] transition-colors ${step1Validated && !bankTitle.trim()
                      ? 'border-[#B91C1C] bg-[#FEF2F2]'
                      : 'border-[#18181B]'
                      }`}
                  />
                  {step1Validated && !bankTitle.trim() && (
                    <p className="text-xs font-semibold text-[#B91C1C] mt-1">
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
                className={`p-6 sm:p-8 border-2 border-dashed transition-all text-center ${isDragging
                  ? 'border-[#BE185D] bg-[#FDF2F8]'
                  : 'border-[#18181B] bg-[#F4F4F6] hover:bg-[#FDF2F8]/40'
                  }`}
              >
                <div className="flex justify-center items-center gap-2 mb-2">
                  <FolderUp className="w-8 h-8 text-[#BE185D]" />
                  <FileUp className="w-6 h-6 text-[#18181B]" />
                </div>
                <span className="font-bold text-sm sm:text-base text-[#18181B] block">
                  {isDragging
                    ? 'Drop folder or files here to upload'
                    : 'Drag & drop study folder or files here'}
                </span>
                <p className="text-sm text-[#52525B] leading-relaxed mt-1.5 max-w-md mx-auto">
                  Add a whole course folder, or single files. PDF, Word, HTML, Markdown, text and images are read automatically.
                </p>

                {/* Parsing status banner */}
                {isParsing && (
                  <div className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 bg-[#FFFBEB] border border-[#B45309] text-xs font-mono-code text-[#B45309]">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>
                      {parsingProgress
                        ? `Scanning (${parsingProgress.current}/${parsingProgress.total}): ${parsingProgress.currentFileName}`
                        : 'Reading files…'}
                    </span>
                  </div>
                )}

                <div className="mt-4 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-center gap-3">
                  <label
                    htmlFor="material-folder-upload"
                    className="min-h-11 px-4 py-2.5 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-white font-mono-code text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors select-none"
                  >
                    <FolderUp className="w-4 h-4 shrink-0" />
                    <span>Upload folder<span className="hidden sm:inline"> (with subfolders)</span></span>
                  </label>

                  <label
                    htmlFor="material-file-upload"
                    className="min-h-11 px-4 py-2.5 bg-white hover:bg-[#F4F4F6] border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-[#18181B] font-mono-code text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors select-none"
                  >
                    <FileUp className="w-4 h-4 shrink-0" />
                    <span>Upload files</span>
                  </label>
                </div>

                <input
                  id="material-file-upload"
                  type="file"
                  multiple
                  accept=".pdf,.docx,.doc,.html,.htm,.xhtml,.md,.markdown,.txt,.tex,.rtf,.json,.csv,.png,.jpg,.jpeg,.webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <input
                  ref={folderInputRef}
                  id="material-folder-upload"
                  type="file"
                  multiple
                  {...({ webkitdirectory: '', directory: '' } as any)}
                  onChange={handleFolderChange}
                  className="hidden"
                />
              </div>

              {errorMsg && (
                <div className="mt-4 p-3 bg-[#FEF2F2] border border-[#B91C1C] text-xs text-[#B91C1C] flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <div className="font-bold">Notice:</div>
                    <div>{errorMsg}</div>
                  </div>
                </div>
              )}

              {parsedFiles.length > 0 && (
                <div className="mt-4 space-y-2">
                  {/* Summary bar across folders */}
                  <div className="px-3.5 py-2 bg-[#18181B] text-[#F4F4F6] flex flex-wrap items-center justify-between gap-2 text-xs font-mono-code">
                    <div className="flex flex-wrap items-center gap-2">
                      <FolderTree className="w-4 h-4 text-[#F472B6] shrink-0" />
                      <span className="font-bold">
                        {parsedFiles.length} FILE{parsedFiles.length > 1 ? 'S' : ''} INGESTED
                      </span>
                      {(() => {
                        const folderSet = new Set(
                          parsedFiles.map((f) => f.folderPath).filter(Boolean)
                        );
                        if (folderSet.size > 0) {
                          return (
                            <span className="px-1.5 py-0.5 bg-[#3F3F46] text-[#E4E4E7]">
                              ACROSS {folderSet.size} FOLDER{folderSet.size > 1 ? 'S' : ''} / UNITS
                            </span>
                          );
                        }
                        return null;
                      })()}
                      <span className="text-[#A1A1AA]">
                        ({parsedFiles.reduce((sum, f) => sum + f.charCount, 0).toLocaleString()} chars total)
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => setParsedFiles([])}
                      className="text-[#F87171] hover:text-white underline underline-offset-2 cursor-pointer font-bold"
                    >
                      Clear all files
                    </button>
                  </div>

                  <div className="border border-[#D4D4D8] bg-[#F4F4F6]">
                    <ScrollArea className="max-h-[380px]">
                      <div className="divide-y divide-[#D4D4D8]">
                        {parsedFiles.map((f) => (
                          <div
                            key={f.id}
                            className="px-3.5 py-2.5 space-y-2 text-xs"
                          >
                            {f.folderPath && (
                              <div className="flex items-center gap-1.5 font-mono-code text-xs text-[#52525B]">
                                <Folder className="w-3.5 h-3.5 text-[#B45309] shrink-0" />
                                <span className="truncate">{f.folderPath}/</span>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                {f.fileType === 'image' ? (
                                  <ImageIcon className="w-4 h-4 text-[#BE185D] shrink-0" />
                                ) : (
                                  <FileText className="w-4 h-4 text-[#18181B] shrink-0" />
                                )}
                                <span className="font-semibold text-[#18181B] truncate max-w-[200px] sm:max-w-xs">
                                  {f.fileName}
                                </span>
                                <span className="font-mono-code text-[#52525B] uppercase">
                                  [{f.fileType}
                                  {f.pageCount ? ` • ${f.pageCount} pp` : ''}]
                                </span>
                                {f.charCount > 0 && (
                                  <span className="font-mono-code text-[#15803D]">
                                    {f.charCount.toLocaleString()} chars
                                  </span>
                                )}
                                {f.youtubeVideoIds && f.youtubeVideoIds.length > 0 && (
                                  <span className="font-mono-code text-[11px] px-1.5 py-0.5 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] font-bold">
                                    {f.youtubeVideoIds.length} YT VIDEO
                                    {f.youtubeVideoIds.length > 1 ? 'S' : ''} FOUND
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  setParsedFiles((prev) =>
                                    prev.filter((item) => item.id !== f.id)
                                  )
                                }
                                className="text-[#B91C1C] hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Remove
                              </button>
                            </div>

                            {/* Textbook Page-Range Slicer for Multi-Page PDFs */}
                            {f.fileType === 'pdf' && f.pageCount && f.pageCount > 1 && (
                              <div className="pt-1.5 border-t border-[#E4E4E7] flex flex-wrap items-center justify-between gap-2 font-mono-code text-xs">
                                <span className="text-[#3F3F46]">
                                  Textbook Page Range Filter (1–{f.pageCount}):
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <span>Page</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={f.pageCount}
                                    value={f.selectedPageRange?.[0] ?? 1}
                                    onChange={(e) =>
                                      handleUpdatePdfPageRange(
                                        f.id,
                                        Number(e.target.value) || 1,
                                        f.selectedPageRange?.[1] ?? f.pageCount!
                                      )
                                    }
                                    className="w-16 px-2 py-0.5 bg-white border border-[#18181B] font-bold text-[#18181B]"
                                  />
                                  <span>to</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={f.pageCount}
                                    value={f.selectedPageRange?.[1] ?? f.pageCount}
                                    onChange={(e) =>
                                      handleUpdatePdfPageRange(
                                        f.id,
                                        f.selectedPageRange?.[0] ?? 1,
                                        Number(e.target.value) || f.pageCount!
                                      )
                                    }
                                    className="w-16 px-2 py-0.5 bg-white border border-[#18181B] font-bold text-[#18181B]"
                                  />
                                  <span className="text-[#52525B]">
                                    of {f.pageCount}
                                  </span>
                                </div>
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
            <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-[#F4F4F6] p-4 sm:p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Video className="w-4 h-4 text-[#BE185D]" />
                  <span className="font-bold text-sm text-[#18181B]">
                    YouTube Lecture Transcriber
                  </span>
                </div>
                {extractYouTubeVideoIds(pastedText).length > 0 && (
                  <button
                    type="button"
                    disabled={isTranscribingYt}
                    onClick={handleScanPastedForYouTube}
                    className="font-mono-code text-xs text-[#BE185D] underline underline-offset-2 cursor-pointer"
                  >
                    Transcribe {extractYouTubeVideoIds(pastedText).length} link(s) from notes
                  </button>
                )}
              </div>

              <p className="text-xs text-[#3F3F46] leading-relaxed">
                Uploads (<code>.html</code>, <code>.pdf</code> including clickable hyperlinks, and <code>.docx</code>) are scanned for YouTube videos automatically. You can also paste <strong>multiple YouTube URLs</strong> or a <strong>YouTube Playlist URL (<code>?list=PL...</code>)</strong> below to transcribe all lectures in parallel.
              </p>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={youtubeUrlInput}
                  onChange={(e) => setYoutubeUrlInput(e.target.value)}
                  placeholder="Paste 1 or more YouTube URLs or a Playlist link (?list=PL...)"
                  className="flex-1 px-3 py-2 bg-white border border-[#18181B] text-xs font-semibold text-[#18181B]"
                />
                <button
                  type="button"
                  disabled={isTranscribingYt || !youtubeUrlInput.trim()}
                  onClick={handleAddYouTubeUrl}
                  className="px-3.5 py-2 bg-[#18181B] hover:bg-[#3F3F46] disabled:opacity-40 border border-[#18181B] shadow-[2px_2px_0px_#18181B] disabled:shadow-none text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <Video className="w-3.5 h-3.5 text-[#BE185D]" />
                  {isTranscribingYt ? 'Transcribing Batch…' : 'Transcribe Lecture'}
                </button>
              </div>

              {isTranscribingYt && (
                <div className="px-3 py-2 bg-white border border-[#D4D4D8] font-mono-code text-xs text-[#BE185D] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-3.5 h-3.5 animate-spin shrink-0" />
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
                <div className="bg-white border border-[#18181B] divide-y divide-[#D4D4D8]">
                  <div className="px-3 py-1.5 bg-[#E4E4E7] flex items-center justify-between">
                    <span className="font-mono-code text-[11px] font-bold text-[#18181B]">
                      TRANSCRIBED YOUTUBE LECTURES ({youtubeTranscripts.length})
                    </span>
                    <span className="font-mono-code text-[11px] text-[#15803D] font-bold">
                      {youtubeTranscripts.reduce((a, b) => a + b.charCount, 0).toLocaleString()} CHARS ADDED
                    </span>
                  </div>

                  {youtubeTranscripts.map((yt) => {
                    const isOpen = Boolean(expandedYtIds[yt.videoId]);
                    return (
                      <div key={yt.videoId} className="p-3 space-y-2 text-xs">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-[#18181B] break-words">
                              {yt.title}
                            </div>
                            <div className="font-mono-code text-xs text-[#52525B] flex flex-wrap items-center gap-2 mt-0.5">
                              <span>{yt.author}</span>
                              <span>•</span>
                              <span>{yt.language}</span>
                              <span>•</span>
                              <span className="text-[#15803D] font-bold">
                                {yt.charCount.toLocaleString()} chars
                              </span>
                              {yt.detectedFrom && (
                                <span className="px-1.5 py-0.5 bg-[#F4F4F6] border border-[#D4D4D8] text-[11px]">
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
                              className="px-2.5 py-1 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] font-mono-code text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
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
                              className="px-2 py-1 bg-[#F4F4F6] border border-[#D4D4D8] text-[#18181B] font-mono-code text-xs inline-flex items-center gap-1"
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
                              className="text-[#B91C1C] hover:underline font-mono-code text-xs cursor-pointer"
                              title="Remove transcript"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <ScrollArea className="mt-2 bg-[#F4F4F6] border border-[#D4D4D8] max-h-60">
                            <div className="p-3 space-y-2">
                              {yt.segments.length > 0 ? (
                                yt.segments.map((seg, sIdx) => (
                                  <div key={sIdx} className="flex items-start gap-2.5 text-xs leading-relaxed">
                                    <span className="font-mono-code text-[11px] font-bold px-1.5 py-0.5 bg-white border border-[#D4D4D8] text-[#BE185D] shrink-0 mt-0.5 tabular-nums">
                                      {seg.timestamp}
                                    </span>
                                    <span className="text-[#18181B]">{seg.text}</span>
                                  </div>
                                ))
                              ) : (
                                <pre className="whitespace-pre-wrap font-sans text-xs text-[#18181B]">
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
            <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-[#F4F4F6] p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-[#BE185D]" />
                  <span className="font-bold text-sm text-[#18181B]">
                    Direct Webpage & Syllabus URL Reader
                  </span>
                </div>
              </div>
              <p className="text-xs text-[#3F3F46] leading-relaxed">
                Have an online syllabus page, OpenStax chapter, or university lecture article? Paste the webpage URL below to extract its clean text and any embedded YouTube lectures automatically.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={webpageUrlInput}
                  onChange={(e) => setWebpageUrlInput(e.target.value)}
                  placeholder="https://en.wikipedia.org/wiki/Quadratic_function or course syllabus URL..."
                  className="flex-1 px-3 py-2 bg-white border border-[#18181B] text-xs font-semibold text-[#18181B]"
                />
                <button
                  type="button"
                  disabled={isReadingWebpage || !webpageUrlInput.trim()}
                  onClick={handleReadWebpageUrl}
                  className="px-3.5 py-2 bg-[#18181B] hover:bg-[#3F3F46] disabled:opacity-40 border border-[#18181B] shadow-[2px_2px_0px_#18181B] disabled:shadow-none text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  <Link2 className="w-3.5 h-3.5 text-[#BE185D]" />
                  {isReadingWebpage ? 'Reading URL…' : 'Extract Webpage'}
                </button>
              </div>
            </div>

            {/* Direct Paste Discussion / Quiz Text */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <label
                  htmlFor="raw-notes-textarea"
                  className="text-sm font-bold text-[#18181B]"
                >
                  Or paste notes, quizzes or discussions
                </label>
                <span className="font-mono-code text-xs text-[#52525B]">
                  {pastedText.length.toLocaleString()} chars
                </span>
              </div>
              <textarea
                id="raw-notes-textarea"
                rows={6}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste raw quiz questions, professor forum discussions, formulas, or syllabus study guides here..."
                className="w-full p-3.5 sm:p-4 bg-white border border-[#18181B] text-sm leading-relaxed text-[#18181B]"
              />
            </div>
          </div>

          <div className="px-4 sm:px-6 py-4 bg-[#E4E4E7] border-t border-[#D4D4D8] flex flex-col sm:flex-row items-center justify-between gap-3">
            {step1Validated && (!appendToBank && (!subjectCode.trim() || !bankTitle.trim())) && (
              <p className="text-xs font-semibold text-[#B91C1C] flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                Please fill in the required Course Code and Title above.
              </p>
            )}
            <div className="w-full sm:w-auto sm:ml-auto">
              <button
                type="button"
                onClick={handleProceedToStep2}
                className="w-full sm:w-auto px-6 py-2.5 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[3px_3px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-bold text-sm cursor-pointer transition-all"
              >
                Next &rarr;
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Script Configuration & Question Type Selection (5 cols) */}
        <div className={`${step === 2 ? 'flex' : 'hidden'} flex-col justify-between bg-[#F4F4F6]`}>
          {isCompiling ? (
            <div className="p-4 sm:p-8 space-y-6">
              {/* Header */}
              <div className="pb-5 border-b border-[#D4D4D8]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="font-mono-code text-xs font-bold px-2.5 py-0.5 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] flex items-center gap-1.5 uppercase tracking-wide">
                    <Sparkles className="w-3.5 h-3.5 animate-spin shrink-0" />
                    COMPILATION IN PROGRESS
                  </span>
                  <span className="font-mono-code text-xs font-bold text-[#18181B]">
                    {compileProgress.stage === 'done'
                      ? '100% COMPLETE'
                      : `BATCH ${Math.max(1, compileProgress.currentBatch)} OF ${compileProgress.totalBatches}`}
                  </span>
                </div>
                <h2 className="font-serif-exam text-xl sm:text-2xl font-bold text-[#18181B]">
                  {finalTitle}
                </h2>
                <p className="text-sm text-[#3F3F46] mt-1 leading-relaxed">
                  AI is generating exam-level questions with step-by-step verified solutions, formula cheat sheets, and diagrams based on your uploaded materials.
                </p>
              </div>

              {/* Primary Overall Progress Bar Card */}
              <div className="p-4 bg-white border border-[#18181B] space-y-3">
                <div className="flex items-center justify-between font-mono-code text-xs">
                  <span className="font-bold text-[#18181B] flex items-center gap-2 min-w-0">
                    <Loader2 className="w-3.5 h-3.5 text-[#BE185D] animate-spin shrink-0" />
                    <span className="truncate">{compileProgress.statusMessage || 'Preparing compilation script...'}</span>
                  </span>
                  <span className="font-bold text-[#BE185D] tabular-nums text-sm shrink-0 ml-2">
                    {progressPercent}%
                  </span>
                </div>

                {/* Progress track & bar */}
                <div className="w-full h-3 bg-[#E4E4E7] border border-[#18181B] overflow-hidden">
                  <div
                    className="h-full bg-[#BE185D] transition-all duration-500 ease-out"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 font-mono-code text-xs text-[#52525B]">
                  <span>
                    Generated: <strong className="text-[#18181B]">{compileProgress.generatedCount}</strong> / {safeQuestionCount} Questions Ready
                  </span>
                  <span>
                    Active Model: <strong className="text-[#18181B]">{normalizeOpenRouterModelId(selectedModel)}</strong>
                  </span>
                </div>
              </div>

              {/* Step-by-Step Progress Pipeline */}
              <div className="space-y-3">
                <span className="font-mono-code text-xs font-bold text-[#18181B] block uppercase tracking-wide">
                  COMPILATION PIPELINE
                </span>

                {/* Step 1: Materials & Syllabus Balancing */}
                <div className={`p-4 border transition-all ${step1Status === 'active'
                  ? 'bg-[#FDF2F8] border-[#BE185D]'
                  : step1Status === 'done'
                    ? 'bg-white border-[#18181B]'
                    : 'bg-[#F4F4F6] border-[#D4D4D8] opacity-80'
                  }`}>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {step1Status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />
                      ) : step1Status === 'active' ? (
                        <Loader2 className="w-5 h-5 text-[#BE185D] animate-spin" />
                      ) : (
                        <div className="w-5 h-5 border border-[#A1A1AA] bg-white text-[#52525B] text-[11px] font-bold flex items-center justify-center font-mono-code">1</div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-3">
                        <h4 className="font-bold text-sm text-[#18181B] truncate">
                          1. Syllabus & Material Balancing
                        </h4>
                        <span className={`shrink-0 whitespace-nowrap font-mono-code text-xs font-bold px-2.5 py-0.5 border ${step1Status === 'done'
                          ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                          : step1Status === 'active'
                            ? 'bg-[#FDF2F8] border-[#F472B6] text-[#BE185D] flex items-center gap-1'
                            : 'bg-[#E4E4E7] border-[#D4D4D8] text-[#52525B]'
                          }`}>
                          {step1Status === 'done' ? '✓ Balanced' : step1Status === 'active' ? 'Balancing...' : 'Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-[#3F3F46] mt-1.5 leading-relaxed">
                        {getStep1Description()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Step 2: Past Exam Papers Research */}
                <div className={`p-4 border transition-all ${step2Status === 'active'
                  ? 'bg-[#FDF2F8] border-[#BE185D]'
                  : step2Status === 'done'
                    ? 'bg-white border-[#18181B]'
                    : 'bg-[#F4F4F6] border-[#D4D4D8] opacity-80'
                  }`}>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {step2Status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />
                      ) : step2Status === 'active' ? (
                        <Loader2 className="w-5 h-5 text-[#BE185D] animate-spin" />
                      ) : (
                        <div className="w-5 h-5 border border-[#A1A1AA] bg-white text-[#52525B] text-[11px] font-bold flex items-center justify-center font-mono-code">2</div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-3">
                        <h4 className="font-bold text-sm text-[#18181B] truncate">
                          2. Past Exam Paper Research
                        </h4>
                        <span className={`shrink-0 whitespace-nowrap font-mono-code text-xs font-bold px-2.5 py-0.5 border ${!enableWebSearch
                          ? 'bg-[#F4F4F6] border-[#D4D4D8] text-[#52525B]'
                          : step2Status === 'done'
                            ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                            : step2Status === 'active'
                              ? 'bg-[#FDF2F8] border-[#F472B6] text-[#BE185D] flex items-center gap-1'
                              : 'bg-[#E4E4E7] border-[#D4D4D8] text-[#52525B]'
                          }`}>
                          {!enableWebSearch ? 'Direct Notes' : step2Status === 'done' ? '✓ Grounded' : step2Status === 'active' ? 'Searching...' : 'Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-[#3F3F46] mt-1.5 leading-relaxed">
                        {getStep2Description()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Step 3: AI Question Synthesis & Verification */}
                <div className={`p-4 border transition-all ${step3Status === 'active'
                  ? 'bg-[#FDF2F8] border-[#BE185D]'
                  : step3Status === 'done'
                    ? 'bg-white border-[#18181B]'
                    : 'bg-[#F4F4F6] border-[#D4D4D8] opacity-80'
                  }`}>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {step3Status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />
                      ) : step3Status === 'active' ? (
                        <Loader2 className="w-5 h-5 text-[#BE185D] animate-spin" />
                      ) : (
                        <div className="w-5 h-5 border border-[#A1A1AA] bg-white text-[#52525B] text-[11px] font-bold flex items-center justify-center font-mono-code">3</div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-3">
                        <h4 className="font-bold text-sm text-[#18181B] truncate">
                          3. AI Question & Solution Synthesis
                        </h4>
                        <span className={`shrink-0 whitespace-nowrap font-mono-code text-xs font-bold px-2.5 py-0.5 border ${step3Status === 'done'
                          ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                          : step3Status === 'active'
                            ? 'bg-[#FDF2F8] border-[#BE185D] text-[#BE185D] flex items-center gap-1'
                            : 'bg-[#E4E4E7] border-[#D4D4D8] text-[#52525B]'
                          }`}>
                          {step3Status === 'done'
                            ? '✓ Generated'
                            : step3Status === 'active'
                              ? `Batch ${compileProgress.currentBatch}/${compileProgress.totalBatches}`
                              : 'Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-[#3F3F46] mt-1.5 leading-relaxed">
                        {getStep3Description()}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Step 4: Offline Bank Indexing */}
                <div className={`p-4 border transition-all ${step4Status === 'active'
                  ? 'bg-[#FDF2F8] border-[#BE185D]'
                  : step4Status === 'done'
                    ? 'bg-white border-[#18181B]'
                    : 'bg-[#F4F4F6] border-[#D4D4D8] opacity-80'
                  }`}>
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 shrink-0">
                      {step4Status === 'done' ? (
                        <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />
                      ) : step4Status === 'active' ? (
                        <Loader2 className="w-5 h-5 text-[#BE185D] animate-spin" />
                      ) : (
                        <div className="w-5 h-5 border border-[#A1A1AA] bg-white text-[#52525B] text-[11px] font-bold flex items-center justify-center font-mono-code">4</div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-3">
                        <h4 className="font-bold text-sm text-[#18181B] truncate">
                          4. Offline Library Indexing
                        </h4>
                        <span className={`shrink-0 whitespace-nowrap font-mono-code text-xs font-bold px-2.5 py-0.5 border ${step4Status === 'done'
                          ? 'bg-[#DCFCE7] border-[#86EFAC] text-[#15803D]'
                          : step4Status === 'active'
                            ? 'bg-[#FDF2F8] border-[#F472B6] text-[#BE185D] flex items-center gap-1'
                            : 'bg-[#E4E4E7] border-[#D4D4D8] text-[#52525B]'
                          }`}>
                          {step4Status === 'done' ? '✓ Saved' : step4Status === 'active' ? 'Saving...' : 'Pending'}
                        </span>
                      </div>
                      <p className="text-xs text-[#3F3F46] mt-1.5 leading-relaxed">
                        {getStep4Description()}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Active Study Tools Overview */}
              <div className="p-3 bg-white border border-[#18181B]">
                <div className="flex items-center gap-1.5 font-mono-code text-xs font-bold text-[#18181B] mb-2">
                  <Wrench className="w-3.5 h-3.5 text-[#BE185D]" />
                  <span>ACTIVE STUDY SUITE ({enabledTools.length} TOOLS)</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {enabledTools.map((tid) => {
                    const toolDef = TOOL_REGISTRY.find((t) => t.id === tid);
                    return (
                      <span
                        key={tid}
                        className="font-mono-code text-[11px] px-2 py-0.5 bg-[#F4F4F6] border border-[#D4D4D8] text-[#18181B] font-medium"
                      >
                        {toolDef ? toolDef.name : tid}
                      </span>
                    );
                  })}
                </div>
              </div>

              {/* Technical Developer Logs (CLI Terminal Mode) */}
              <div className="border border-[#18181B] bg-[#18181B] text-[#F4F4F6] overflow-hidden">
                <div className="p-2.5 bg-[#27272A] border-b border-[#3F3F46] flex items-center justify-between font-mono-code text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className="font-bold text-[#F4F4F6] flex items-center gap-1.5 ml-1">
                      <Terminal className="w-3.5 h-3.5 text-[#BE185D]" />
                      compiler-cli &bull; live stream ({compileLogs.length} events)
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-[#A1A1AA] font-bold tabular-nums">
                      {compileProgress.generatedCount} / {safeQuestionCount} Qs
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowCliLogs(!showCliLogs)}
                      className="text-xs text-[#E4E4E7] hover:text-white underline cursor-pointer flex items-center gap-1"
                    >
                      <span>{showCliLogs ? 'Collapse' : 'Expand CLI'}</span>
                      {showCliLogs ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Sticky CLI Progress Header Bar */}
                <div className="px-3 py-2 bg-[#1C1C1F] border-b border-[#2E2E33] flex flex-wrap items-center justify-between gap-2 font-mono-code text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-[#38BDF8] font-bold">CLI PROGRESS:</span>
                    <span className="text-[#4ADE80] font-bold font-mono">
                      {renderCliProgressBar(compileProgress.generatedCount, safeQuestionCount, 16)}
                    </span>
                  </div>
                  <span className="text-[#A1A1AA]">
                    {compileProgress.stage === 'done'
                      ? '✓ Complete'
                      : `Batch ${Math.max(1, compileProgress.currentBatch)}/${compileProgress.totalBatches}`}
                  </span>
                </div>

                {showCliLogs && (
                  <ScrollArea className="bg-[#18181B] text-[#F4F4F6] font-mono-code text-xs max-h-64">
                    <div className="p-3 space-y-1.5">
                      {compileLogs.map((log, i) => {
                        const isComplete = log.includes('✓') || log.includes('COMPLETE');
                        const isCompiling = log.includes('Compiling Batch') || log.includes('Searching online');
                        return (
                          <div key={i} className="flex items-start gap-2">
                            {isComplete ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
                            ) : isCompiling ? (
                              <Loader2 className="w-3.5 h-3.5 text-[#38BDF8] animate-spin shrink-0 mt-0.5" />
                            ) : (
                              <span className="text-[#52525B] font-bold shrink-0 mt-0.5 font-mono">&gt;</span>
                            )}
                            <span className="leading-relaxed break-all font-mono">
                              {log}
                            </span>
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
              <div className="pb-5 sm:pb-6 border-b border-[#D4D4D8]">
                <p className="text-sm text-[#3F3F46]">
                  Step 2 of 2. Decide what to generate, how it is explained, and who it is tuned for — then compile.
                </p>
                <p className="text-xs text-[#52525B] mt-1">
                  Defaults are tuned for a full final-exam bank; every setting below is adjustable.
                </p>
              </div>


              {/* ── Group: WHAT TO GENERATE ── sources, mix, and volume. */}
              <ConfigSection index={1} title="What to generate" hint="Question formats, study tools, past-paper research and bank size." first />
              {/* Explicit Question Type Checkboxes */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-[#18181B]">
                    Question types ({selectedTypes.length} selected)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedTypes(QUESTION_TYPE_OPTIONS.map((o) => o.id))
                    }
                    className="min-h-11 px-2 -mr-2 inline-flex items-center font-mono-code text-xs text-[#BE185D] hover:underline cursor-pointer"
                  >
                    Select all
                  </button>
                </div>

                <div className="divide-y divide-[#D4D4D8] border border-[#18181B] bg-white">
                  {QUESTION_TYPE_OPTIONS.map((opt) => {
                    const active = selectedTypes.includes(opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => toggleQuestionType(opt.id)}
                        className={`w-full text-left p-3 flex items-start gap-3 transition-colors cursor-pointer ${active ? 'bg-[#FDF2F8]' : 'hover:bg-[#F4F4F6]'
                          }`}
                      >
                        <div className="mt-0.5 text-[#BE185D]">
                          {active ? (
                            <CheckSquare className="w-4 h-4" />
                          ) : (
                            <Square className="w-4 h-4 text-[#52525B]" />
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <span className="font-bold text-sm text-[#18181B]">
                            {opt.label}
                          </span>
                          <p className="text-xs text-[#3F3F46] mt-0.5 leading-snug">
                            {opt.desc}
                          </p>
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
                      onClick={() => {
                        setTargetQuestionCount(preset);
                        setCustomCountInput(String(preset));
                      }}
                      className={`min-h-11 sm:min-h-0 py-2 px-3 border font-mono-code text-xs font-bold cursor-pointer transition-colors ${safeQuestionCount === preset
                        ? 'bg-[#18181B] border-[#18181B] text-white'
                        : 'bg-white border-[#D4D4D8] text-[#18181B] hover:border-[#18181B]'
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
                      className="w-full h-full min-h-[34px] px-3 py-2 bg-white border border-[#18181B] font-mono-code text-xs font-bold text-[#18181B] text-center"
                      title={`Enter custom question count (minimum ${minAllowedQuestions})`}
                    />
                  </div>
                </div>
                <p className="text-xs text-[#52525B]">
                  Uses <strong>Stratified Full-Syllabus Sampling</strong> so every uploaded textbook chapter, document, and YouTube lecture is evenly represented across all compilation batches.
                </p>
              </div>

              {/* Modular AI Toolbelt & Pedagogical Suite Selector (src/tools/registry.ts).
                  Collapsed by default: Auto-Orchestrate already enables the recommended set, so
                  the nine per-tool switches only need to surface when a student curates cost. */}
              <details className="border border-[#18181B] bg-white">
                <summary className="px-3.5 py-2.5 cursor-pointer flex flex-wrap items-center justify-between gap-2 select-none">
                  <span className="flex items-center gap-2">
                    <Wrench className="w-4 h-4 text-[#BE185D]" />
                    <span className="font-mono-code text-xs font-bold text-[#18181B]">
                      MODULAR AI TOOLBELT
                    </span>
                  </span>
                  <span className="font-mono-code text-[11px] font-bold px-2 py-0.5 bg-[#E4E4E7] border border-[#D4D4D8] text-[#3F3F46]">
                    {enabledTools.filter((id) => TOOL_REGISTRY.find((t) => t.id === id)?.kind === 'prompt').length} OF {TOOL_REGISTRY.filter((t) => t.kind === 'prompt').length} ACTIVE
                  </span>
                </summary>

                <div className="px-3.5 pb-3.5 pt-3 space-y-3 border-t border-[#D4D4D8]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-code text-xs font-bold text-[#52525B]">
                      ORCHESTRATION MODE
                    </span>
                    <div className="flex items-center gap-2 font-mono-code text-xs">
                      <button
                        type="button"
                        onClick={handleSetAutoTools}
                        className={`min-h-11 sm:min-h-0 px-3 sm:px-2 py-1 border font-bold cursor-pointer ${toolOrchestrationMode === 'auto'
                          ? 'bg-[#18181B] border-[#18181B] text-white'
                          : 'bg-white border-[#D4D4D8] text-[#3F3F46]'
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
                        className="min-h-11 sm:min-h-0 inline-flex items-center text-[#BE185D] hover:underline cursor-pointer"
                      >
                        Enable all {TOOL_REGISTRY.filter((t) => t.kind === 'prompt').length}
                      </button>
                    </div>
                  </div>

                  <p className="font-mono-code text-xs text-[#3F3F46] leading-relaxed">
                    Tools marked{' '}
                    <span className="px-1 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] font-bold">
                      +TOKENS
                    </span>{' '}
                    ask the model for extra structured output on every batch — that means a longer
                    compile and a higher bill. Turn off the ones this subject does not need.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {TOOL_REGISTRY.filter((tool) => tool.kind === 'prompt').map((tool) => {
                      const isChecked = enabledTools.includes(tool.id);
                      return (
                        <button
                          key={tool.id}
                          type="button"
                          role="switch"
                          aria-checked={isChecked}
                          onClick={() => toggleToolId(tool.id)}
                          className={`p-3 border text-left flex items-start gap-2.5 transition-colors cursor-pointer ${isChecked
                            ? 'bg-white border-[#18181B]'
                            : 'bg-[#E4E4E7]/60 border-[#D4D4D8] opacity-75'
                            }`}
                        >
                          <div className="mt-0.5 text-[#BE185D] shrink-0">
                            {isChecked ? (
                              <CheckSquare className="w-4 h-4" />
                            ) : (
                              <Square className="w-4 h-4 text-[#52525B]" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-bold text-xs text-[#18181B]">
                                {tool.name}
                              </span>
                              <span className="font-mono-code text-[11px] px-1.5 py-0.5 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] font-bold">
                                {tool.badge}
                              </span>
                            </div>
                            <p className="text-xs text-[#3F3F46] mt-1 leading-snug">
                              {tool.description}
                            </p>
                            <span className="inline-block mt-1 font-mono-code text-[11px] font-bold px-1 py-0.5 border bg-[#FDF2F8] border-[#BE185D] text-[#BE185D]">
                              +TOKENS PER BATCH
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Tools that are not part of the generation prompt. Showing them as switches here
                    implied they could be enabled/disabled per compile, which was never true. */}
                  <details className="border border-[#D4D4D8] bg-[#F4F4F6]">
                    <summary className="px-3 py-2 font-mono-code text-xs font-bold text-[#3F3F46] cursor-pointer">
                      Always available ({TOOL_REGISTRY.filter((t) => t.kind !== 'prompt').length}) — no token cost, no setup
                    </summary>
                    <div className="px-3 pb-3 space-y-2">
                      {TOOL_REGISTRY.filter((tool) => tool.kind !== 'prompt').map((tool) => (
                        <div
                          key={tool.id}
                          className="p-2.5 bg-white border border-[#D4D4D8] space-y-0.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-bold text-xs text-[#18181B]">
                              {tool.name}
                            </span>
                            <span className="font-mono-code text-[11px] px-1 py-0.5 bg-[#F0FDF4] border border-[#15803D] text-[#15803D] font-bold">
                              FREE
                            </span>
                          </div>
                          <p className="text-xs text-[#3F3F46] leading-snug">
                            {tool.description}
                          </p>
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              </details>

              {/* Online Past Exam Web Search & Blend Ratio Control */}
              <div className="p-4 bg-white border border-[#18181B] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setEnableWebSearch((v) => !v)}
                    className="min-h-11 sm:min-h-0 flex items-center gap-2.5 text-left cursor-pointer"
                  >
                    <div className="text-[#BE185D]">
                      {enableWebSearch ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4 text-[#52525B]" />
                      )}
                    </div>
                    <span className="font-mono-code text-xs font-bold text-[#18181B]">
                      Online past-exam web search
                    </span>
                  </button>
                  <span
                    className={`font-mono-code text-[11px] font-bold px-2 py-0.5 border ${enableWebSearch
                      ? 'bg-[#F0FDF4] border-[#15803D] text-[#15803D]'
                      : 'bg-[#F4F4F6] border-[#D4D4D8] text-[#52525B]'
                      }`}
                  >
                    {enableWebSearch
                      ? `ACTIVE (${pastExamBlendRatio}% PAST PAPER BLEND)`
                      : 'OFF (SYLLABUS NOTES ONLY)'}
                  </span>
                </div>

                {enableWebSearch && (
                  <div className="pt-2 border-t border-[#D4D4D8] space-y-2.5">
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { ratio: 30, label: '30% Past Papers', sub: '70% Your Notes' },
                        { ratio: 50, label: '50% Hybrid Mix', sub: 'Balanced Exam' },
                        { ratio: 70, label: '70% Past Papers', sub: 'Past Exam Heavy' }
                      ].map((opt) => (
                        <button
                          key={opt.ratio}
                          type="button"
                          onClick={() => setPastExamBlendRatio(opt.ratio)}
                          className={`p-2 border text-left cursor-pointer ${pastExamBlendRatio === opt.ratio
                            ? 'bg-[#FDF2F8] border-[#BE185D] text-[#18181B]'
                            : 'bg-[#F4F4F6] border-[#D4D4D8] text-[#3F3F46] hover:border-[#18181B]'
                            }`}
                        >
                          <span className="font-mono-code text-xs font-bold block">
                            {opt.label}
                          </span>
                          <span className="text-xs text-[#52525B] block">
                            {opt.sub}
                          </span>
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-[#52525B]">
                      Runs 1 pre-compilation web research pass across university problem archives, then blends past-paper patterns into all {costEstimate.batchCount} compilation batches.
                    </p>
                  </div>
                )}
              </div>


              {/* ── Group: LANGUAGE & RIGOR ── */}
              <ConfigSection index={2} title="Language & difficulty" hint="How explanations are written and how hard the questions are." />
              {/* Output Language & Difficulty Custom Dropdowns */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <FieldLabel htmlFor="compiler-lang-select" icon={<Globe className="w-3.5 h-3.5 text-[#BE185D]" />} className="mb-2">
                    Explanation language
                  </FieldLabel>
                  <CustomSelect
                    id="compiler-lang-select"
                    value={outputLanguage}
                    onChange={(val) => setOutputLanguage(val as OutputLanguage)}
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
                  <FieldLabel htmlFor="compiler-difficulty-select" icon={<Layers className="w-3.5 h-3.5 text-[#BE185D]" />} className="mb-2">
                    Difficulty
                  </FieldLabel>
                  <CustomSelect
                    id="compiler-difficulty-select"
                    value={difficulty}
                    onChange={(val) =>
                      setDifficulty(val as DifficultyLevel | 'mixed')
                    }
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
                <div className="p-4 bg-white border border-[#18181B] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1.5">
                      <Languages className="w-3.5 h-3.5 text-[#BE185D]" />
                      Translation Languages (Structured Fields)
                    </span>
                  </div>
                  <p className="text-xs text-[#52525B] leading-relaxed">
                    AI compiles primary questions in English and produces isolated translation fields for chosen languages so you can toggle between them cleanly without mixed sentences:
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {SUPPORTED_LANGUAGES.map((lang) => {
                      const isSelected = selectedLanguages.includes(lang.code);
                      return (
                        <button
                          key={lang.code}
                          type="button"
                          onClick={() => {
                            setSelectedLanguages((prev) =>
                              isSelected
                                ? prev.length > 1
                                  ? prev.filter((c) => c !== lang.code)
                                  : prev
                                : [...prev, lang.code]
                            );
                          }}
                          className={`min-h-11 sm:min-h-0 px-2.5 py-1 text-xs font-mono-code flex items-center gap-1.5 border transition-colors cursor-pointer ${isSelected
                            ? 'bg-[#18181B] text-white border-[#18181B] font-bold'
                            : 'bg-white text-[#18181B] border-[#D4D4D8] hover:border-[#18181B]'
                            }`}
                        >
                          <span>{lang.flag}</span>
                          <span>{lang.native}</span>
                          <span className="text-[11px] opacity-75">({lang.name})</span>
                          {isSelected && <span className="text-[#FDF2F8] font-bold">✓</span>}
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
                            setStudentFamiliarity(isSelected ? undefined : (lvl.id as StudentFamiliarity))
                          }
                          className={`p-3 text-left border transition-colors cursor-pointer ${isSelected
                            ? 'bg-[#FDF2F8] border-[#BE185D] shadow-[2px_2px_0px_#BE185D]'
                            : 'bg-white border-[#D4D4D8] hover:border-[#18181B]'
                            }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono-code text-xs font-bold text-[#18181B]">{lvl.title}</span>
                            {isSelected && (
                              <span className="font-mono-code text-[11px] font-bold px-1.5 py-0.5 bg-[#BE185D] text-white border border-[#BE185D]">
                                SELECTED ✓
                              </span>
                            )}
                          </div>
                          <p className="text-xs mt-1.5 leading-snug text-[#3F3F46]">{lvl.sub}</p>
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
                      icon={<Heart className="w-3.5 h-3.5 text-[#BE185D]" />}
                    >
                      Favorite hobby or passion
                    </FieldLabel>
                    {studentHobby && (
                      <button
                        type="button"
                        onClick={() => setStudentHobby('')}
                        className="font-mono-code text-xs text-[#BE185D] hover:underline cursor-pointer"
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
                    className="w-full px-3.5 py-2.5 bg-white border border-[#18181B] text-sm text-[#18181B] font-mono-code placeholder:font-normal placeholder:text-[#A1A1AA] transition-colors focus:border-[#BE185D] focus:outline-none"
                  />
                  <p className="text-xs text-[#52525B]">
                    When you are stuck, Tutor Q re-explains the idea with an analogy from this hobby.
                  </p>
                </div>
              </div>


              {/* ── Group: COST & START ── */}
              <ConfigSection index={4} title="Cost & start" hint="Pick the model, review the estimate, then compile." />
              {/* AI Model Selector & Real-Time Token + Cost Estimator */}
              <div className="p-4 sm:p-5 bg-white border border-[#18181B] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#D4D4D8]">
                  <div className="flex items-center gap-2">
                    <Coins className="w-4 h-4 text-[#BE185D]" />
                    <span className="font-mono-code text-xs font-bold text-[#18181B]">
                      AI MODEL &amp; COST ESTIMATE
                    </span>
                  </div>
                  {/* The authoritative total lives in the ledger below — the header only carries the savings signal. */}
                  {agentRoutingMode === 'multi_agent' && costEstimate.savingsPercent > 0 && (
                    <span className="font-mono-code text-[11px] font-bold px-2 py-0.5 bg-[#DCFCE7] border border-[#15803D] text-[#15803D]">
                      SAVES ~{costEstimate.savingsPercent}% (${costEstimate.savedUsd.toFixed(4)})
                    </span>
                  )}
                </div>

                {/* Model routing is genuinely technical, so it sits behind one disclosure — the
                    engineering register stays, it just stops competing with the student's own
                    decisions. The summary carries the states worth seeing without expanding. */}
                <details className="border border-[#D4D4D8] bg-[#F4F4F6]">
                  <summary className="px-3 py-2.5 cursor-pointer font-mono-code text-xs font-bold select-none flex flex-wrap items-center justify-between gap-2 text-[#18181B]">
                    <span>
                      ADVANCED — MODEL ROUTING{' '}
                      {!hasUserKey && agentRoutingMode === 'multi_agent'
                        ? '(SUB-AGENT KEY NOT SET — ADD INSIDE)'
                        : '(RECOMMENDED DEFAULTS ACTIVE)'}
                    </span>
                    <span className="font-mono-code text-[11px] font-bold px-2 py-0.5 bg-white border border-[#D4D4D8] text-[#52525B]">
                      {agentRoutingMode === 'multi_agent' ? 'MULTI-AGENT' : 'SINGLE MODEL'} · {normalizeOpenRouterModelId(selectedModel)}
                    </span>
                  </summary>
                  <div className="px-3 pb-3 pt-3 space-y-4 border-t border-[#D4D4D8]">

                    <div>
                      <FieldLabel>Main control model</FieldLabel>
                      <p className="text-xs text-[#52525B] mb-2 leading-snug">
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
                        recommendation={{
                          subjectCode,
                          bankTitle,
                          sourceText: pastedText.slice(0, 4000),
                          imageCount: totalImages,
                          sourceChars: totalSourceChars
                        }}
                      />
                    </div>

                    {/* Coding-Agent Style Multi-Model Sub-Agent Router */}
                    <div className="p-4 bg-white border border-[#18181B] space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-[#BE185D]" />
                          <span className="font-mono-code text-xs font-bold text-[#18181B]">
                            AGENTIC SUB-MODEL ROUTING
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 font-mono-code text-xs">
                          <button
                            type="button"
                            onClick={() => setAgentRoutingMode('multi_agent')}
                            className={`px-2.5 py-0.5 border font-bold cursor-pointer ${agentRoutingMode === 'multi_agent'
                              ? 'bg-[#18181B] border-[#18181B] text-white'
                              : 'bg-white border-[#D4D4D8] text-[#3F3F46]'
                              }`}
                          >
                            Multi-Agent (Recommended)
                          </button>
                          <button
                            type="button"
                            onClick={() => setAgentRoutingMode('single_model')}
                            className={`px-2.5 py-0.5 border font-bold cursor-pointer ${agentRoutingMode === 'single_model'
                              ? 'bg-[#18181B] border-[#18181B] text-white'
                              : 'bg-white border-[#D4D4D8] text-[#3F3F46]'
                              }`}
                          >
                            Single Model
                          </button>
                        </div>
                      </div>

                      {agentRoutingMode === 'multi_agent' ? (
                        <div className="space-y-3 text-xs text-[#3F3F46]">
                          {!hasUserKey && (
                            <div className="p-2.5 bg-[#FEF3C7] border border-[#D97706] text-[#92400E] text-xs flex items-start gap-2">
                              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                              <div className="space-y-1.5 min-w-0 flex-1">
                                <span className="font-bold">Sub-agents need your own OpenRouter key</span>
                                <p className="text-xs text-[#B45309] leading-relaxed">
                                  Sub-agents (Research, Vision, Translation) run on your own OpenRouter API key. Paste it here to stay in Multi-Agent mode, or switch to <strong>Single Model</strong> to use the shared proxy.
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
                                    className="flex-1 min-w-0 px-2.5 py-1.5 bg-white border border-[#D97706] font-mono-code text-xs text-[#18181B] placeholder:text-[#52525B]"
                                  />
                                  <button
                                    type="button"
                                    onClick={handleSaveInlineKey}
                                    disabled={!inlineKeyInput.trim() || inlineKeyState === 'saving'}
                                    className="px-2.5 py-1.5 bg-[#B45309] hover:bg-[#92400E] disabled:opacity-50 disabled:cursor-not-allowed text-white font-mono-code text-xs font-bold cursor-pointer shrink-0"
                                  >
                                    {inlineKeyState === 'saving'
                                      ? 'Saving…'
                                      : inlineKeyState === 'saved'
                                        ? 'Saved ✓'
                                        : 'Save key'}
                                  </button>
                                </div>
                                {inlineKeyState === 'error' && (
                                  <p className="text-xs text-[#B91C1C] font-semibold">
                                    Could not encrypt and store the key — try again, or add it in Settings.
                                  </p>
                                )}
                              </div>
                            </div>
                          )}
                          <p className="leading-snug">
                            Works like a Coding Agent: your chosen <strong>Main Control Model</strong> focuses purely on exam problem design &amp; verified math derivations, while lightweight <strong>Sub-Agents</strong> handle translations, web search digests, and image OCR to cut token costs and prevent truncation:
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="min-w-0">
                              <FieldLabel htmlFor="translation-model-select" className="!text-xs !mb-1.5">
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
                              <FieldLabel htmlFor="research-model-select" className="!text-xs !mb-1.5">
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
                              <FieldLabel htmlFor="vision-model-select" className="!text-xs !mb-1.5">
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
                            <div className="p-2.5 bg-white border border-[#D4D4D8] min-w-0">
                              <span className="text-[11px] text-[#BE185D] font-bold block">
                                1. Main control agent
                              </span>
                              <span className="font-bold text-[#18181B] break-words block">
                                {subAgentShortName(selectedModel)}
                              </span>
                              <span className="text-[11px] text-[#52525B] block">
                                Exam stems &amp; 3-step math
                              </span>
                            </div>
                            <div className="p-2.5 bg-white border border-[#D4D4D8] min-w-0">
                              <span className="text-[11px] text-[#15803D] font-bold block">
                                2. Translation sub-agent
                              </span>
                              <span className="font-bold text-[#18181B] break-words block">
                                {subAgentShortName(translationModel)}
                              </span>
                              <span className="text-[11px] text-[#52525B] block">
                                Burmese / multilingual i18n
                              </span>
                            </div>
                            <div className="p-2.5 bg-white border border-[#D4D4D8] min-w-0">
                              <span className="text-[11px] text-[#B45309] font-bold block">
                                3. Research &amp; OCR agent
                              </span>
                              <span className="font-bold text-[#18181B] break-words block">
                                {subAgentShortName(researchModel)} / {subAgentShortName(visionModel)}
                              </span>
                              <span className="text-[11px] text-[#52525B] block">
                                Past papers &amp; vision OCR
                              </span>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-[#52525B] leading-snug">
                          Single-Model Mode: All tasks (research, math derivations, tool specs, and translations) run on <strong>{normalizeOpenRouterModelId(selectedModel)}</strong>.
                        </p>
                      )}
                    </div>
                  </div>
                </details>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono-code text-xs">
                  <div className="p-2.5 bg-[#F4F4F6] border border-[#D4D4D8]">
                    <span className="text-[11px] text-[#52525B] block">
                      EST. INPUT TOKENS
                    </span>
                    <span className="font-bold text-[#18181B] tabular-nums">
                      ~{costEstimate.inputTokens.toLocaleString()}
                    </span>
                    <span className="text-[11px] text-[#52525B] block mt-0.5">
                      ${costEstimate.inputCostUsd.toFixed(5)} ({costEstimate.batchCount} batches)
                    </span>
                  </div>

                  <div className="p-2.5 bg-[#F4F4F6] border border-[#D4D4D8]">
                    <span className="text-[11px] text-[#52525B] block">
                      EST. OUTPUT TOKENS
                    </span>
                    <span className="font-bold text-[#18181B] tabular-nums">
                      ~{costEstimate.outputTokens.toLocaleString()}
                    </span>
                    <span className="text-[11px] text-[#52525B] block mt-0.5">
                      ${costEstimate.outputCostUsd.toFixed(5)} ({safeQuestionCount} Qs + steps)
                    </span>
                  </div>

                  <div className="p-2.5 bg-[#FDF2F8] border border-[#BE185D]">
                    <span className="text-[11px] text-[#BE185D] font-bold block">
                      TOTAL TOKENS & COST
                    </span>
                    <span className="font-bold text-[#18181B] tabular-nums">
                      ~{costEstimate.totalTokens.toLocaleString()} tok
                    </span>
                    <span className="text-[11px] text-[#BE185D] font-bold block mt-0.5">
                      ${costEstimate.totalCostUsd.toFixed(4)} USD one-time
                    </span>
                  </div>
                </div>

                <p className="text-xs text-[#52525B] leading-relaxed">
                  AI is only called once to build this {safeQuestionCount}-question bank. All exam sessions, randomized retries, and parametric number mutations run 100% offline in your browser at <strong>$0.00</strong> cost.
                </p>
              </div>

              {errorMsg && (
                <div className="p-4 bg-[#FEF2F2] border border-[#B91C1C] text-xs text-[#B91C1C] space-y-2.5">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <span className="font-bold block">Compilation Notice:</span>
                      <p className="whitespace-pre-line leading-relaxed text-[#18181B]">{errorMsg}</p>
                    </div>
                  </div>
                  {(errorMsg.includes('429') || errorMsg.toLowerCase().includes('rate limit')) && (
                    <div className="pt-2 border-t border-[#D4D4D8] flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedModel('google/gemini-2.5-flash');
                          setErrorMsg(null);
                        }}
                        className="px-3 py-1.5 bg-[#BE185D] hover:bg-[#9D174D] text-white font-bold text-xs cursor-pointer flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Switch to Gemini 2.5 Flash (~$0.05) & Clear Error
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setErrorMsg(null);
                          handleCompileBank();
                        }}
                        className="px-3 py-1.5 bg-white border border-[#B91C1C] text-[#B91C1C] hover:bg-[#FEF2F2] font-bold text-xs cursor-pointer flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Retry Compilation
                      </button>
                    </div>
                  )}
                </div>
              )}

              {compileLogs.length > 0 && (
                <ScrollArea className="bg-[#18181B] text-[#F4F4F6] font-mono-code text-xs max-h-40">
                  <div className="p-3 space-y-1">
                    {compileLogs.map((log, i) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
                        <span>{log}</span>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </div>
          )}

          <div className="p-4 sm:p-8 border-t border-[#D4D4D8] bg-[#E4E4E7]">
            <button
              type="button"
              disabled={isCompiling}
              onClick={handleCompileBank}
              className="w-full py-3 px-5 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-85 disabled:cursor-not-allowed border border-[#18181B] shadow-[3px_3px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-bold text-sm flex items-center justify-center gap-2.5 cursor-pointer transition-all"
            >
              {isCompiling ? (
                <>
                  <Logo size={20} animated className="border border-white/40" />
                  <span>
                    Compiling Question Bank ({progressPercent}%)… Please wait
                  </span>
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
              <p className="text-xs text-center text-[#52525B] mt-2 font-mono-code">
                Please do not close or navigate away from this tab while AI compiles your questions.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
