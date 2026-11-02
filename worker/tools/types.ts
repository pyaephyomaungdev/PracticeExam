export type ToolId =
  | 'web_search'
  | 'youtube_transcribe'
  | 'document_ingestor'
  | 'url_webpage_reader'
  | 'diagram_generator'
  | 'interactive_playground'
  | 'eli5_intuition'
  | 'formula_cheat_sheet'
  | 'socratic_hint_ladder'
  | 'math_symbolic_solver'
  | 'distractor_trap_analyzer'
  | 'code_runner_sandbox'
  | 'unit_dimension_checker'
  | 'anki_deck_exporter'
  | 'memory_mnemonic'
  | 'exam_strategy'
  | 'review_drill'
  | 'step_by_step_diagram'
  | 'qti_exporter';

export interface WebSearchSource {
  title: string;
  url: string;
  snippet?: string;
}

export interface ResearchPastExamsRequest {
  subjectCode?: string;
  subjectTitle: string;
  sampleText?: string;
  customSearchQuery?: string;
  model?: string;
  agentRoutingMode?: AgentRoutingMode;
}

export type AgentRoutingMode = 'multi_agent' | 'single_model';

export interface GenerateResponse {
  questions: any[];
  formulaSheet: any[];
  source: 'openrouter_byok' | 'openrouter_shared_proxy';
  modelUsed: string;
  subAgentModelsUsed?: {
    translation?: string;
    visionOcr?: string;
    research?: string;
  };
  /** Total OpenRouter cost (USD) of this request, including sub-agents and top-up calls */
  costUsd?: number;
  /** Number of questions the client asked for (after clamping) */
  requested: number;
  /** requested - questions.length; > 0 means the model returned fewer questions than requested */
  shortfall: number;
  /**
   * Problems detected in translated content (dropped options, shortened step lists).
   * Present only when something was wrong, so the UI can warn instead of showing a broken
   * bilingual view.
   */
  translationWarnings?: Array<{ questionIndex: number; messages: string[] }>;
}

export interface TranslateQuestionInputItem {
  id: string;
  questionText: string;
  options?: string[];
  steps?: Array<{ title: string; explanation: string }>;
  answerRemark?: string;
  eli5Spec?: {
    analogyTitle?: string;
    analogyBody?: string;
    mentalModel?: string;
    commonTrap?: string;
  };
  socraticHints?: {
    nudge?: string;
    conceptClue?: string;
    derivationBlueprint?: string;
  };
}

export interface TranslateQuestionsRequest {
  items: TranslateQuestionInputItem[];
  targetLanguageCode: string;
  targetLanguageName: string;
  model?: string;
}

export interface YouTubeTranscriptSegment {
  startSec: number;
  timestamp: string;
  text: string;
}

export interface GenerateRequest {
  chunkText: string;
  images?: { name: string; dataUrl: string }[];
  questionTypes: string[];
  count: number;
  difficulty: 'mixed' | 'foundation' | 'exam_level' | 'challenging';
  outputLanguage: 'en' | 'my' | 'bilingual';
  /** Extra translation languages (code + English name) the model must add under "translations" */
  languages?: Array<{ code: string; name: string }>;
  subjectTitle?: string;
  model?: string;
  agentRoutingMode?: AgentRoutingMode;
  /** Per-task sub-agent models chosen by the user. Each falls back to DEFAULT_SUB_AGENT_MODEL. */
  subAgentModels?: { translation?: string; vision?: string; research?: string };
  enableWebSearch?: boolean;
  pastExamBlendRatio?: number;
  pastExamDigest?: string;
  pastExamSources?: WebSearchSource[];
  enabledTools?: ToolId[];
}

export function stripHtmlTags(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}
