import Dexie, { type Table } from 'dexie';
import { migrateLeitnerReviewItem, seedReviewItemsFromSessions } from '../lib/reviewQueue';

export type QuestionType =
  | 'mcq_single'
  | 'mcq_multi'
  | 'true_false'
  | 'numerical'
  | 'parametric'
  | 'fill_blank'
  | 'matching'
  | 'short_answer';

export interface MatchingPair {
  left: string;
  right: string;
}

export interface RubricKeyword {
  keyword: string;
  synonyms?: string[];
  weight: number;
}

export interface ExamSectionSpec {
  id: string;
  label: string;
  title: string;
  instructions?: string;
  questionTypes: QuestionType[];
  questionCount: number;
  marksPerQuestion: number;
  /** Deducted per wrong attempted answer, e.g. 0.25. Unanswered stays 0. */
  negativeMarks?: number;
  /** Advisory minutes printed on the section cover of a paper. */
  timeLimitMin?: number;
}

export interface ExamBlueprint {
  id?: string;
  name?: string;
  sections: ExamSectionSpec[];
  /** Derived from sections; stored so review/print don't recompute. */
  totalMarks: number;
  negativeMarking: boolean;
  /** Partial credit for multi-select (and used as a session-level flag). */
  partialCredit?: boolean;
}

export type DifficultyLevel = 'foundation' | 'exam_level' | 'challenging';
export type OutputLanguage = 'en' | 'my' | 'bilingual';

export interface ParametricVariableRange {
  min: number;
  max: number;
  step: number;
  unit?: string;
}

export interface ParametricSpec {
  variables: Record<string, ParametricVariableRange>;
  answerFormula: string;
  unit?: string;
  decimals?: number;
}

export interface SolutionStep {
  title: string;
  formula?: string;
  explanation: string;
}

export interface QuestionStats {
  timesSeen: number;
  timesCorrect: number;
  timesWrong: number;
  lastAttemptedAt?: number;
  bookmarked: boolean;
}

export type QuestionSourceType = 'notes' | 'past_exam_web' | 'hybrid';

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

export interface QuestionSourceReference {
  title: string;
  url?: string;
}

export interface WebSearchSourceItem {
  title: string;
  url: string;
  snippet?: string;
}

export interface DiagramHighlightPoint {
  xExpr: string;
  yExpr: string;
  label: string;
}

export interface DiagramNodeItem {
  id: string;
  label: string;
  x?: number;
  y?: number;
}

export interface DiagramEdgeItem {
  from: string;
  to: string;
  label?: string;
}

export interface DiagramSpec {
  kind: 'function_plot' | 'geometry_triangle' | 'vector_forces' | 'node_graph' | 'flow';
  title: string;
  fnExpression?: string;
  xDomain?: [number, number];
  yDomain?: [number, number];
  highlightPoints?: DiagramHighlightPoint[];
  labels?: Record<string, string>;
  nodes?: DiagramNodeItem[];
  edges?: DiagramEdgeItem[];
  /** Step-by-step walkthrough for kind 'flow': derivations, proofs, architectures. */
  steps?: StepDiagramStep[];
}

export interface StepDiagramStep {
  id: string;
  label: string;
  /** Shown once the step is revealed — the "why" of this line of the derivation. */
  detail?: string;
  /** The formula of this step, rendered as LaTeX when set. */
  latex?: string;
}

export interface StepDiagramEdge {
  from: string;
  to: string;
  label?: string;
}

/**
 * Interactive step-by-step diagram (React Flow canvas).
 *
 * `sequential` reveals one step at a time — a derivation the student walks through — while
 * `graph` shows the full topology (architecture, dependency graph) with pan/zoom.
 */
export interface StepDiagramSpec {
  title: string;
  mode: 'sequential' | 'graph';
  steps: StepDiagramStep[];
  edges?: StepDiagramEdge[];
}

export interface PlaygroundSliderSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
}

export interface InteractivePlaygroundSpec {
  title: string;
  description: string;
  sliders: PlaygroundSliderSpec[];
  outputFormula: string;
  outputLabel: string;
  outputUnit?: string;
  visualMode: 'function_curve' | 'bar_comparison' | 'geometry_scale';
  graphExpression?: string;
  /** Optional fixed horizontal range [min, max]; allows negative x. Defaults to an adaptive 0..N range. */
  xDomain?: [number, number];
  /** Optional fixed vertical range [min, max]. Defaults to an adaptive range. */
  yDomain?: [number, number];
}

export interface Eli5IntuitionSpec {
  analogyTitle: string;
  analogyBody: string;
  mentalModel: string;
  commonTrap: string;
}

export interface MemoryAidSpec {
  /** A short, memorable hook (acronym, rhyme, or image) for the key idea. */
  mnemonic: string;
  /** The one fact or rule the mnemonic encodes. */
  keyIdea: string;
}

export interface ExamStrategySpec {
  /** Suggested seconds to spend on this question in a timed exam. */
  targetSeconds: number;
  /** Fastest reliable route to the answer. */
  shortcut: string;
  /** When it is smarter to skip and return later (optional). */
  skipIf?: string;
}

export interface SocraticHintsSpec {
  nudge: string;
  conceptClue: string;
  derivationBlueprint: string;
}

export interface DistractorItem {
  option: string;
  explanation: string;
  misconception?: string;
}

export interface CodeRunnerSpec {
  language: 'python' | 'javascript' | 'typescript';
  code: string;
  testCases?: Array<{ input: string; output: string }>;
  timeComplexity?: string;
  spaceComplexity?: string;
  explanation?: string;
}

export interface UnitAnalysisSpec {
  dimension: string;
  siUnit: string;
  conversions?: Array<{ from: string; to: string; formula: string }>;
}

export interface FormulaSheetItem {
  name: string;
  latex: string;
  whenToUse: string;
  variablesMeaning: string;
}

export interface QuestionTranslation {
  questionText?: string;
  /** Same length/order as QuestionRecord.options */
  options?: string[];
  /** Same length/order as QuestionRecord.steps (formula stays language-neutral) */
  steps?: Array<{ title?: string; explanation?: string }>;
  answerRemark?: string;
  eli5Spec?: Partial<Eli5IntuitionSpec>;
  socraticHints?: Partial<SocraticHintsSpec>;
  playground?: {
    title?: string;
    description?: string;
    outputLabel?: string;
    sliderLabels?: string[];
  };
}

export interface RenderedTranslation {
  questionText?: string;
  steps?: SolutionStep[];
  answerRemark?: string;
  eli5Spec?: Partial<Eli5IntuitionSpec>;
  socraticHints?: Partial<SocraticHintsSpec>;
  playground?: QuestionTranslation['playground'];
  /** English option text -> translated option text */
  optionLabels?: Record<string, string>;
}

export interface QuestionRecord {
  id: string;
  bankId: string;
  serialCode: string;
  type: QuestionType;
  topic: string;
  difficulty: DifficultyLevel;
  questionText: string;
  options: string[];
  correctAnswer: string | string[];
  tolerance?: number;
  unit?: string;
  decimals?: number;
  answerRemark?: string;
  parametricSpec?: ParametricSpec;
  steps: SolutionStep[];
  sourceType?: QuestionSourceType;
  sourceReference?: QuestionSourceReference;
  diagramSpec?: DiagramSpec;
  playgroundSpec?: InteractivePlaygroundSpec;
  eli5Spec?: Eli5IntuitionSpec;
  socraticHints?: SocraticHintsSpec;
  distractorAnalysis?: DistractorItem[];
  codeRunnerSpec?: CodeRunnerSpec;
  unitAnalysis?: UnitAnalysisSpec;
  memoryAid?: MemoryAidSpec;
  examStrategy?: ExamStrategySpec;
  /** Per-language translations keyed by language code (see src/lib/languages.ts) */
  translations?: Record<string, QuestionTranslation>;
  /** Whether this question was reported/flagged by student or instructor */
  reported?: boolean;
  /** Default marks when this question is drawn without a blueprint section. */
  marks?: number;
  negativeMarks?: number;
  /** Matching-pairs payload (`type === 'matching'`). */
  pairs?: MatchingPair[];
  /** Offline keyword rubric (`type === 'short_answer'`). */
  rubric?: RubricKeyword[];
  minKeywords?: number;
  wordLimit?: number;
  stats: QuestionStats;
  createdAt: number;
}

export type StudentFamiliarity = 'beginner' | 'intermediate' | 'advanced';

export interface QuestionBankRecord {
  id: string;
  code: string;
  title: string;
  subject: string;
  description: string;
  outputLanguage: OutputLanguage;
  /** Extra translation languages generated for this bank (language codes) */
  languages?: string[];
  sourceSummary: string;
  questionCount: number;
  parametricCount: number;
  webSearchEnabled?: boolean;
  webSources?: WebSearchSourceItem[];
  enabledTools?: ToolId[];
  formulaSheet?: FormulaSheetItem[];
  /** Estimated OpenRouter cost (USD) shown before compiling */
  estimatedCostUsd?: number;
  /** Actual OpenRouter cost (USD) from research + generation, summed across appends */
  actualCostUsd?: number;
  /** Student's starting familiarity level for this bank (optional) */
  studentFamiliarity?: StudentFamiliarity;
  /** Student's favorite hobby or interest for customized analogies when stuck (optional) */
  studentHobby?: string;
  /** The student's real exam date for this bank (epoch ms); drives the countdown and readiness view. */
  examDate?: number;
  createdAt: number;
  updatedAt: number;
}

export interface InstantiatedExamItem {
  questionId: string;
  serialCode: string;
  type: QuestionType;
  topic: string;
  difficulty: DifficultyLevel;
  renderedQuestionText: string;
  shuffledOptions: string[];
  resolvedCorrectAnswer: string | string[];
  tolerance?: number;
  unit?: string;
  decimals?: number;
  answerRemark?: string;
  scratchpad?: string;
  mutatedVariables?: Record<string, number>;
  answerFormula?: string;
  renderedSteps: SolutionStep[];
  sourceType?: QuestionSourceType;
  sourceReference?: QuestionSourceReference;
  diagramSpec?: DiagramSpec;
  playgroundSpec?: InteractivePlaygroundSpec;
  eli5Spec?: Eli5IntuitionSpec;
  socraticHints?: SocraticHintsSpec;
  distractorAnalysis?: DistractorItem[];
  codeRunnerSpec?: CodeRunnerSpec;
  unitAnalysis?: UnitAnalysisSpec;
  memoryAid?: MemoryAidSpec;
  examStrategy?: ExamStrategySpec;
  renderedTranslations?: Record<string, RenderedTranslation>;
  userAnswer?: string | string[];
  /**
   * Options the student crossed out during the exam. Stores the canonical option strings
   * (`shuffledOptions` values, never translated labels), so they survive a reload, a resume and
   * a language switch. Autosaved with the answers.
   */
  eliminated?: string[];
  isCorrect?: boolean;
  flagged: boolean;
  checkedInPractice?: boolean;
  marks?: number;
  negativeMarks?: number;
  earnedMarks?: number;
  sectionId?: string;
  sectionLabel?: string;
  sectionTitle?: string;
  pairs?: MatchingPair[];
  rubric?: RubricKeyword[];
  minKeywords?: number;
  wordLimit?: number;
}

export type SelectionStrategy =
  | 'random'
  | 'unseen_wrong'
  | 'weak_topics'
  | 'bookmarked'
  | 'review'
  /** A practice paper made of exactly the questions missed on one finished paper. */
  | 'retry_missed';

/** A question scheduled for spaced-repetition retry (SM-2). Leaves the queue once mastered. */
export interface ReviewItemRecord {
  /** `${bankId}:${questionId}` — one queue entry per question. */
  id: string;
  bankId: string;
  questionId: string;
  /** SM-2 ease factor; starts at 2.5, drops on misses, rises on passes (clamped 1.3–3.0). */
  ease: number;
  /** Last scheduled interval in days; the next interval multiplies this by ease. */
  intervalDays: number;
  /** Consecutive correct answers since the last miss. */
  repetitions: number;
  /** Earliest timestamp the question should be drilled again. */
  dueAt: number;
  lastResult: 'correct' | 'wrong' | null;
  lastAttemptedAt?: number;
  createdAt: number;
}

/** One recurring misconception the tutor should keep in mind for this student. */
export interface MisconceptionEntry {
  topic: string;
  note: string;
  /** The question the misconception was observed on, when known. */
  questionId?: string;
  updatedAt: number;
}

/**
 * A flashcard with its own SM-2 schedule. Chat-saved cards, bank-derived cards and manual
 * entries share one table so "review my cards" has a single due queue; the scheduling fields
 * mirror ReviewItemRecord so the same SM-2 math applies.
 */
export interface FlashcardRecord {
  /** Deterministic: `fc-<hash of front+back>` — re-deriving a card never duplicates it. */
  id: string;
  bankId: string;
  front: string;
  back: string;
  topic?: string;
  source: 'chat' | 'bank' | 'manual';
  /** The bank question this card was derived from, when known. */
  questionId?: string;
  /** SM-2 state — see ReviewItemRecord. */
  ease: number;
  intervalDays: number;
  repetitions: number;
  dueAt: number;
  lastResult: 'correct' | 'wrong' | null;
  lastAttemptedAt?: number;
  createdAt: number;
}

/** Per-bank persistent learner profile injected into tutor chats (cross-thread memory). */
export interface LearnerMemoryRecord {
  /** Primary key — one memory record per question bank. */
  bankId: string;
  misconceptions: MisconceptionEntry[];
  /** AI-condensed rolling summary; raw entries past `condensedCount` are pending condensation. */
  summary?: string;
  /** How many of `misconceptions` are already folded into `summary`. */
  condensedCount?: number;
  updatedAt: number;
}

export interface ExamSessionRecord {
  id: string;
  bankId: string;
  bankTitle: string;
  mode: 'timed' | 'practice';
  selectionStrategy: SelectionStrategy;
  timeLimitSec: number;
  elapsedSec: number;
  startedAt: number;
  completedAt?: number;
  status: 'in_progress' | 'completed';
  /** True when the countdown reached 0:00 and the platform submitted the paper for the student. */
  autoSubmitted?: boolean;
  /**
   * Wall-clock anchor set when the student leaves the pre-start briefing card: the countdown
   * begins here. A session without it (freshly created) is still sitting on the briefing.
   */
  briefedAt?: number;
  /**
   * Seconds spent per question (keyed by questionId), accumulated while each item was open.
   * Autosaved while the paper is open (so a resume keeps it) and committed at finalize;
   * absent on legacy sessions and for items never opened. Hidden-tab time accrues to the open
   * item — consistent with the wall-clock honesty rule.
   */
  itemDwellSec?: Record<string, number>;
  /**
   * 0-based index of the question the student had open. Saved with autosave and on every move
   * between questions, so a resumed paper reopens where the student left it (clamped to the
   * paper length on read). Absent on legacy rows and fresh papers, which open at item 1.
   */
  currentIndex?: number;
  /**
   * Topic scope the paper was built from (drill a topic, or practise from a tutor
   * conversation). Retakes reuse it so they stay on the same topics.
   */
  topics?: string[];
  /** Marks earned. Legacy sessions without a blueprint store the count of correct items. */
  score: number;
  totalQuestions: number;
  blueprint?: ExamBlueprint;
  /** Maximum marks for this sitting. Absent on legacy rows — use `totalQuestions`. */
  totalMarks?: number;
  /** Same as totalMarks; kept so callers can read either name. */
  maxMarks?: number;
  earnedMarks?: number;
  items: InstantiatedExamItem[];
}

export interface EncryptedApiKeyEnvelope {
  algorithm: 'AES-256-GCM-NonExtractable';
  ivBase64: string;
  ciphertextBase64: string;
  maskedPreview: string;
  updatedAt: number;
}

export interface StoredCryptoKeyRecord {
  id: string;
  key: CryptoKey;
  algorithm: string;
  createdAt: number;
}

export interface AppSettings {
  id: string;
  encryptedOpenRouterKey: EncryptedApiKeyEnvelope | null;
  preferredModel: string;
  defaultOutputLanguage: OutputLanguage;
  defaultExamDurationMinutes: number;
}

export class PracticeExamDB extends Dexie {
  questionBanks!: Table<QuestionBankRecord, string>;
  questions!: Table<QuestionRecord, string>;
  examSessions!: Table<ExamSessionRecord, string>;
  settings!: Table<AppSettings, string>;
  cryptoKeys!: Table<StoredCryptoKeyRecord, string>;
  reviewItems!: Table<ReviewItemRecord, string>;
  learnerMemory!: Table<LearnerMemoryRecord, string>;
  flashcards!: Table<FlashcardRecord, string>;

  constructor() {
    super('PracticeExamBookletDB');
    this.version(1).stores({
      questionBanks: 'id, code, title, subject, createdAt, updatedAt',
      questions: 'id, bankId, serialCode, type, topic, difficulty, createdAt',
      examSessions: 'id, bankId, status, startedAt, completedAt',
      settings: 'id'
    });
    this.version(2).stores({
      questionBanks: 'id, code, title, subject, createdAt, updatedAt',
      questions: 'id, bankId, serialCode, type, topic, difficulty, createdAt',
      examSessions: 'id, bankId, status, startedAt, completedAt',
      settings: 'id',
      cryptoKeys: 'id'
    });
    this.version(3)
      .stores({
        questionBanks: 'id, code, title, subject, createdAt, updatedAt',
        questions: 'id, bankId, serialCode, type, topic, difficulty, createdAt',
        examSessions: 'id, bankId, status, startedAt, completedAt',
        settings: 'id',
        cryptoKeys: 'id',
        reviewItems: 'id, bankId, questionId, dueAt'
      })
      .upgrade(async (tx) => {
        // Seed the review queue by replaying exam history through the same rules the
        // live queue uses, so existing students open the drill to a populated queue
        // instead of starting from an empty one.
        const sessions = await tx.table('examSessions').toArray();
        const seeds = seedReviewItemsFromSessions(sessions, Date.now());
        if (seeds.length > 0) {
          await tx.table('reviewItems').bulkPut(seeds);
        }
      });
    this.version(4)
      .stores({
        questionBanks: 'id, code, title, subject, createdAt, updatedAt',
        questions: 'id, bankId, serialCode, type, topic, difficulty, createdAt',
        examSessions: 'id, bankId, status, startedAt, completedAt',
        settings: 'id',
        cryptoKeys: 'id',
        reviewItems: 'id, bankId, questionId, dueAt',
        learnerMemory: 'bankId'
      })
      .upgrade(async (tx) => {
        // Convert Leitner box records written under v3 to the SM-2 shape, preserving each
        // entry's due date. Records already carrying SM-2 fields pass through untouched.
        const review = await tx.table('reviewItems').toArray();
        const migrated = review.map(migrateLeitnerReviewItem);
        if (migrated.length > 0) await tx.table('reviewItems').bulkPut(migrated);
      });
    this.version(5).stores({
      questionBanks: 'id, code, title, subject, createdAt, updatedAt',
      questions: 'id, bankId, serialCode, type, topic, difficulty, createdAt',
      examSessions: 'id, bankId, status, startedAt, completedAt',
      settings: 'id',
      cryptoKeys: 'id',
      reviewItems: 'id, bankId, questionId, dueAt',
      learnerMemory: 'bankId',
      flashcards: 'id, bankId, dueAt'
    });
  }
}

export const db = new PracticeExamDB();

export async function getOrCreateSettings(): Promise<AppSettings> {
  const existing = (await db.settings.get('default')) as
    (AppSettings & { openRouterApiKey?: string }) | undefined;

  if (existing) {
    // Migrate legacy plaintext openRouterApiKey field out of IndexedDB if present
    if ('openRouterApiKey' in existing) {
      const legacyPlain = existing.openRouterApiKey || '';
      let encryptedEnvelope = existing.encryptedOpenRouterKey ?? null;
      if (legacyPlain.trim()) {
        const { encryptOpenRouterKey } = await import('../lib/secretVault');
        encryptedEnvelope = await encryptOpenRouterKey(legacyPlain);
      }
      const cleaned: AppSettings = {
        id: 'default',
        encryptedOpenRouterKey: encryptedEnvelope,
        preferredModel: existing.preferredModel || 'google/gemini-2.5-flash',
        defaultOutputLanguage: existing.defaultOutputLanguage || 'bilingual',
        defaultExamDurationMinutes: existing.defaultExamDurationMinutes || 30
      };
      await db.settings.put(cleaned);
      return cleaned;
    }
    return existing;
  }

  const initial: AppSettings = {
    id: 'default',
    encryptedOpenRouterKey: null,
    preferredModel: 'google/gemini-2.5-flash',
    defaultOutputLanguage: 'bilingual',
    defaultExamDurationMinutes: 30
  };
  await db.settings.put(initial);
  return initial;
}

export async function getDecryptedOpenRouterApiKey(): Promise<string> {
  const settings = await getOrCreateSettings();
  if (!settings.encryptedOpenRouterKey) return '';
  const { decryptOpenRouterKey } = await import('../lib/secretVault');
  return decryptOpenRouterKey(settings.encryptedOpenRouterKey);
}

/**
 * Key resolution with status: 'none' (no saved key), 'ok' (usable key), or 'unreadable' (a key is
 * saved but its ciphertext cannot be decrypted on this device — the non-extractable master key was
 * lost while the settings record survived). UI uses 'unreadable' to ask for a re-entry instead of
 * misleadingly claiming no key exists.
 */
export async function getOpenRouterKeyStatus(): Promise<{
  status: 'none' | 'ok' | 'unreadable';
  key: string;
}> {
  const settings = await getOrCreateSettings();
  const { resolveOpenRouterKeyStatus } = await import('../lib/secretVault');
  return resolveOpenRouterKeyStatus(settings.encryptedOpenRouterKey);
}
