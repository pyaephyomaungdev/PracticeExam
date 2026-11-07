import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageCircle,
  Send,
  X,
  Trash2,
  Sparkles,
  AlertCircle,
  Settings as SettingsIcon,
  Plus,
  PanelLeft,
  Square,
  RotateCcw,
  Pencil,
  Download,
  Target,
  FileText,
  Coins,
  ArrowRight,
  ArrowUpRight,
  Bookmark,
  BookmarkPlus,
  Calculator,
  Code2,
  Globe,
  Library,
  Search,
  Shapes,
  Sigma,
  Youtube
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ModelPicker } from './ui/ModelPicker';
import { ConfirmModal, EmptyNote, Spinner } from './ui';
import { ChatMarkdown } from './ChatMarkdown';
import { CopyButton } from './CopyButton';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  getDecryptedOpenRouterApiKey,
  getOpenRouterKeyStatus,
  getOrCreateSettings,
  db
} from '../db/database';
import { addBankCost, updateQuestionStats } from '../lib/bankStats';
import { saveChatFlashcardsToDeck } from '../lib/flashcards';
import { downloadTextFile } from '../lib/download';
import {
  ATTACHMENT_LIMITS,
  attachImagesToLastUserTurn,
  composeMessageContent,
  displayMessageContent,
  filesFromClipboard,
  imageDataUrls,
  isImageFile,
  prepareAttachments,
  toStoredAttachments,
  type ChatAttachment
} from '../lib/chatAttachments';
import { parseUploadedFile } from '../lib/documentParser';
import { STUDENT_SPEAKER, TUTOR_NAME, TUTOR_SPEAKER } from '../lib/tutorIdentity';
import { GraduationCap } from 'lucide-react';
import { parseChatVisuals } from '../lib/chatVisuals';
import { updateReviewQueueAfterExam } from '../lib/reviewQueue';
import { buildLearnerMemoryContext } from '../lib/learnerMemory';
import {
  ArtifactPreviewContext,
  ArtifactCardWrapper,
  ArtifactPreviewModal,
  ArtifactPreviewSplitPane,
  type ArtifactPreviewState
} from './ArtifactPreview';
import { LessonQuiz } from '../tools/lessonQuiz';
import { HtmlArtifactCard } from '../tools/htmlArtifacts';
import { EmbedArtifactCard } from '../tools/htmlArtifacts';
import { recordLessonAnswer } from '../lib/lessonProgress';
import { executeChatTool, type ChatToolCall } from '../lib/chatTools';
import {
  mergePathIntoTree,
  pathAfterSwitchingBranch,
  replayableToolAwareMessages,
  resolveActivePath
} from '../lib/chatStore';
import { AttachButton, AttachmentChips, DropHint } from './ChatAttachments';
import { cn } from '../lib/utils';
import {
  DEFAULT_MODEL_ID,
  FALLBACK_MODELS,
  estimateChatTurnCost,
  fetchOpenRouterModelCatalog,
  modelSupportsVision,
  resolveModelInfo,
  resolveModelInfoAsync,
  type ModelPricingInfo
} from '../lib/aiPricing';
import type { InstantiatedExamItem, QuestionRecord } from '../db/database';
import type { ChatVisual } from '../lib/chatVisuals';
import { ChatFlashcards } from './ChatFlashcards';
import { ChatCheckpoint } from './ChatCheckpoint';
import { InteractivePlaygroundCanvas } from '../tools/interactivePlayground';
import { QuestionDiagram } from '../tools/diagramGenerator';
import { SocraticHintLadderCard } from '../tools/socraticHintLadder';
import { Eli5IntuitionCard } from '../tools/eli5Intuition';
import { CodeRunnerSandboxCard } from '../tools/codeRunnerSandbox';
import { StepDiagramCard } from '../tools/stepDiagram';
import { FormulaCheatSheetPanel } from '../tools/formulaCheatSheet';
import { normalizeSolutionSteps } from '../lib/parametricEngine';
import { localizeItem } from '../lib/lang';
import {
  buildRollingSummary,
  createThread,
  deleteThread,
  deriveFallbackThreadTitle,
  getThread,
  addThreadCost,
  threadToMarkdown,
  listThreads,
  renameThread,
  replayableMessages,
  saveThreadFields,
  type ChatThread,
  type StoredChatMessage
} from '../lib/chatStore';

interface StudyChatPanelProps {
  /** Current question, or null when the student is browsing the bank overview. */
  item?: InstantiatedExamItem | null;
  bankId: string;
  bankTitle: string;
  subject?: string;
  topics: string[];
  /** Topics of questions already answered wrong in this session. */
  recentWrongTopics: string[];
  /** Bank-wide mastery derived from attempt stats, so the tutor can answer "what am I weak at?". */
  masterySummary?: string;
  displayLanguage: string;
  /** Whether the current answer has been revealed, so the tutor may discuss the solution. */
  answerRevealed: boolean;
  onClose: () => void;
  /** Hides only the dark title bar; thread controls stay available unless also hidden. */
  hideHeader?: boolean;
  /** Hides the conversation list and "new chat" controls (used in the exam's narrow column). */
  hideThreadControls?: boolean;
  /** The bank's questions, used to build guided prompts (easiest question, units, variants). */
  bankQuestions?: QuestionRecord[];
  /**
   * Jumps to a practice exam limited to these topics. The Study workspace passes this so a
   * conversation about "like terms" can become exercises on "like terms" in one click.
   */
  onPractiseTopic?: (topics: string[]) => void;
  /**
   * 'panel' (default): docked inside the study workspace rail or the exam column.
   * 'fullscreen': the ChatGPT-style full page (ChatFullscreenView) — the artifact preview
   * opens as a right split instead of a modal, and the frame provides back navigation.
   */
  variant?: 'panel' | 'fullscreen';
}

const REPLAY_TURNS = 12;
const SPEND_CAP_PREFIX = 'pe-chat-spend-cap:';
const SPEND_CAP_PRESETS: Array<{ label: string; value: number | null }> = [
  { label: 'No cap', value: null },
  { label: '$0.10', value: 0.1 },
  { label: '$0.25', value: 0.25 },
  { label: '$0.50', value: 0.5 },
  { label: '$1.00', value: 1.0 }
];

interface StreamEvent {
  type: 'delta' | 'done' | 'error' | 'tool_calls' | 'reasoning';
  text?: string;
  message?: string;
  modelUsed?: string;
  costUsd?: number;
  truncated?: boolean;
  calls?: ChatToolCall[];
}

/**
 * Models that rejected the tools parameter are remembered for the session; their turns stream
 * without tools (the pe: block system covers widget rendering either way).
 */
const chatToolUnsupportedModels = new Set<string>();

/** Bounded so a confused model cannot loop tool rounds (and their cost) forever. */
const MAX_TOOL_ROUNDS = 3;

const TOOL_CHIP_ICONS = {
  search: Search,
  calc: Calculator,
  code: Code2,
  bank: Library,
  artifact: Shapes,
  page: Globe,
  video: Youtube,
  formula: Sigma,
  card: BookmarkPlus
} as const;

/** Chip icon per tool — mirrors toolChipMeta in src/lib/chatTools.ts. */
function toolChipIcon(name: string) {
  switch (name) {
    case 'web_search':
      return TOOL_CHIP_ICONS.search;
    case 'calculator':
      return TOOL_CHIP_ICONS.calc;
    case 'run_javascript':
      return TOOL_CHIP_ICONS.code;
    case 'lookup_bank':
      return TOOL_CHIP_ICONS.bank;
    case 'create_artifact':
      return TOOL_CHIP_ICONS.artifact;
    case 'read_webpage':
      return TOOL_CHIP_ICONS.page;
    case 'youtube_transcript':
      return TOOL_CHIP_ICONS.video;
    case 'formula_sheet':
      return TOOL_CHIP_ICONS.formula;
    case 'save_flashcard':
      return TOOL_CHIP_ICONS.card;
    default:
      return TOOL_CHIP_ICONS.search;
  }
}

/**
 * ChatGPT-style tool chips: one compact chip per call ("Searched the web — 3 results"),
 * expanding to the arguments and the raw result on click. Rendered above the assistant's
 * reply text when the turn used tools.
 */
const ToolCallChips: React.FC<{
  calls: NonNullable<StoredChatMessage['toolCalls']>;
}> = ({ calls }) => {
  const [openId, setOpenId] = useState<string | null>(null);
  if (calls.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {calls.map((call) => {
        const Icon = toolChipIcon(call.name);
        const open = openId === call.id;
        return (
          <div key={call.id} className="min-w-0">
            <button
              type="button"
              onClick={() => setOpenId(open ? null : call.id)}
              aria-expanded={open}
              className="px-2 py-0.5 bg-white border border-hairline hover:border-ink font-mono-code text-caption font-bold text-pencil inline-flex items-center gap-1 cursor-pointer transition-colors max-w-full"
            >
              <Icon className="w-3 h-3 shrink-0 text-magenta" />
              <span className="truncate">{call.summary || call.name}</span>
            </button>
            {open && (
              <pre className="mt-1 p-2 bg-booklet border border-hairline text-micro leading-snug font-mono-code text-pencil overflow-auto max-h-44 whitespace-pre-wrap">
                {`→ ${call.name}(${call.argsJson})

${call.resultJson ?? '(no result)'}`}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
};

/**
 * One transcript row, memoized. During streaming every flush re-renders the list; the memo +
 * stable props keep UNCHANGED rows from reconciling at all — the streaming state updates keep
 * the same entry object identity for messages whose content did not change. The editing draft
 * is only passed to the row being edited, so other rows never see a changing prop.
 */
const MessageEntry: React.FC<{
  entry: StoredChatMessage;
  isPending: boolean;
  isStreaming: boolean;
  isEditing: boolean;
  editingDraft: string;
  onCommitEdit: (messageId: string) => void;
  onEditStart: (entry: StoredChatMessage) => void;
  onEditDraft: (draft: string) => void;
  onEditCancel: () => void;
  onSaveFlashcard: (content: string) => void;
  onRegenerate: (assistantMessageId: string) => void;
  bankId: string;
  bankTitle: string;
  onCheckpointCompleted: (
    messageId: string,
    result: { correct: number; total: number; missed: string[] }
  ) => void | Promise<void>;
  onAsk: (rawText?: string, options?: { history?: StoredChatMessage[] }) => Promise<void>;
  /** Quiz answers keyed by serialCode write into these real questions' stats. */
  bankQuestions?: QuestionRecord[];
  /** animate-text: soft rise-in on mount — passed only for the latest row, so thread
   * switches replay a single bubble instead of the whole transcript. */
  animateEntry?: boolean;
  /** True for the reply that is being written right now — drives the streaming caret. */
  isLiveReply?: boolean;
  /** Present when this message has siblings: the ChatGPT-style `< 2/3 >` branch controls. */
  branch?: { index: number; count: number; onSwitch: (direction: -1 | 1) => void };
}> = React.memo(
  ({
    entry,
    isPending,
    isStreaming,
    isEditing,
    editingDraft,
    animateEntry,
    isLiveReply,
    bankId,
    bankTitle,
    onCommitEdit,
    onEditStart,
    onEditDraft,
    onEditCancel,
    onSaveFlashcard,
    onRegenerate,
    onCheckpointCompleted,
    onAsk,
    bankQuestions,
    branch
  }) => {
    return (
      <div
        /**
         * Back-and-forth layout: the student's own words sit right, the tutor answers on
         * the left, so a long tutoring session reads as a dialogue instead of one wall of
         * text. Widths differ because tutor replies carry maths, diagrams and cards.
         */
        className={cn(
          'p-3 border border-ink shadow-tack',
          animateEntry && 'bubble-enter',
          entry.role === 'user'
            ? 'ml-auto max-w-[85%] bg-magenta-tint border-ink'
            : cn(
                'mr-auto max-w-[92%]',
                entry.error || (!isPending && entry.role === 'assistant' && !entry.content.trim())
                  ? 'bg-crimson-tint border-crimson'
                  : 'bg-white border-ink'
              )
        )}
      >
        <div className="flex items-start justify-between gap-2 mb-1">
          <div className="flex items-center gap-2">
            <div
              className={cn(
                'font-mono-code text-caption font-bold',
                entry.role === 'user'
                  ? 'text-magenta'
                  : entry.error || (!isPending && !entry.content.trim())
                    ? 'text-crimson'
                    : 'text-muted'
              )}
            >
              {entry.role === 'user'
                ? STUDENT_SPEAKER
                : entry.error || (!isPending && !entry.content.trim())
                  ? 'ERROR'
                  : TUTOR_SPEAKER}
            </div>
            {entry.role === 'assistant' &&
              typeof entry.costUsd === 'number' &&
              entry.costUsd > 0 && (
                <span
                  className="font-mono-code text-caption text-muted tabular-nums"
                  title={
                    entry.modelUsed
                      ? `Model: ${entry.modelUsed} · Cost: $${entry.costUsd.toFixed(5)}`
                      : `Message cost: $${entry.costUsd.toFixed(5)}`
                  }
                >
                  · ${entry.costUsd < 0.01 ? entry.costUsd.toFixed(4) : entry.costUsd.toFixed(3)}
                </span>
              )}
          </div>

          {!isPending && (
            <div className="flex items-center gap-2">
              {entry.content.trim() && (
                <CopyButton
                  text={entry.content}
                  title={entry.role === 'assistant' ? 'Copy this answer' : 'Copy your message'}
                />
              )}
              {entry.content.trim() && entry.role === 'assistant' && !entry.error && (
                <button
                  type="button"
                  onClick={() => onSaveFlashcard(entry.content)}
                  title="Save this explanation as a flashcard"
                  aria-label="Save this explanation as a flashcard"
                  className="min-h-6 min-w-6 inline-flex items-center justify-center font-mono-code text-caption font-bold text-muted hover:text-emerald cursor-pointer transition-colors"
                >
                  <Bookmark className="w-3 h-3" />
                </button>
              )}
              {/* Editing a question and resending is how you fix a typo, or ask the same
                      thing with more detail — without starting the conversation over. */}
              {entry.role === 'user' && !isStreaming && (
                <button
                  type="button"
                  onClick={() => {
                    onEditStart(entry);
                  }}
                  title="Edit and resend this question"
                  aria-label="Edit and resend this question"
                  className="min-h-6 min-w-6 inline-flex items-center justify-center font-mono-code text-caption font-bold text-muted hover:text-ink cursor-pointer transition-colors"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              )}
              {entry.role === 'assistant' && !isStreaming && (
                <button
                  type="button"
                  onClick={() => onRegenerate(entry.id)}
                  disabled={isStreaming}
                  title="Ask the tutor to redo this answer"
                  className="min-h-6 px-1 inline-flex items-center gap-1 font-mono-code text-caption font-bold text-muted hover:text-ink cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}
        </div>

        {isEditing ? (
          <div className="space-y-1.5">
            <textarea
              autoFocus
              rows={3}
              value={editingDraft}
              onChange={(e) => onEditDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  onCommitEdit(entry.id);
                }
                if (e.key === 'Escape') onEditCancel();
              }}
              aria-label="Edit your question"
              className="w-full px-2 py-1.5 bg-white border border-ink text-base sm:text-xs text-ink resize-none"
            />
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onCommitEdit(entry.id)}
                disabled={!editingDraft.trim()}
                className="px-2 py-1 bg-magenta hover:bg-magenta-deep disabled:opacity-40 text-white font-mono-code text-caption font-bold cursor-pointer"
              >
                Resend
              </button>
              <button
                type="button"
                onClick={onEditCancel}
                className="px-2 py-1 bg-white border border-hairline hover:border-ink font-mono-code text-caption font-bold text-pencil cursor-pointer"
              >
                Cancel
              </button>
              {/* Resend creates a sibling branch; the original replies stay reachable. */}
              <span className="font-mono-code text-caption text-muted">
                Sends as a new branch — the original stays under ‹ ›.
              </span>
            </div>
          </div>
        ) : isPending ? (
          <div className="flex items-center gap-1.5 text-muted font-mono-code text-xs">
            <Spinner className="w-3.5 h-3.5" />
            Thinking…
          </div>
        ) : !entry.content.trim() ? (
          <div className="p-2.5 bg-crimson-tint border border-crimson flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs text-crimson">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>The tutor returned an empty reply.</span>
            </div>
            {!isStreaming && (
              <button
                type="button"
                onClick={() => onRegenerate(entry.id)}
                className="px-2.5 py-1 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack font-mono-code text-caption font-bold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Retry</span>
              </button>
            )}
          </div>
        ) : (
          <div className="text-xs sm:text-sm text-ink space-y-2.5">
            {branch && branch.count > 1 && (
              <div className="flex items-center gap-1 font-mono-code text-micro font-bold text-muted">
                {/* Branch browsing is paused while a reply streams: the guarded finalize would
                    otherwise yank the transcript back to the streaming branch (CORRECTNESS-12). */}
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => branch.onSwitch(-1)}
                  aria-label="Previous branch"
                  className="min-h-6 min-w-6 px-1 inline-flex items-center justify-center hover:text-magenta cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-muted"
                >
                  ‹
                </button>
                <span>
                  {branch.index + 1}/{branch.count}
                </span>
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => branch.onSwitch(1)}
                  aria-label="Next branch"
                  className="min-h-6 min-w-6 px-1 inline-flex items-center justify-center hover:text-magenta cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-muted"
                >
                  ›
                </button>
              </div>
            )}
            {entry.toolCalls && entry.toolCalls.length > 0 && (
              <ToolCallChips calls={entry.toolCalls} />
            )}
            <ChatMarkdown
              text={displayMessageContent(entry.content, Boolean(entry.attachments?.length))}
              /* animate-text: tutor replies reveal block-by-block as they stream; student
                 messages and replayed history stay still so only new content moves. The
                 newest row also animates when a reply arrives in one shot (no token stream). */
              animateBlocks={
                entry.role === 'assistant' && !entry.error && (isLiveReply || animateEntry)
              }
              streaming={isStreaming && isLiveReply && entry.role === 'assistant' && !entry.error}
              renderVisual={(visual) => {
                if (visual.kind === 'playground') {
                  return (
                    <ArtifactCardWrapper visual={visual} title={visual.spec.title}>
                      <InteractivePlaygroundCanvas spec={visual.spec} />
                    </ArtifactCardWrapper>
                  );
                }
                if (visual.kind === 'diagram') {
                  return (
                    <ArtifactCardWrapper visual={visual} title={visual.spec.title}>
                      <QuestionDiagram spec={visual.spec} />
                    </ArtifactCardWrapper>
                  );
                }
                if (visual.kind === 'steps') {
                  return (
                    <ArtifactCardWrapper visual={visual} title={visual.spec.title}>
                      <StepDiagramCard spec={visual.spec} />
                    </ArtifactCardWrapper>
                  );
                }
                if (visual.kind === 'hints') {
                  return <SocraticHintLadderCard hints={visual.hints} />;
                }
                if (visual.kind === 'eli5') {
                  return (
                    <ArtifactCardWrapper visual={visual} title={visual.spec.analogyTitle}>
                      <Eli5IntuitionCard spec={visual.spec} />
                    </ArtifactCardWrapper>
                  );
                }
                if (visual.kind === 'code_runner') {
                  return (
                    <ArtifactCardWrapper visual={visual} title="Code reference">
                      <CodeRunnerSandboxCard spec={visual.spec} />
                    </ArtifactCardWrapper>
                  );
                }
                if (visual.kind === 'formulas') {
                  return (
                    <ArtifactCardWrapper visual={visual} title="Formula sheet">
                      <FormulaCheatSheetPanel formulas={visual.formulas} defaultOpen />
                    </ArtifactCardWrapper>
                  );
                }
                if (visual.kind === 'quiz') {
                  return (
                    <ArtifactCardWrapper visual={visual} title={visual.title}>
                      <LessonQuiz
                        title={visual.title}
                        questions={visual.questions}
                        onAnswered={(q, correct) => {
                          // Same progress machinery as lesson quizzes: serialCode-matched
                          // answers feed the real stats and the SM-2 review queue.
                          void recordLessonAnswer(
                            bankId,
                            q.serialCode,
                            correct,
                            bankQuestions ?? []
                          );
                        }}
                      />
                    </ArtifactCardWrapper>
                  );
                }
                if (visual.kind === 'html') {
                  return <HtmlArtifactCard title={visual.title} html={visual.html} height={300} />;
                }
                if (visual.kind === 'embed') {
                  return <EmbedArtifactCard title={visual.title} url={visual.url} height={300} />;
                }

                if (visual.kind === 'followups') {
                  // Tappable next-step chips under the reply. Disabled mid-stream so a click
                  // can't race the reply that is still forming.
                  return (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {visual.suggestions.map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          disabled={isStreaming}
                          onClick={() => {
                            if (isStreaming) return;
                            void onAsk(suggestion);
                          }}
                          className="px-2.5 py-1 bg-white border border-ink shadow-tack hover:bg-magenta-tint active:shadow-press active:translate-x-[1px] active:translate-y-[1px] disabled:opacity-50 font-mono-code text-caption font-bold text-ink inline-flex items-center gap-1 cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none text-left"
                        >
                          <ArrowUpRight className="w-3 h-3 shrink-0 text-magenta" />
                          <span>{suggestion}</span>
                        </button>
                      ))}
                    </div>
                  );
                }

                if (visual.kind === 'checkpoint') {
                  return (
                    <ArtifactCardWrapper visual={visual} title={visual.title}>
                      <ChatCheckpoint
                        title={visual.title}
                        questions={visual.questions}
                        savedResult={entry.checkpointResult}
                        onComplete={(result) => {
                          void onCheckpointCompleted(entry.id, result);
                        }}
                        onAnswered={(result) => {
                          // Let the student continue the lesson from the check itself.
                          if (result.correct < result.total) {
                            void onAsk(
                              `I got ${result.correct} of ${result.total} on your check. Please explain the ones I missed: ${result.missed.join('; ')}`
                            );
                          }
                        }}
                      />
                    </ArtifactCardWrapper>
                  );
                }
                if (visual.kind === 'flashcards') {
                  return (
                    <ArtifactCardWrapper visual={visual} title="Flashcards">
                      <ChatFlashcards
                        cards={visual.cards}
                        title="Flashcards from this answer"
                        bankId={bankId}
                        bankTitle={bankTitle}
                      />
                    </ArtifactCardWrapper>
                  );
                }
                // html/embed render above; anything else has no chat rendering.
                return null;
              }}
            />

            {/* Stream interrupted mid-answer: partial text is preserved above, and the student
                    can either continue from where it broke or retry the whole question. */}
            {entry.interrupted && !isStreaming && (
              <div className="p-2.5 bg-crimson-tint border border-crimson space-y-2">
                <div className="flex items-start gap-1.5 text-xs text-crimson">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Stream interrupted ({entry.errorMessage || 'network error'}). Partial answer
                    saved — you can continue or retry below.
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void onAsk(
                        'Please continue your previous answer from the exact point where it was interrupted.'
                      )
                    }
                    className="px-2.5 py-1 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack font-mono-code text-caption font-bold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    Continue answer <ArrowRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRegenerate(entry.id)}
                    className="px-2.5 py-1 bg-white hover:bg-booklet border border-ink shadow-tack font-mono-code text-caption font-bold text-ink inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" /> Retry
                  </button>
                </div>
              </div>
            )}

            {/* Error bubble when no text arrived before failure */}
            {entry.error && !isStreaming && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => onRegenerate(entry.id)}
                  className="px-2.5 py-1 bg-white hover:bg-booklet border border-ink shadow-tack font-mono-code text-caption font-bold text-ink inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3 h-3" /> Retry
                </button>
              </div>
            )}

            {/* Truncated reply (finish_reason === 'length') */}
            {entry.truncated && !isStreaming && (
              <div className="p-2.5 bg-amber-tint border border-amber flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-amber-deep flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-amber shrink-0" />
                  Reply reached the token limit — click continue to keep reading.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void onAsk(
                      'Please continue your explanation and derivation from where it was cut off.'
                    )
                  }
                  className="px-2.5 py-1 bg-amber hover:bg-amber-deep border border-ink shadow-tack font-mono-code text-caption font-bold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  Continue answer <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Attachments the student sent with this message. Images show a thumbnail so the
                transcript still makes sense after a reload, when the pixels are long gone. */}
        {entry.attachments && entry.attachments.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 mt-1.5" aria-label="Attachments">
            {entry.attachments.map((attachment) => (
              <li
                key={attachment.id}
                className="flex items-center gap-1.5 px-1 py-0.5 bg-white border border-hairline"
              >
                {attachment.dataUrl ? (
                  <img
                    src={attachment.dataUrl}
                    alt={attachment.name}
                    className="w-6 h-6 object-cover border border-hairline"
                  />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-muted" />
                )}
                <span className="font-mono-code text-caption text-pencil max-w-[140px] truncate">
                  {attachment.name}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
);

// Memoized: docking inside ExamSessionView means the per-second exam clock re-renders the
// parent tree — equal props must bail out before the ~2.8k-line panel body re-runs.
export const StudyChatPanel: React.FC<StudyChatPanelProps> = React.memo(
  ({
    item,
    bankId,
    bankTitle,
    subject,
    topics,
    recentWrongTopics,
    masterySummary,
    displayLanguage,
    answerRevealed,
    onClose,
    hideHeader = false,
    hideThreadControls = false,
    bankQuestions,
    onPractiseTopic,
    variant = 'panel'
  }) => {
    const navigate = useNavigate();
    void variant; // consumed by the artifact-preview split (Phase B); the frame differs outside

    const [threads, setThreads] = useState<ChatThread[]>([]);
    const [activeId, setActiveId] = useState<string | null>(null);
    const [messages, setMessages] = useState<StoredChatMessage[]>([]);
    const [input, setInput] = useState('');
    const [isStreaming, setIsStreaming] = useState(false);
    const [model, setModel] = useState(DEFAULT_MODEL_ID);
    const [modelCatalog, setModelCatalog] = useState<ModelPricingInfo[]>(FALLBACK_MODELS);
    const [hasKey, setHasKey] = useState<boolean | null>(null);
    /**
     * Why `hasKey` is false: 'none' (no key saved) or 'unreadable' (a saved key exists but its
     * ciphertext cannot be decrypted on this device — the non-extractable master key was lost).
     * The gate uses this to ask for a re-entry instead of claiming no key exists.
     */
    const [keyStatus, setKeyStatus] = useState<'none' | 'ok' | 'unreadable'>('none');
    const [tutorKeyInput, setTutorKeyInput] = useState('');
    const [tutorKeyState, setTutorKeyState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
      'idle'
    );
    const saveInlineTutorKey = async () => {
      const trimmed = tutorKeyInput.trim();
      if (!trimmed || tutorKeyState === 'saving') return;
      setTutorKeyState('saving');
      try {
        const { encryptOpenRouterKey } = await import('../lib/secretVault');
        const encrypted = await encryptOpenRouterKey(trimmed);
        const settings = await getOrCreateSettings();
        await db.settings.put({ ...settings, encryptedOpenRouterKey: encrypted });
        setTutorKeyInput('');
        setTutorKeyState('saved');
        setKeyStatus('ok');
        // The gate is keyed off `hasKey`, not `keyStatus`. Without this the amber panel stayed up
        // saying "Add your OpenRouter key to start" while a key had just been saved.
        setHasKey(true);
      } catch {
        setTutorKeyState('error');
      }
    };
    /** One-line confirmation after a tutor explanation is saved to the bank's flashcard deck. */
    const [savedFlashcardNotice, setSavedFlashcardNotice] = useState<string | null>(null);
    const [showThreads, setShowThreads] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Id of the student message being edited in place, if any. */
    const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
    const [editingDraft, setEditingDraft] = useState('');
    /** Files picked, dropped or pasted but not yet sent. */
    const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
    const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
    const [isDraggingFiles, setIsDraggingFiles] = useState(false);
    /** True while a dropped document is being parsed, so Send cannot fire with a half-built message. */
    const [isPreparing, setIsPreparing] = useState(false);
    /**
     * Whether the selected model can accept images.
     *
     * Resolved from the live OpenRouter catalog rather than assumed: attaching a screenshot to a
     * text-only model produces a routing error *after* the image has been prepared, and reads to the
     * student as "the app is broken". Unknown models resolve to false.
     */
    const [visionEnabled, setVisionEnabled] = useState<boolean | null>(null);
    const [spendCapUsd, setSpendCapUsd] = useState<number | null>(() => {
      // Guarded like lang.ts: in restricted-privacy modes even ACCESSING window.localStorage
      // throws — a truthiness check on the property does not survive that (round-7 gap G2).
      try {
        if (typeof window === 'undefined') return null;
        const raw = window.localStorage.getItem(`${SPEND_CAP_PREFIX}${bankId}`);
        const parsed = raw ? Number(raw) : NaN;
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
      } catch {
        return null;
      }
    });
    const currentBank = useLiveQuery(() => db.questionBanks.get(bankId), [bankId]);
    // Cross-thread learner memory: past misconceptions from every exam and checkpoint.
    const learnerMemoryRecord = useLiveQuery(() => db.learnerMemory.get(bankId), [bankId]);

    // Canvas-style artifact preview: the panel owns the state so it can mount the right surface
    // (right split in the full-page chat, modal over the docked panel).
    const [previewArtifact, setPreviewArtifact] = useState<ArtifactPreviewState | null>(null);

    const bottomRef = useRef<HTMLDivElement>(null);
    const scrollViewportRef = useRef<HTMLDivElement>(null);
    const userScrolledUpRef = useRef(false);
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const abortRef = useRef<AbortController | null>(null);
    const [threadDeleteTarget, setThreadDeleteTarget] = useState<ChatThread | null>(null);
    /** Mirrors isOverSpendCap (computed further down) for handleSend, which is defined first. */
    const spendCapBlockedRef = useRef(false);
    const [isOnline, setIsOnline] = useState(
      () => typeof navigator === 'undefined' || navigator.onLine !== false
    );
    useEffect(() => {
      const goOnline = () => setIsOnline(true);
      const goOffline = () => setIsOnline(false);
      window.addEventListener('online', goOnline);
      window.addEventListener('offline', goOffline);
      return () => {
        window.removeEventListener('online', goOnline);
        window.removeEventListener('offline', goOffline);
      };
    }, []);
    // Live-region text for "the reply is done" (only "Tutor is writing" was ever announced).
    const [replyFinishedNotice, setReplyFinishedNotice] = useState('');
    const wasStreamingRef = useRef(false);
    useEffect(() => {
      if (isStreaming) {
        setReplyFinishedNotice('');
      } else if (wasStreamingRef.current && !error) {
        setReplyFinishedNotice('Tutor finished replying.');
      }
      wasStreamingRef.current = isStreaming;
    }, [isStreaming, error]);
    /**
     * Mirrors `activeId` so `persist` always sees the thread it just created.
     *
     * Without this, the first message creates a thread and the second message (sent before React
     * re-renders) sees `activeId === null` and creates a second thread — splitting one conversation
     * into two history entries.
     */
    const activeIdRef = useRef<string | null>(null);
    const threadsRef = useRef<ChatThread[]>([]);
    /**
     * Every message node of the active thread, including off-branch ones. `messages` (render
     * state) is the visible PATH; edits and regenerations add siblings to the tree instead of
     * destroying the other branch.
     */
    const treeRef = useRef<StoredChatMessage[]>([]);
    /**
     * Live mirror of `isStreaming` for event listeners.
     *
     * The thread-reload handler is registered once and closes over the first render, so it can never
     * see the current `isStreaming` state. Without this ref it re-read the stored thread and called
     * `setMessages` in the middle of a reply, wiping the optimistic bubbles the stream was writing
     * into — the question appeared late, nothing streamed, and only a reload showed the answer.
     */
    const isStreamingRef = useRef(false);

    useEffect(() => {
      activeIdRef.current = activeId;
    }, [activeId]);

    useEffect(() => {
      isStreamingRef.current = isStreaming;
    }, [isStreaming]);

    useEffect(() => {
      threadsRef.current = threads;
    }, [threads]);

    useEffect(() => {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const raw = window.localStorage.getItem(`${SPEND_CAP_PREFIX}${bankId}`);
      const parsed = raw ? Number(raw) : NaN;
      setSpendCapUsd(Number.isFinite(parsed) && parsed > 0 ? parsed : null);
    }, [bankId]);

    const updateSpendCap = (nextCap: number | null) => {
      setSpendCapUsd(nextCap);
      if (typeof window !== 'undefined' && window.localStorage) {
        try {
          if (nextCap === null) {
            window.localStorage.removeItem(`${SPEND_CAP_PREFIX}${bankId}`);
          } else {
            window.localStorage.setItem(`${SPEND_CAP_PREFIX}${bankId}`, String(nextCap));
          }
        } catch {
          /* ignore quota errors */
        }
      }
    };

    // Preferred model + whether an API key exists + live model catalog.
    useEffect(() => {
      let cancelled = false;
      (async () => {
        const settings = await db.settings.get('default');
        if (!cancelled && settings?.preferredModel) setModel(settings.preferredModel);
        const { status } = await getOpenRouterKeyStatus();
        if (!cancelled) {
          setKeyStatus(status);
          setHasKey(status === 'ok');
        }
        const catalog = await fetchOpenRouterModelCatalog().catch(() => FALLBACK_MODELS);
        if (!cancelled && catalog.length > 0) setModelCatalog(catalog);
        // A saved preference for a model that no longer exists (retired, or a stale/typo'd id)
        // would fail every request with "not available" — fall back to the default once the
        // live catalog confirms it is gone.
        if (!cancelled && settings?.preferredModel) {
          const known = catalog.some((m) => m.id === settings.preferredModel);
          const fallbackKnown = FALLBACK_MODELS.some((m) => m.id === settings.preferredModel);
          if (!known && !fallbackKnown) {
            setModel(DEFAULT_MODEL_ID);
            await db.settings.put({ ...settings, preferredModel: DEFAULT_MODEL_ID });
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }, []);

    /**
     * Re-check vision support whenever the model changes.
     *
     * The catalog is fetched once and cached by `aiPricing`, so switching models is cheap; the guard
     * matters because a student can flip from Gemini to a text-only model while an image is pending.
     */
    useEffect(() => {
      let cancelled = false;
      void resolveModelInfoAsync(model)
        .then((info) => {
          if (!cancelled) setVisionEnabled(modelSupportsVision(info));
        })
        .catch(() => {
          if (!cancelled) setVisionEnabled(false);
        });
      return () => {
        cancelled = true;
      };
    }, [model]);

    /**
     * Drops pending images when the model can no longer read them.
     *
     * Otherwise a student attaches a screenshot, switches to a text-only model, and sends — the
     * request fails at the provider with a message that has nothing to do with what they did.
     */
    useEffect(() => {
      if (visionEnabled !== false) return;
      setAttachments((prev) => {
        if (!prev.some((a) => a.kind === 'image')) return prev;
        setAttachmentNotice(
          'Image removed: the selected model cannot read images. Switch to a VISION model, or attach a PDF/text file.'
        );
        return prev.filter((a) => a.kind !== 'image');
      });
    }, [visionEnabled]);

    // Load saved conversations for this bank and open the most relevant one.
    useEffect(() => {
      let cancelled = false;
      (async () => {
        const stored = await listThreads(bankId);
        if (cancelled) return;
        setThreads(stored);
        threadsRef.current = stored;
        if (stored.length === 0) return;

        // Prefer the thread anchored to this question, so reopening the tutor resumes the
        // conversation about the question the student is looking at.
        const forQuestion = item ? stored.find((t) => t.questionId === item.questionId) : undefined;
        const chosen = forQuestion ?? stored[0];
        setActiveId(chosen.id);
        activeIdRef.current = chosen.id;
        setMessages(chosen.messages);
      })();
      return () => {
        cancelled = true;
      };
      // Re-run only when the bank or the question changes, not on every keystroke.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [bankId, item?.questionId]);

    /**
     * React to the conversation rail: it can start a new thread, open an existing one, or delete
     * the active one. The rail owns the list UI, so the panel mirrors it here.
     */
    useEffect(() => {
      const reload = async () => {
        const stored = await listThreads(bankId);

        /**
         * While a reply is streaming, the in-memory transcript is the only correct one.
         *
         * `persist()` dispatches this event on *every* save, so without this the reload lands
         * mid-stream and replaces the optimistic user bubble and the partial answer with the stored
         * copy. The throttled token flush then writes into a message id that no longer exists, so the
         * reply appears to stop streaming entirely — and only a reload (which reads the finished,
         * persisted answer) brings it back.
         *
         * Checked twice on purpose: `listThreads` awaits IndexedDB, and `isStreaming` can become true
         * during that await (send starts, then a queued event fires). Checking only before the await
         * would still let a stale snapshot through.
         */
        if (isStreamingRef.current) return;

        setThreads(stored);
        threadsRef.current = stored;

        const stillExists = stored.find((t) => t.id === activeIdRef.current);
        if (stillExists) {
          // Refresh the transcript in case the thread was continued elsewhere — but never during a
          // reply, which may have started while the read above was in flight.
          if (!isStreamingRef.current) setMessages(stillExists.messages);
          return;
        }
        if (isStreamingRef.current) return;

        if (stored.length > 0) {
          setActiveId(stored[0].id);
          activeIdRef.current = stored[0].id;
          setMessages(stored[0].messages);
        } else {
          setActiveId(null);
          activeIdRef.current = null;
          setMessages([]);
        }
      };

      const handler = () => void reload();
      window.addEventListener('study-chat-threads-changed', handler);
      return () => window.removeEventListener('study-chat-threads-changed', handler);
    }, [bankId]);

    /**
     * Opens a specific conversation on request from the rail.
     *
     * The rail lives in the workspace's left column and the transcript here, so the two coordinate
     * through a window event. Without this the rail's "click a conversation" did nothing: the
     * workspace never passed `onOpenThread`, so the optional call was a silent no-op.
     */
    useEffect(() => {
      const open = async (event: Event) => {
        const detail = (event as CustomEvent<{ threadId?: string | null }>).detail;
        if (!detail) return;

        // Abandon any in-flight reply before switching transcripts.
        abortRef.current?.abort();
        // Clear the mirror with the state, or the reload guard would stay latched and the new
        // thread's transcript could never be read back in.
        isStreamingRef.current = false;
        setIsStreaming(false);

        if (!detail.threadId) {
          setMessages([]);
          setActiveId(null);
          activeIdRef.current = null;
          return;
        }

        const thread = await getThread(detail.threadId);
        if (!thread) return;
        setActiveId(thread.id);
        activeIdRef.current = thread.id;
        treeRef.current = thread.messages;
        setMessages(resolveActivePath(thread.messages, thread.activeLeafId));
      };

      window.addEventListener('study-chat-open-thread', open);
      return () => window.removeEventListener('study-chat-open-thread', open);
    }, []);

    const handleViewportScroll = useCallback((event: React.UIEvent<HTMLDivElement>) => {
      const el = event.currentTarget;
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      userScrolledUpRef.current = distanceFromBottom > 90;
    }, []);

    useEffect(() => {
      if (userScrolledUpRef.current) return;
      bottomRef.current?.scrollIntoView({
        behavior: isStreaming ? 'auto' : 'smooth',
        block: 'end'
      });
    }, [messages, isStreaming]);

    /**
     * Announce which conversation is open, so the section header and the conversation rail can show
     * its title.
     *
     * Deliberately a different event from `study-chat-open-thread`: that one asks this panel to
     * switch transcripts, and echoing it back would make the panel abort its own reply.
     */
    useEffect(() => {
      const active = activeId ? threads.find((t) => t.id === activeId) : null;
      const announce = () => {
        window.dispatchEvent(
          new CustomEvent('study-chat-active-thread', {
            detail: { threadId: activeIdRef.current, title: active?.title ?? null }
          })
        );
      };
      announce();

      /**
       * A rail mounted *after* this announcement (the mobile drawer, which only exists while open)
       * would otherwise miss it and fall back to "newest thread" — marking the wrong conversation as
       * active while a different transcript is on screen. Answering the request fixes that without
       * polling or duplicating state.
       */
      window.addEventListener('study-chat-request-active', announce);
      return () => window.removeEventListener('study-chat-request-active', announce);
    }, [activeId, threads]);

    /**
     * Applies a new title locally as well as in storage.
     *
     * `renameThread` only writes to IndexedDB; the header reads the title from component state, so
     * without this the rail would update (it re-reads on the change event) while the section header
     * kept showing "New conversation" until a reload.
     */
    const applyThreadTitle = useCallback(async (threadId: string, title: string) => {
      await renameThread(threadId, title);
      threadsRef.current = threadsRef.current.map((t) => (t.id === threadId ? { ...t, title } : t));
      setThreads(threadsRef.current);
      window.dispatchEvent(new Event('study-chat-threads-changed'));
    }, []);

    /**
     * Replaces the placeholder title with one the model derives from the first message.
     *
     * Returns false when the model could not be reached (no key, offline, bad JSON) so the caller
     * can install a short fallback — a conversation must never stay labelled "New conversation".
     */
    const nameThread = useCallback(
      async (threadId: string, firstMessage: string): Promise<boolean> => {
        try {
          const apiKey = await getDecryptedOpenRouterApiKey();
          if (!apiKey) return false;

          const response = await fetch('/api/study-chat/title', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-OpenRouter-Key': apiKey },
            body: JSON.stringify({ firstMessage, subject, model })
          });
          if (!response.ok) return false;

          const data = (await response.json()) as { title?: string | null; costUsd?: number };
          const title = data?.title?.trim();
          if (!title) return false;

          await applyThreadTitle(threadId, title);

          if (data.costUsd && data.costUsd > 0) {
            await addBankCost(bankId, data.costUsd);
            await addThreadCost(threadId, data.costUsd);
          }
          return true;
        } catch {
          return false;
        }
      },
      [bankId, subject, model, applyThreadTitle]
    );

    const persist = useCallback(
      (nextMessages: StoredChatMessage[], threadId: string | null, seedTitle?: string) => {
        const id = threadId ?? activeIdRef.current;
        const existing = id ? threadsRef.current.find((t) => t.id === id) : null;
        const thread: ChatThread =
          existing ??
          createThread(bankId, {
            ...(item
              ? {
                  questionId: item.questionId,
                  questionLabel: `${item.serialCode} · ${item.topic}`
                }
              : {})
          });

        const rollingSummary = buildRollingSummary(nextMessages, REPLAY_TURNS);
        // `nextMessages` is the visible PATH; the tree keeps every branch. The leaf of the path
        // is recorded so a reload reopens exactly the branch the student was reading.
        const mergedTree = mergePathIntoTree(treeRef.current, nextMessages);
        treeRef.current = mergedTree;
        const updated: ChatThread = {
          ...thread,
          /**
           * The title is written by the model from the first message (see `nameThread`), never a
           * copy of what the student typed — a pasted question is unreadable in the narrow rail.
           * Until the model answers we keep a neutral placeholder, and a manual rename is never
           * overwritten.
           */
          title: thread.title,
          messages: mergedTree,
          activeLeafId: nextMessages[nextMessages.length - 1]?.id,
          ...(rollingSummary ? { rollingSummary } : {})
        };

        /**
         * Field-level, queued write: the transcript comes from component state (which may
         * deliberately re-save an equal-length reply or drop the empty bubble on stop), so the
         * stale-trim guard is bypassed with replaceMessages — the per-thread queue plus the
         * field-level merge is what stops a concurrent cost update or rename from reverting this
         * save, not length comparisons. Creation fields mirror the whole-record construction above.
         */
        void saveThreadFields(updated.id, {
          messages: updated.messages,
          replaceMessages: true,
          activeLeafId: updated.activeLeafId,
          ...(existing
            ? {}
            : {
                title: updated.title,
                create: {
                  bankId: updated.bankId,
                  createdAt: updated.createdAt,
                  ...(item
                    ? {
                        questionId: item.questionId,
                        questionLabel: `${item.serialCode} · ${item.topic}`
                      }
                    : {})
                }
              })
        });
        // Let the conversation rail (which lists threads) refresh without prop drilling.
        window.dispatchEvent(new Event('study-chat-threads-changed'));
        activeIdRef.current = updated.id;
        threadsRef.current = [updated, ...threadsRef.current.filter((t) => t.id !== updated.id)];
        setThreads(threadsRef.current);
        if (!id) setActiveId(updated.id);

        // Name a conversation once, from the message that started it. A thread the rail created
        // ahead of time ("+ New conversation") is still empty here, so an empty transcript counts
        // as new — otherwise that path never got an AI title. A manual rename is never overwritten.
        const needsName =
          Boolean(seedTitle) &&
          (!existing || existing.messages.length === 0) &&
          (!thread.title.trim() || thread.title === 'New conversation');

        if (needsName && seedTitle) {
          const fallback = deriveFallbackThreadTitle({
            firstMessage: seedTitle,
            topics,
            subject,
            questionTopic: item?.topic
          });
          // Install the deterministic fallback immediately so there is zero latency or blank
          // placeholder, then let the AI title refine it when available.
          void applyThreadTitle(updated.id, fallback);
          void nameThread(updated.id, seedTitle).then((named) => {
            if (named) return;
            void applyThreadTitle(updated.id, fallback);
          });
        }
      },
      [bankId, item, topics, subject, nameThread, applyThreadTitle]
    );

    const startNewThread = () => {
      abortRef.current?.abort();
      setMessages([]);
      setActiveId(null);
      activeIdRef.current = null;
      setError(null);
      setShowThreads(false);
      inputRef.current?.focus();
    };

    const openThread = (thread: ChatThread) => {
      abortRef.current?.abort();
      setActiveId(thread.id);
      activeIdRef.current = thread.id;
      setMessages(thread.messages);
      setError(null);
      setShowThreads(false);
    };

    const removeThread = async (thread: ChatThread) => {
      // A reply still streaming into this thread would otherwise keep writing to it.
      if (thread.id === activeId) abortRef.current?.abort();
      await deleteThread(thread.id);
      const remaining = threads.filter((t) => t.id !== thread.id);
      setThreads(remaining);
      if (activeId === thread.id) {
        if (remaining.length > 0) {
          setActiveId(remaining[0].id);
          treeRef.current = remaining[0].messages;
          setMessages(resolveActivePath(remaining[0].messages, remaining[0].activeLeafId));
        } else {
          setActiveId(null);
          setMessages([]);
        }
      }
    };

    const buildContext = useCallback(() => {
      const localized = item ? localizeItem(item, displayLanguage) : null;
      const conversationSummary = buildRollingSummary(messages, REPLAY_TURNS);
      const memory = buildLearnerMemoryContext(learnerMemoryRecord);
      return {
        bankTitle,
        subject,
        topics: topics.slice(0, 40),
        displayLanguage,
        recentWrongTopics: recentWrongTopics.slice(0, 12),
        masterySummary,
        studentFamiliarity: currentBank?.studentFamiliarity,
        studentHobby: currentBank?.studentHobby,
        ...(memory.summary || memory.recentNotes.length > 0 ? { learnerMemory: memory } : {}),
        ...(conversationSummary ? { conversationSummary } : {}),
        currentQuestion:
          localized && item
            ? {
                serialCode: localized.serialCode,
                type: localized.type,
                topic: localized.topic,
                difficulty: localized.difficulty,
                questionText: localized.renderedQuestionText,
                options: localized.shuffledOptions,
                // Never leak the answer before the student has checked it in practice mode.
                correctAnswer: answerRevealed ? localized.resolvedCorrectAnswer : undefined,
                unit: localized.unit,
                answerRemark: answerRevealed ? localized.answerRemark : undefined,
                steps: answerRevealed
                  ? normalizeSolutionSteps(localized.renderedSteps).map((s) => ({
                      title: s.title,
                      explanation: s.explanation,
                      formula: s.formula
                    }))
                  : undefined
              }
            : undefined
      };
    }, [
      item,
      displayLanguage,
      bankTitle,
      subject,
      topics,
      recentWrongTopics,
      masterySummary,
      answerRevealed,
      messages,
      currentBank,
      learnerMemoryRecord
    ]);

    /**
     * Sends a message and streams the reply.
     *
     * The assistant message is created empty and appended token-by-token, so the student sees the
     * answer forming instead of waiting on a spinner for the whole reply.
     */
    const handleSend = useCallback(
      async (
        rawText?: string,
        options?: { history?: StoredChatMessage[]; branchParentId?: string }
      ) => {
        // Every send path goes through here (Retry, teach-back, suggestions, Resend, checkpoint
        // follow-ups), so the spend cap is enforced here instead of only on the Send button.
        if (spendCapBlockedRef.current) {
          setError(
            'You reached the chat spend cap for this bank. Raise or remove it in the model menu to keep chatting.'
          );
          return;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setError(`You're offline. Reconnect to the internet to ask ${TUTOR_NAME}.`);
          return;
        }
        const typed = (rawText ?? input).trim();
        // A pasted screenshot with no caption is a complete question on its own.
        const pending = options?.history ? [] : attachments;
        if ((!typed && pending.length === 0) || isStreaming) return;
        const text = composeMessageContent(typed, pending);

        // Regenerating rewinds the transcript to just before the failed/unsatisfying answer, so the
        // caller passes the shortened history instead of letting us append to the full one.
        const base = options?.history ?? messages;

        const apiKey = await getDecryptedOpenRouterApiKey();
        if (!apiKey) {
          // No key: refuse quietly. The composer is replaced by a key gate, so this only fires
          // if the key vanished mid-session — never persist an error-only conversation.
          setHasKey(false);
          setError(null);
          return;
        }

        const userMessage: StoredChatMessage = {
          id: `u-${Date.now()}`,
          role: 'user',
          content: text,
          // Branching: an edit-and-resend names the SAME parent as the message it edits, so the
          // new turn becomes a sibling instead of destroying the other branch.
          parentId:
            options?.branchParentId ?? (base.length > 0 ? base[base.length - 1].id : undefined),
          createdAt: Date.now(),
          // Only ids, names and thumbnails are stored — never the raw text of a parsed file, which
          // is already inside `content` and would double the transcript size.
          ...(pending.length > 0 ? { attachments: toStoredAttachments(pending) } : {})
        };
        let assistantMessage: StoredChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: '',
          parentId: userMessage.id,
          createdAt: Date.now()
        };

        let history = [...base, userMessage];
        userScrolledUpRef.current = false;
        // CORRECTNESS-09: the stream may settle AFTER the student switched threads (the switch
        // aborts the request, but an in-flight chunk can still settle the fetch). Every
        // transcript-replacing setMessages — starting with the optimistic append below, which
        // sits after the await on key decryption — must check that the thread the reply belongs
        // to is still the one on screen. Persisting to `activeId` (the thread the reply belongs
        // to) stays unconditional — the saved transcript is correct either way.
        const isCurrentThread = () => activeIdRef.current === activeId;
        if (isCurrentThread()) setMessages([...history, assistantMessage]);
        setInput('');
        setAttachments([]);
        /**
         * Set the mirror synchronously, before the state update commits.
         *
         * `persist()` dispatches its change event on the very next line, and an effect that syncs the
         * ref runs only after the render — so a listener firing in between would still read `false`
         * and reload the transcript out from under the stream.
         */
        isStreamingRef.current = true;
        setIsStreaming(true);
        setError(null);

        // Persist the student's question immediately to IndexedDB.
        // Do NOT persist the empty assistant placeholder: if the page is refreshed or network drops
        // before any tokens arrive, persisting an empty assistant message poisons IndexedDB with
        // a permanent blank bubble.
        persist(history, activeId, text);

        const controller = new AbortController();
        abortRef.current = controller;

        /**
         * Declared outside the `try` so the abort path can see how much had streamed. Stopping used
         * to throw the partial answer away — and because the empty placeholder had already been
         * persisted, reloading showed a blank bubble.
         */
        let acc = '';
        let cost = 0;
        // Throttle the token→state flush: without this, every SSE delta re-renders the whole
        // transcript (and re-parses every message), and a long conversation freezes mid-stream.
        // acc stays the source of truth; the visible state mirrors it ~10×/second. Declared here
        // (outside try) so the catch path can also cancel + flush.
        let flushTimer: ReturnType<typeof setTimeout> | null = null;
        const flushAcc = () => {
          flushTimer = null;
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantMessage.id ? { ...m, content: acc } : m))
          );
        };
        let truncated = false;
        let modelUsed: string | undefined;
        /**
         * How much of the reply this model spent thinking before writing anything.
         *
         * Reasoning models (common among free endpoints) stream their chain of thought first. If
         * the stream ends with reasoning but no answer, the student needs to be told that — the
         * generic "empty reply" made a working request look broken.
         */
        let reasoningChars = 0;

        try {
          // Tool-calling loop: the model may answer directly or request tools; calls are executed
          // here in the browser and the turn is re-requested with the results attached. `acc`,
          // `cost`, `truncated` and `modelUsed` (declared below) carry the final round's outcome.
          let toolsForModel = !chatToolUnsupportedModels.has(model);
          let round = 0;
          toolRound: for (;;) {
            acc = '';
            const response = await fetch('/api/study-chat?stream=1', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-OpenRouter-Key': apiKey
              },
              signal: controller.signal,
              body: JSON.stringify({
                model,
                ...(toolsForModel ? { tools: true } : {}),
                // The newest turn carries its images as multimodal parts; older turns are text only.
                messages: attachImagesToLastUserTurn(
                  (toolsForModel
                    ? replayableToolAwareMessages(history, REPLAY_TURNS + 2)
                    : replayableMessages(history, REPLAY_TURNS)) as Array<{
                    role: string;
                    content: string;
                  }>,
                  imageDataUrls(round === 0 ? pending : [])
                ),
                context: buildContext()
              })
            });

            if (!response.ok) {
              const body = await response.text();
              let message = body.slice(0, 300);
              try {
                message = JSON.parse(body)?.error || message;
              } catch {
                /* keep the slice */
              }
              throw new Error(message);
            }
            if (!response.body) throw new Error('The tutor returned an empty stream.');

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            const applyDelta = (delta: string) => {
              acc += delta;
              if (flushTimer === null) {
                flushTimer = setTimeout(flushAcc, 90);
              }
            };

            outer: for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';

              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed.startsWith('data:')) continue;
                const payload = trimmed.slice(5).trim();
                if (!payload) continue;
                let event: StreamEvent;
                try {
                  event = JSON.parse(payload);
                } catch {
                  continue;
                }

                if (event.type === 'delta' && event.text) {
                  applyDelta(event.text);
                } else if (event.type === 'reasoning' && event.text) {
                  // Reasoning is not part of the answer: it stays out of the saved transcript but
                  // proves the model is alive, so a long think does not look like a hang.
                  reasoningChars += event.text.length;
                } else if (event.type === 'error') {
                  // A model without tool support often rejects the `tools` parameter outright:
                  // remember it and retry this round in fallback mode before surfacing the error.
                  if (toolsForModel && /tool/i.test(event.message || '')) {
                    chatToolUnsupportedModels.add(model);
                    toolsForModel = false;
                    continue toolRound;
                  }
                  throw new Error(event.message || 'The tutor could not answer.');
                } else if (event.type === 'tool_calls') {
                  if (event.modelUsed) modelUsed = event.modelUsed;
                  if (round >= MAX_TOOL_ROUNDS) {
                    throw new Error(
                      'The tutor tried to run too many tools in one reply. Try asking again.'
                    );
                  }
                  // Run every call now; chips render from the persisted tool turn below.
                  const executed = await Promise.all(
                    (Array.isArray(event.calls) ? event.calls : []).map(async (call) => {
                      const outcome = await executeChatTool(call.name, call.argsJson, {
                        bankQuestions: bankQuestions ?? [],
                        openArtifact: (visual, title) => setPreviewArtifact({ visual, title }),
                        formulaSheet: currentBank?.formulaSheet,
                        bankId
                      });
                      return { ...call, resultJson: outcome.resultJson, summary: outcome.summary };
                    })
                  );
                  if (flushTimer !== null) {
                    clearTimeout(flushTimer);
                    flushTimer = null;
                  }
                  flushAcc();
                  // Text the model emitted before calling tools stays visible as that turn's body.
                  const toolTurn: StoredChatMessage = {
                    id: `a-${Date.now()}-t${round}`,
                    role: 'assistant',
                    content: acc,
                    toolCalls: executed,
                    // The tool turn takes over the placeholder's place in the tree; the next
                    // placeholder chains from it.
                    parentId: assistantMessage.parentId,
                    createdAt: Date.now(),
                    ...(modelUsed ? { modelUsed } : {})
                  };
                  history = [...history, toolTurn];
                  if (isCurrentThread()) setMessages(history);
                  persist(history, activeId);

                  assistantMessage = {
                    id: `a-${Date.now()}-r${round}`,
                    role: 'assistant',
                    content: '',
                    parentId: toolTurn.id,
                    createdAt: Date.now()
                  };
                  if (isCurrentThread()) setMessages([...history, assistantMessage]);
                  round += 1;
                  continue toolRound;
                } else if (event.type === 'done') {
                  if (typeof event.costUsd === 'number') cost += event.costUsd;
                  if (event.truncated) truncated = true;
                  if (event.modelUsed) modelUsed = event.modelUsed;
                  break outer;
                }
              }
            }

            // Stream closed without an explicit done frame — fall through to finalization.
            break;
          }

          // If no text arrived at all, treat it as a failure rather than saving a blank answer.
          if (!acc.trim()) {
            throw new Error(
              reasoningChars > 0
                ? `This model spent its whole reply budget on reasoning (about ${Math.round(reasoningChars / 4)} tokens) and never wrote an answer. Pick a non-reasoning model, or a paid one with more headroom.`
                : 'The tutor returned an empty reply. Try again or pick a different model.'
            );
          }
          // Cancel the pending throttle tick and flush the tail so the last tokens are on screen
          // (and in the store) the moment the stream ends.
          if (flushTimer !== null) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
          flushAcc();

          // Persist the finished reply so it survives navigation and reload.
          const finished: StoredChatMessage[] = [
            ...history,
            {
              ...assistantMessage,
              content: acc,
              ...(truncated ? { truncated: true } : {}),
              ...(cost > 0 ? { costUsd: cost } : {}),
              ...(modelUsed ? { modelUsed } : {})
            }
          ];
          if (isCurrentThread()) setMessages(finished);
          persist(finished, activeId, text);

          if (cost > 0) {
            // Two ledgers: the bank's running total, and this conversation's own share.
            await addBankCost(bankId, cost);
            // Book the spend against the thread the reply belongs to — activeIdRef may already
            // point at a different conversation if the student switched mid-stream.
            const threadId = activeId;
            if (threadId) {
              await addThreadCost(threadId, cost);
              threadsRef.current = threadsRef.current.map((t) =>
                t.id === threadId ? { ...t, costUsd: (t.costUsd ?? 0) + cost } : t
              );
              setThreads(threadsRef.current);
            }
          }
        } catch (err) {
          /**
           * Stopping is not failing. Keep whatever had already streamed so the half-answer the
           * student chose to keep is still there after a reload — and mark it so it is not silently
           * mistaken for a complete reply.
           */
          if (flushTimer !== null) {
            clearTimeout(flushTimer);
            flushTimer = null;
          }
          if (err instanceof DOMException && err.name === 'AbortError') {
            // Nothing had arrived yet: keep the question but drop the empty bubble, so the stored
            // transcript is not a blank answer the student cannot tell apart from a broken one.
            const stopped: StoredChatMessage[] = acc
              ? [...history, { ...assistantMessage, content: `${acc}\n\n_(stopped)_` }]
              : history;
            if (isCurrentThread()) setMessages(stopped);
            persist(stopped, activeId);
          } else {
            const message = err instanceof Error ? err.message : 'The tutor could not be reached.';
            setError(message);
            // Preserve partial streamed text when a network/stream error occurs mid-reply,
            // instead of destroying what the student was already reading.
            const failed: StoredChatMessage[] = acc.trim()
              ? [
                  ...history,
                  {
                    ...assistantMessage,
                    interrupted: true,
                    errorMessage: message,
                    content: acc
                  }
                ]
              : [
                  ...history,
                  {
                    id: assistantMessage.id,
                    role: 'assistant' as const,
                    error: true,
                    errorMessage: message,
                    createdAt: Date.now(),
                    content: message
                  }
                ];
            if (isCurrentThread()) setMessages(failed);
            persist(failed, activeId, text);
          }
        } finally {
          abortRef.current = null;
          // Clear the mirror before the state update, for the same reason as above: the finish also
          // persists, and that dispatch must be allowed to refresh the list afterwards.
          isStreamingRef.current = false;
          setIsStreaming(false);
          inputRef.current?.focus();
        }
      },
      [
        input,
        isStreaming,
        messages,
        model,
        buildContext,
        persist,
        activeId,
        bankId,
        // Without these the callback closes over the first render's empty attachment list, so a
        // pasted screenshot silently sends nothing.
        attachments,
        // Tool executions read these: without them a send right after bankQuestions/currentBank
        // loaded (or refreshed via mastery-updated) would run tools against the stale snapshot.
        bankQuestions,
        currentBank?.formulaSheet
      ]
    );

    /**
     * Re-runs the question that produced a given answer.
     *
     * The old handler sent the *answer* back as a new user message, so regenerating turned the
     * tutor's explanation into something the student appeared to have said. This rewinds the
     * transcript to the user turn that prompted the answer and re-sends that.
     */
    // Stable identities for MessageEntry's memo: a streaming flush or an unrelated state flip
    // must not re-render every transcript row just because these closures moved (DEBT-02).
    const regenerate = useCallback(
      (assistantMessageId: string) => {
        const index = messages.findIndex((m) => m.id === assistantMessageId);
        if (index <= 0) return;
        // Walk back to the closest user turn; anything after it is what we are redoing.
        let userIndex = index - 1;
        while (userIndex >= 0 && messages[userIndex].role !== 'user') userIndex -= 1;
        if (userIndex < 0) return;

        const question = messages[userIndex].content;
        const rewound = messages.slice(0, userIndex);
        // Branching: the regenerated answer becomes a SIBLING of the old one (same parent), and
        // the old answer stays navigable via the branch arrows.
        void handleSend(question, {
          history: rewound,
          branchParentId: messages[userIndex].parentId
        });
      },
      [messages, handleSend]
    );

    const stopStreaming = () => {
      abortRef.current?.abort();
      // The abort path in handleSend also clears this, but Stop must unblock reloads immediately —
      // otherwise a stop followed by a conversation switch could refuse to load the new transcript.
      isStreamingRef.current = false;
      setIsStreaming(false);
    };

    /**
     * Persists a completed checkpoint result into both the chat message and the bank's Dexie
     * question mastery stats so `summarizeMastery` and the tutor's weak-topic awareness stay real.
     */
    /** Edit start/cancel are tiny state flips — kept stable so MessageEntry rows don't re-render. */
    const startEdit = useCallback((entry: StoredChatMessage) => {
      setEditingMessageId(entry.id);
      // Edit the student's own words, not the attachment markers.
      setEditingDraft(displayMessageContent(entry.content, Boolean(entry.attachments?.length)));
    }, []);
    const cancelEdit = useCallback(() => setEditingMessageId(null), []);

    const handleCheckpointCompleted = useCallback(
      async (messageId: string, result: { correct: number; total: number; missed: string[] }) => {
        const checkpointResult = {
          ...result,
          completedAt: Date.now()
        };
        setMessages((prev) => {
          const next = prev.map((m) => (m.id === messageId ? { ...m, checkpointResult } : m));
          persist(next, activeIdRef.current);
          return next;
        });

        try {
          const targetQuestionId =
            item?.questionId ??
            threadsRef.current.find((t) => t.id === activeIdRef.current)?.questionId ??
            bankQuestions?.[0]?.id;
          if (targetQuestionId) {
            const wrongCount = Math.max(0, result.total - result.correct);
            // Transactional stats patch: cannot revert concurrent finalize increments.
            await updateQuestionStats(targetQuestionId, (q) => ({
              timesSeen: (q.stats?.timesSeen || 0) + result.total,
              timesCorrect: (q.stats?.timesCorrect || 0) + result.correct,
              timesWrong: (q.stats?.timesWrong || 0) + wrongCount,
              lastAttemptedAt: Date.now(),
              bookmarked: Boolean(q.stats?.bookmarked)
            }));
            // Any missed checkpoint answer earns the target question a spaced-repetition
            // retry; a clean pass only advances an entry that already exists. Deliberately
            // outside the stats write above — queue slips are advisory, stats are not.
            try {
              await updateReviewQueueAfterExam(bankId, [
                { questionId: targetQuestionId, isCorrect: wrongCount === 0 }
              ]);
            } catch {
              /* queue updates are advisory */
            }
            window.dispatchEvent(new Event('study-chat-mastery-updated'));
          }
        } catch {
          /* ignore IndexedDB write errors */
        }
      },
      [item?.questionId, bankQuestions, persist, bankId]
    );

    /**
     * Rescues conversations that are still stuck on the placeholder title.
     *
     * "+ New conversation" saves an empty thread immediately, and an interrupted first reply can
     * leave a thread with content but no name. Both showed as "New conversation" forever, with no
     * way back once the student left the screen.
     */
    useEffect(() => {
      const unnamed = threads.filter(
        (t) => (!t.title.trim() || t.title === 'New conversation') && t.messages.length > 0
      );
      if (unnamed.length === 0) return;

      let cancelled = false;
      (async () => {
        for (const thread of unnamed) {
          const firstUser = thread.messages.find((m) => m.role === 'user' && m.content.trim());
          if (!firstUser) continue;
          const named = await nameThread(thread.id, firstUser.content);
          if (cancelled) return;
          if (!named) {
            await applyThreadTitle(
              thread.id,
              deriveFallbackThreadTitle({
                firstMessage: firstUser.content,
                topics,
                subject,
                questionTopic: item?.topic
              })
            );
          }
        }
      })();
      return () => {
        cancelled = true;
      };
      // Keyed on the thread count: naming on every message change would cost an API call each.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [threads.length]);

    /**
     * Resends an edited question, discarding everything after it.
     *
     * Editing only makes sense as a rewind: the tutor's next answer must not be built on a reply to
     * a question that no longer exists. Keeping the tail would leave two contradicting explanations
     * in the same transcript.
     */
    const submitEdit = useCallback(
      (messageId: string) => {
        const next = editingDraft.trim();
        const index = messages.findIndex((m) => m.id === messageId);
        if (!next || index < 0) {
          setEditingMessageId(null);
          return;
        }
        setEditingMessageId(null);
        // Branching: the edited turn is a new sibling of the original — the old branch survives.
        void handleSend(next, {
          history: messages.slice(0, index),
          branchParentId: messages[index].parentId
        });
      },
      [editingDraft, messages, handleSend]
    );

    /**
     * Adds files to the pending message.
     *
     * Documents go through the same parser the bank compiler uses, so a worksheet reads the same way
     * whether it became questions or was attached to a question. Images are downscaled first.
     */
    const addFiles = useCallback(
      async (files: File[]) => {
        if (files.length === 0) return;
        setAttachmentNotice(null);

        /**
         * Images need a vision model; documents do not. Filtering by kind (rather than blocking the
         * attach button outright) is what lets a student still attach a PDF while on a text-only
         * model — the tutor can read that perfectly well.
         */
        const hasImages = files.some((f) => isImageFile(f));
        const allowed = visionEnabled ? files : files.filter((f) => !isImageFile(f));

        if (hasImages && visionEnabled === false) {
          setAttachmentNotice(
            'This model cannot read images. Switch to a VISION model to attach a screenshot, or attach a PDF/text file instead.'
          );
        }
        if (allowed.length === 0) return;

        setIsPreparing(true);
        try {
          const added = await prepareAttachments(allowed, attachments, {
            parseFile: async (file) => {
              const parsed = await parseUploadedFile(file);
              // The parser returns far more than text (page ranges, YouTube ids); only the extracted
              // text is relevant to a chat attachment.
              return { text: parsed.extractedText };
            },
            onNotice: (message) => setAttachmentNotice(message)
          });
          if (added.length > 0) {
            setAttachments((prev) => [...prev, ...added].slice(0, ATTACHMENT_LIMITS.maxCount));
          }
        } finally {
          setIsPreparing(false);
        }
      },
      [attachments, visionEnabled]
    );

    const removeAttachment = (id: string) => {
      setAttachments((prev) => prev.filter((a) => a.id !== id));
    };

    /**
     * Saves the open conversation as a Markdown file.
     *
     * Uses the in-memory messages rather than the stored thread: the student can export a reply that
     * just finished streaming, before it has round-tripped through IndexedDB.
     */
    const exportConversation = () => {
      const thread = activeId ? threads.find((t) => t.id === activeId) : null;
      if (!thread) return;
      const safeName =
        thread.title
          .replace(/[^\p{L}\p{N}\s-]/gu, '')
          .trim()
          .replace(/\s+/g, '-')
          .slice(0, 60) || 'conversation';
      downloadTextFile(
        `${safeName}.md`,
        threadToMarkdown({ ...thread, messages }, bankTitle),
        'text/markdown;charset=utf-8'
      );
    };

    /**
     * Saves a tutor explanation into the bank's "flashcards" artefact so it outlives the chat.
     * Front: the question the student asked (or the reply's first line). Back: the explanation,
     * with pe:* visual blocks stripped (they render as [[VISUAL]] markers in plain text).
     */
    const saveMessageAsFlashcard = useCallback(
      (content: string) => {
        const parsed = parseChatVisuals(content);
        const back = parsed.text.replace(/\[\[VISUAL:\d+\]\]/g, '').trim();
        const sourceQuestion = [...messages].reverse().find((m) => m.role === 'user');
        const front = sourceQuestion
          ? displayMessageContent(sourceQuestion.content, false)
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 180) || 'Tutor explanation'
          : (parsed.text.split('\n').find((l) => l.trim()) ?? 'Tutor explanation')
              .trim()
              .slice(0, 180);
        if (!back.trim()) return;
        saveChatFlashcardsToDeck(bankId, [{ front, back: back.slice(0, 1500), topic: 'Tutor' }]);
        setSavedFlashcardNotice('Saved to your Flashcards deck — Study mode → Flashcards.');
        window.dispatchEvent(new Event('study-flashcards-saved'));
        setTimeout(() => setSavedFlashcardNotice(null), 4000);
      },
      [bankId, messages]
    );

    /**
     * Topics worth practising right now.
     *
     * Derived from the bank rather than from the model's prose: matching against the known topic
     * list means the practice exam can never be scoped to a topic that does not exist.
     */
    const practiseTopics = useMemo(() => {
      if (!bankQuestions || bankQuestions.length === 0) return [];
      const haystack = messages
        .slice(-6)
        .map((m) => m.content)
        .join(' ')
        .toLowerCase();
      if (!haystack.trim()) return [];

      const known = Array.from(new Set(bankQuestions.map((q) => q.topic).filter(Boolean)));
      const mentioned = known.filter((topic) => haystack.includes(topic.toLowerCase()));
      if (mentioned.length > 0) return mentioned.slice(0, 3);

      // Nothing named explicitly: fall back to the question the thread was started from.
      const anchored = item?.topic ?? threads.find((t) => t.id === activeId)?.questionLabel;
      const topic = anchored ? known.find((k) => anchored.includes(k)) : undefined;
      return topic ? [topic] : [];
    }, [bankQuestions, messages, item?.topic, threads, activeId]);

    const selectedModelInfo = useMemo(
      () => resolveModelInfo(model, modelCatalog),
      [model, modelCatalog]
    );

    const bankChatSpendUsd = useMemo(
      () => threads.reduce((sum, t) => sum + (t.costUsd ?? 0), 0),
      [threads]
    );

    const activeThreadCostUsd = useMemo(() => {
      const activeThread = activeId ? threads.find((t) => t.id === activeId) : null;
      const msgSum = messages.reduce((sum, m) => sum + (m.costUsd ?? 0), 0);
      return Math.max(activeThread?.costUsd ?? 0, msgSum);
    }, [activeId, threads, messages]);

    const estimatedNextTurnUsd = useMemo(() => {
      const historyChars = messages
        .slice(-REPLAY_TURNS)
        .reduce((sum, m) => sum + m.content.length, 0);
      const attachmentChars = attachments.reduce(
        (sum, a) => sum + (a.kind === 'file' ? (a.text?.length ?? 0) : 0),
        0
      );
      const imageCount = attachments.filter((a) => a.kind === 'image').length;
      return estimateChatTurnCost({
        inputChars: input.length,
        historyChars,
        attachmentChars,
        imageCount,
        model: selectedModelInfo
      });
    }, [input.length, messages, attachments, selectedModelInfo]);

    const isOverSpendCap = spendCapUsd !== null && bankChatSpendUsd >= spendCapUsd;
    spendCapBlockedRef.current = isOverSpendCap;

    /**
     * The bank-level empty state offers ONE primary action derived from the student's real
     * attempt history (weakest topics first), plus at most two quiet alternatives. The former
     * seven-equal-buttons wall was blank-page paralysis.
     */
    const primarySuggestion = item
      ? null
      : recentWrongTopics.length > 0
        ? `I keep getting ${recentWrongTopics[0]} wrong — walk me through it from the basics.`
        : 'What should I revise first in this bank?';

    /**
     * Question-level chat keeps its four contextual suggestions (they describe THIS question).
     * Only the bank-level empty state needed the de-cluttering.
     */
    const secondarySuggestions = item
      ? answerRevealed
        ? [
            'Why is this the answer?',
            'Where would I lose marks on this question?',
            currentBank?.studentHobby
              ? `Explain this question using an analogy from ${currentBank.studentHobby}`
              : 'Explain step 2 in simpler words.',
            `What else in ${item.topic} should I revise?`
          ]
        : [
            'What concept does this question test?',
            'Give me a hint without the answer.',
            currentBank?.studentHobby
              ? `Explain the intuition via ${currentBank.studentHobby}`
              : 'What formula am I expected to know here?',
            `What else in ${item.topic} should I revise?`
          ]
      : [
          'Make me a two-day revision plan.',
          currentBank?.studentHobby
            ? `Summarize key concepts using analogies from ${currentBank.studentHobby}`
            : 'What is the most common mistake in this course?'
        ];

    const chatColumn = (
      <div
        className={cn(
          'flex flex-col h-full bg-white',
          variant === 'fullscreen' ? 'flex-1 min-w-0' : ''
        )}
      >
        {/* Conversation toolbar. Present whenever thread controls are enabled — including when the
          dark header is hidden — so "conversations" and "new chat" never disappear. */}
        {!hideThreadControls && (
          <div
            className={cn(
              'shrink-0 px-2 py-1.5 flex items-center justify-between gap-2 border-b border-hairline',
              hideHeader ? 'bg-white' : 'bg-ink-raised text-booklet border-b-pencil'
            )}
          >
            <button
              type="button"
              onClick={() => setShowThreads((v) => !v)}
              aria-pressed={showThreads}
              aria-label="Conversations"
              title="Conversations"
              className={cn(
                'inline-flex items-center gap-1.5 whitespace-nowrap min-w-0 font-mono-code text-caption font-bold px-1.5 py-1 cursor-pointer transition-colors',
                hideHeader
                  ? showThreads
                    ? 'text-magenta bg-magenta-tint'
                    : 'text-pencil hover:text-magenta'
                  : 'hover:bg-pencil'
              )}
            >
              <PanelLeft className="w-3.5 h-3.5" />
              CONVERSATIONS ({threads.length})
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {activeThreadCostUsd > 0 && (
                <span
                  className={cn(
                    'font-mono-code text-caption tabular-nums whitespace-nowrap px-1.5 py-0.5 border',
                    hideHeader
                      ? 'bg-booklet border-hairline text-muted'
                      : 'bg-ink border-pencil text-border'
                  )}
                  title="Total AI cost for this conversation"
                >
                  $
                  {activeThreadCostUsd < 0.01
                    ? activeThreadCostUsd.toFixed(4)
                    : activeThreadCostUsd.toFixed(3)}
                </span>
              )}
              {activeId && (
                <button
                  type="button"
                  onClick={exportConversation}
                  title="Save this conversation as Markdown"
                  aria-label="Save this conversation as Markdown"
                  className={cn(
                    'inline-flex items-center gap-1 font-mono-code text-caption font-bold px-1.5 py-1 cursor-pointer transition-colors',
                    hideHeader ? 'text-pencil hover:text-magenta' : 'hover:bg-pencil'
                  )}
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={startNewThread}
                title="New conversation"
                aria-label="New conversation"
                className={cn(
                  'inline-flex items-center gap-1 font-mono-code text-caption font-bold px-1.5 py-1 cursor-pointer transition-colors',
                  hideHeader ? 'text-magenta hover:underline' : 'hover:bg-pencil'
                )}
              >
                <Plus className="w-3.5 h-3.5" /> New
              </button>
              {!hideHeader && (
                <button
                  type="button"
                  onClick={onClose}
                  title="Close study chat"
                  aria-label="Close study chat"
                  className="p-1 hover:bg-pencil cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {!hideHeader && (
          <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <MessageCircle className="w-4 h-4 text-magenta-bright shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-mono-code text-xs font-bold">{TUTOR_SPEAKER}</span>
                  {currentBank?.studentFamiliarity && (
                    <span className="font-mono-code text-caption px-1.5 py-0.5 bg-muted text-white font-bold">
                      {currentBank.studentFamiliarity.toUpperCase()}
                    </span>
                  )}
                  {currentBank?.studentHobby && (
                    <span
                      className="font-mono-code text-caption px-1.5 py-0.5 bg-magenta text-white font-bold truncate max-w-[130px]"
                      title={`Hobby: ${currentBank.studentHobby}`}
                    >
                      HOBBY: {currentBank.studentHobby}
                    </span>
                  )}
                </div>
                <div className="font-mono-code text-caption text-border truncate">
                  {item ? `${item.serialCode} · ${item.topic}` : bankTitle}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onClose}
                title="Close study chat"
                aria-label="Close study chat"
                className="p-1 hover:bg-pencil cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Conversation list */}
        {showThreads && (
          <ScrollArea className="shrink-0 border-b border-ink bg-booklet max-h-[40%]">
            <div className="px-2 py-1.5 flex items-center justify-between">
              <span className="font-mono-code text-caption font-bold text-muted">
                CONVERSATIONS ({threads.length})
              </span>
              <button
                type="button"
                onClick={startNewThread}
                className="font-mono-code text-caption font-bold text-magenta underline cursor-pointer"
              >
                New
              </button>
            </div>
            {threads.length === 0 && (
              <EmptyNote className="px-2 pb-2 text-xs">No saved conversations yet.</EmptyNote>
            )}
            {threads.map((t) => (
              <div
                key={t.id}
                className={cn(
                  'flex items-start gap-1 px-2 py-1.5 border-t border-panel',
                  t.id === activeId
                    ? 'bg-white ring-1 ring-inset ring-magenta'
                    : 'hover:bg-white/60'
                )}
              >
                <button
                  type="button"
                  onClick={() => openThread(t)}
                  aria-current={t.id === activeId ? 'true' : undefined}
                  className="flex-1 min-w-0 text-left cursor-pointer inline-flex items-start gap-1.5"
                >
                  <MessageCircle
                    className={cn(
                      'w-3 h-3 shrink-0 mt-0.5',
                      t.id === activeId ? 'text-magenta fill-magenta' : 'text-border'
                    )}
                  />
                  <span className="min-w-0">
                    <span
                      className={cn(
                        'block text-xs truncate',
                        t.id === activeId ? 'font-bold text-ink' : 'font-semibold text-pencil'
                      )}
                    >
                      {t.title}
                    </span>
                    <span className="block font-mono-code text-caption text-muted truncate">
                      {t.messages.length} messages
                      {t.questionLabel ? ` · ${t.questionLabel}` : ''}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setThreadDeleteTarget(t)}
                  title="Delete conversation"
                  aria-label={`Delete ${t.title}`}
                  className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-muted hover:text-crimson cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3 h-3" aria-hidden />
                </button>
              </div>
            ))}
          </ScrollArea>
        )}

        {/* Same confirmation as the threads rail: one mis-tap in this list (live inside the
            exam tutor) used to delete a whole transcript permanently. */}
        <ConfirmModal
          open={Boolean(threadDeleteTarget)}
          title="Delete this conversation?"
          description={`"${threadDeleteTarget?.title ?? ''}" and its full transcript will be permanently deleted. This cannot be undone.`}
          confirmLabel="Delete conversation"
          cancelLabel="Keep it"
          variant="danger"
          onConfirm={() => {
            const target = threadDeleteTarget;
            setThreadDeleteTarget(null);
            if (target) void removeThread(target);
          }}
          onCancel={() => setThreadDeleteTarget(null)}
        />

        {savedFlashcardNotice && (
          <div className="px-3 py-1.5 bg-emerald-tint border-b border-emerald text-xs font-semibold text-emerald shrink-0">
            {savedFlashcardNotice}
          </div>
        )}

        {/* aria-live: streaming and errors announce politely; the transcript itself stays quiet.
            The end of a reply is announced too, so screen-reader users know it is ready. */}
        <span className="sr-only" role="status" aria-live="polite">
          {isStreaming ? 'Tutor is writing' : error ? error : replyFinishedNotice}
        </span>

        <ScrollArea
          viewportRef={scrollViewportRef}
          onViewportScroll={handleViewportScroll}
          className="flex-1 min-h-0 bg-sheet"
        >
          {/* Booklet measure: a capped, centered column keeps tutor explanations readable no matter
            how wide the chat column gets (with tools hidden it used to stretch past 120ch). */}
          <div className="py-4 px-4 sm:px-6 space-y-3.5 max-w-[760px] mx-auto w-full">
            {messages.length === 0 && (
              <div className="bg-white p-4 sm:p-5 space-y-3">
                <div className="flex items-start gap-2.5">
                  <span className="w-7 h-7 bg-magenta border border-ink shadow-tack text-white flex items-center justify-center shrink-0">
                    <MessageCircle className="w-3.5 h-3.5" />
                  </span>
                  <p className="text-xs text-pencil leading-relaxed">
                    {item ? (
                      <>
                        Ask anything about <strong className="text-ink">this question</strong>.{' '}
                        {answerRevealed
                          ? 'The tutor can see the question, its options and the verified solution.'
                          : 'The tutor can see the question and its options — but not the answer, so it will guide you instead of telling you.'}
                      </>
                    ) : (
                      <>
                        Ask anything about <strong className="text-ink">this question bank</strong>{' '}
                        — what to revise first, which topics are weakest, or how the exam is
                        structured.
                      </>
                    )}
                  </p>
                </div>
                {/* One primary action from the student's real attempt history — the blank page
                  used to offer seven equal buttons and paralysis. */}
                {primarySuggestion && (
                  <button
                    type="button"
                    onClick={() => void handleSend(primarySuggestion)}
                    disabled={isStreaming}
                    className="w-full text-left px-3 py-2.5 bg-magenta-tint border border-ink shadow-tack hover:bg-magenta-tint-deep font-mono-code text-xs font-bold text-magenta-deep cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {primarySuggestion}
                  </button>
                )}
                <div className="space-y-1.5 pt-1">
                  {secondarySuggestions.map((s: string) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void handleSend(s)}
                      disabled={isStreaming}
                      className="block w-full text-left px-2.5 py-1.5 bg-booklet border border-hairline hover:border-ink hover:bg-white text-xs text-pencil hover:text-magenta font-medium cursor-pointer transition-colors disabled:opacity-50"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((entry, idx) => {
              const isLast = idx === messages.length - 1;
              const isPending =
                isStreaming && isLast && entry.role === 'assistant' && !entry.content;
              const isEditing = editingMessageId === entry.id;
              return (
                <MessageEntry
                  key={entry.id}
                  entry={entry}
                  animateEntry={isLast}
                  isLiveReply={isLast && entry.role === 'assistant' && isStreaming}
                  isPending={isPending}
                  isStreaming={isStreaming}
                  isEditing={isEditing}
                  editingDraft={isEditing ? editingDraft : ''}
                  onCommitEdit={submitEdit}
                  onEditStart={startEdit}
                  onEditDraft={setEditingDraft}
                  onEditCancel={cancelEdit}
                  bankId={bankId}
                  bankTitle={bankTitle}
                  onSaveFlashcard={saveMessageAsFlashcard}
                  onRegenerate={regenerate}
                  onCheckpointCompleted={handleCheckpointCompleted}
                  onAsk={handleSend}
                  bankQuestions={bankQuestions}
                  branch={(() => {
                    const siblings = treeRef.current.filter(
                      (m) => m.parentId === entry.parentId && m.role === entry.role && !m.error
                    );
                    if (siblings.length <= 1) return undefined;
                    const idx = siblings.findIndex((m) => m.id === entry.id);
                    const count = siblings.length;
                    return {
                      index: idx < 0 ? 0 : idx,
                      count,
                      onSwitch: (direction: -1 | 1) => {
                        const target = siblings[(idx + direction + count) % count];
                        if (!target) return;
                        const nextPath = pathAfterSwitchingBranch(
                          treeRef.current,
                          target.id,
                          messages[messages.length - 1]?.id
                        );
                        setMessages(nextPath);
                        persist(nextPath, activeIdRef.current);
                      }
                    };
                  })()}
                />
              );
            })}

            {isStreaming && messages[messages.length - 1]?.content && (
              <div className="flex items-center gap-1.5 font-mono-code text-caption text-muted">
                <Sparkles className="w-3 h-3 animate-pulse" />
                Tutor is writing…
              </div>
            )}

            {error && !isStreaming && (
              <div className="p-2 bg-crimson-tint border border-crimson text-xs text-ink flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-crimson shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        </ScrollArea>

        {hasKey === false ? (
          /* The key gate replaces the composer: one honest screen for the most common
           first-run state, instead of a send that errors and a saved error thread. */
          <div className="p-4 border-t border-hairline shrink-0 bg-amber-tint space-y-2">
            <div className="font-mono-code text-xs font-bold text-amber">
              Add your OpenRouter key to start
            </div>
            <p className="text-xs text-ink leading-relaxed">
              {keyStatus === 'unreadable'
                ? 'Your saved key could not be decrypted on this device — re-enter it in Settings to restore AI features.'
                : 'Study Chat runs on your own key, so it never drains the shared quota and your questions stay on this device either way.'}
            </p>
            {keyStatus === 'none' && (
              <form
                className="flex flex-col sm:flex-row gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveInlineTutorKey();
                }}
              >
                <input
                  type="password"
                  value={tutorKeyInput}
                  onChange={(e) => {
                    setTutorKeyInput(e.target.value);
                    setTutorKeyState('idle');
                  }}
                  placeholder="sk-or-v1-…"
                  aria-label="OpenRouter API key"
                  autoComplete="off"
                  className="flex-1 min-w-0 min-h-11 sm:min-h-0 px-2.5 py-2 bg-white border border-amber font-mono-code text-base sm:text-xs text-ink placeholder:text-muted"
                />
                <button
                  type="submit"
                  disabled={!tutorKeyInput.trim() || tutorKeyState === 'saving'}
                  className="min-h-11 sm:min-h-0 px-3 py-2 bg-amber hover:bg-amber-deep disabled:opacity-50 disabled:cursor-not-allowed border border-ink shadow-tack text-white font-mono-code text-xs font-bold cursor-pointer shrink-0"
                >
                  {tutorKeyState === 'saving'
                    ? 'Saving…'
                    : tutorKeyState === 'saved'
                      ? 'Saved ✓'
                      : 'Save key'}
                </button>
                {tutorKeyState === 'error' && (
                  <p className="text-xs text-crimson font-semibold sm:basis-full">
                    Could not encrypt and store the key — try again, or add it in Settings.
                  </p>
                )}
              </form>
            )}
            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="px-3 py-2 bg-amber hover:bg-amber-deep border border-ink shadow-tack text-white font-mono-code text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <SettingsIcon className="w-3.5 h-3.5" /> Add a key in Settings
            </button>
          </div>
        ) : (
          <div
            className="relative p-2.5 border-t border-hairline shrink-0 space-y-1.5"
            /**
             * The whole composer is the drop target, not just the textarea: a file dropped a few pixels
             * above the box should attach, not navigate the browser to the file.
             */
            onDragOver={(e) => {
              if (!e.dataTransfer?.types.includes('Files')) return;
              e.preventDefault();
              setIsDraggingFiles(true);
            }}
            onDragLeave={(e) => {
              // Only clear when the pointer actually left the composer, not on child-to-child moves.
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              setIsDraggingFiles(false);
            }}
            onDrop={(e) => {
              if (!e.dataTransfer?.files?.length) return;
              e.preventDefault();
              setIsDraggingFiles(false);
              void addFiles(Array.from(e.dataTransfer.files));
            }}
          >
            <DropHint active={isDraggingFiles} />

            {isOverSpendCap && (
              <div className="flex items-center justify-between gap-2 p-2 bg-crimson-tint border border-crimson text-xs text-crimson">
                <span className="flex items-center gap-1.5 font-mono-code text-caption font-bold">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  Bank chat spend (${bankChatSpendUsd.toFixed(3)}) reached your $
                  {spendCapUsd?.toFixed(2)} cap.
                </span>
                <button
                  type="button"
                  onClick={() => updateSpendCap(null)}
                  className="min-h-6 inline-flex items-center px-2 py-0.5 bg-white border border-ink font-mono-code text-caption font-bold text-ink cursor-pointer"
                >
                  Remove cap
                </button>
              </div>
            )}

            {/* Offline: say so plainly instead of letting a send fail with a network error,
                and remind the student what still works without internet. */}
            {!isOnline && (
              <div
                role="status"
                className="flex items-start gap-1.5 p-2 bg-amber-tint border border-amber text-caption text-ink leading-snug"
              >
                <AlertCircle className="w-3 h-3 text-amber shrink-0 mt-0.5" aria-hidden />
                <span>
                  You&apos;re offline. {TUTOR_NAME} needs internet; your exams, worked solutions and
                  flashcards still work offline.
                </span>
              </div>
            )}

            <AttachmentChips attachments={attachments} onRemove={removeAttachment} />

            {attachmentNotice && (
              <div className="flex items-start gap-1.5 p-1.5 bg-amber-tint border border-amber">
                <AlertCircle className="w-3 h-3 text-amber shrink-0 mt-0.5" />
                <span className="text-caption text-ink leading-snug flex-1">
                  {attachmentNotice}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachmentNotice(null)}
                  aria-label="Dismiss attachment notice"
                  className="min-h-6 min-w-6 inline-flex items-center justify-center text-muted hover:text-ink cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            {currentBank?.studentHobby && messages.length > 0 && !isStreaming && (
              <div className="flex items-center gap-1.5 pb-1">
                <button
                  type="button"
                  onClick={() =>
                    void handleSend(
                      `I am finding this difficult to visualize. Since my favorite hobby is ${currentBank.studentHobby}, can you explain the core intuition using an analogy from ${currentBank.studentHobby}?`
                    )
                  }
                  className="px-2.5 py-1 bg-magenta-tint border border-magenta hover:bg-magenta-tint-deep font-mono-code text-xs font-bold text-magenta inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-press-magenta"
                  title={`Explain using ${currentBank.studentHobby} analogy`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-magenta" />
                  <span>Explain via {currentBank.studentHobby} analogy</span>
                </button>
              </div>
            )}

            <textarea
              ref={inputRef}
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (!isOverSpendCap) void handleSend();
                }
              }}
              /**
               * Paste is where screenshots actually arrive — students take a snip and hit Ctrl+V far
               * more often than they save a file and attach it. Text pastes are left alone so prose
               * still lands in the textarea.
               */
              onPaste={(e) => {
                const pasted = filesFromClipboard(e.nativeEvent);
                if (pasted.length === 0) return;
                e.preventDefault();
                void addFiles(pasted);
              }}
              aria-label="Ask about this question, or what to revise next"
              placeholder="Ask about this question, or what to revise next…"
              title="Enter to send · Shift+Enter for a new line · paste a screenshot or attach a file"
              // 16px below sm: iOS Safari zooms into any field under 16px when it gets focus,
              // which threw the fixed-height chat layout off on every tap into the composer.
              className="w-full px-2.5 py-2 bg-white border border-ink focus:shadow-tack-magenta focus:outline-none text-base sm:text-xs text-ink resize-none transition-shadow"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Left cluster: attachments only. The model picker and the cost estimate live on the
                  right so the primary action (Send) sits with the settings that affect it. */}
              <div className="min-w-0 flex flex-wrap items-center gap-1.5">
                <AttachButton
                  onFiles={(files) => void addFiles(files)}
                  acceptsImages={visionEnabled !== false}
                  disabled={
                    isStreaming || isPreparing || attachments.length >= ATTACHMENT_LIMITS.maxCount
                  }
                />
                <span
                  title="Estimated cost of the next message"
                  className="h-7 px-2 border border-ink font-mono-code text-caption font-bold tabular-nums inline-flex items-center gap-1 bg-white text-ink shrink-0"
                >
                  <Coins className="w-3 h-3 text-magenta shrink-0" aria-hidden />
                  <span>
                    {estimatedNextTurnUsd === 0
                      ? 'Free'
                      : `~$${estimatedNextTurnUsd < 0.001 ? estimatedNextTurnUsd.toFixed(4) : estimatedNextTurnUsd.toFixed(3)} est.`}
                  </span>
                </span>
                {visionEnabled === false && (
                  <span
                    className="font-mono-code text-caption text-muted leading-tight max-w-[120px]"
                    title="The selected model is text-only. Documents still attach; screenshots need a VISION model."
                  >
                    Text only
                  </span>
                )}
                {isPreparing && (
                  <span className="font-mono-code text-caption text-muted inline-flex items-center gap-1">
                    <Spinner className="w-3 h-3" />
                    Reading…
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {/* Task 2: the picker *is* the model settings menu — the list, the recommendation
                    and the spend cap all live inside it. The trigger still names the selected
                    model, so the student can see which model is answering without opening it. */}
                <ModelPicker
                  value={model}
                  onChange={(id) => setModel(id)}
                  variant="compact"
                  placement="up"
                  bordered={true}
                  recommendation={{
                    bankTitle,
                    subjectCode: subject,
                    sourceText: topics.join(', '),
                    imageCount: attachments.filter((a) => a.kind === 'image').length
                  }}
                  panelFooter={
                    <div className="px-2.5 py-1.5 space-y-1">
                      <div className="flex items-center justify-between gap-2 font-mono-code text-caption font-bold text-ink">
                        <span className="inline-flex items-center gap-1">
                          <Coins className="w-3 h-3 text-magenta shrink-0" />
                          Spend cap
                        </span>
                        <span className="text-muted tabular-nums">
                          ${bankChatSpendUsd.toFixed(3)} used
                        </span>
                      </div>
                      <div
                        className="flex flex-wrap items-center gap-1"
                        role="group"
                        aria-label="Chat spend cap"
                      >
                        {SPEND_CAP_PRESETS.map((preset) => {
                          const active = spendCapUsd === preset.value;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => updateSpendCap(preset.value)}
                              aria-pressed={active}
                              title={
                                preset.value === null
                                  ? 'No spend cap for this bank'
                                  : `Stop sending once this bank's chat spend reaches $${preset.value.toFixed(2)}`
                              }
                              className={cn(
                                'h-6 px-2 font-mono-code text-caption font-bold border cursor-pointer transition-colors',
                                active
                                  ? 'bg-magenta text-white border-ink'
                                  : 'bg-white text-ink border-ink hover:bg-magenta-tint'
                              )}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  }
                />
                {isStreaming ? (
                  <button
                    type="button"
                    onClick={stopStreaming}
                    className="h-7 px-3 bg-ink hover:bg-pencil border border-ink shadow-tack-magenta text-white font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                  >
                    <Square className="w-3 h-3 fill-current" /> Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleSend()}
                    // A pasted screenshot with no text is a valid question on its own.
                    disabled={
                      (!input.trim() && attachments.length === 0) || isPreparing || isOverSpendCap
                    }
                    className="min-h-11 sm:min-h-7 px-3 bg-magenta hover:bg-magenta-deep disabled:opacity-40 disabled:cursor-not-allowed border border-ink shadow-tack active:shadow-press active:translate-x-[1px] active:translate-y-[1px] text-white font-mono-code text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send
                  </button>
                )}
              </div>
            </div>
            {/* Follow-up actions share one row (wrapping on narrow panels) so they never stack as
            two full-width bars under the composer. */}
            {(() => {
              const showTeachBack =
                messages.some((m) => m.role === 'assistant' && m.content && !m.error) &&
                !isStreaming;
              const showPractise =
                Boolean(onPractiseTopic) &&
                practiseTopics.length > 0 &&
                messages.length > 1 &&
                !isStreaming;
              if (!showTeachBack && !showPractise) return null;
              const actionClass =
                'flex-1 min-w-[150px] px-2 py-1.5 bg-white border border-ink shadow-tack press-tack hover:bg-magenta-tint-deep font-mono-code text-caption font-bold text-ink inline-flex items-center justify-start gap-2 cursor-pointer text-left leading-tight';
              const badgeClass =
                'w-5 h-5 bg-magenta text-white border border-ink flex items-center justify-center shrink-0';
              return (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {showTeachBack && (
                    <button
                      type="button"
                      onClick={() =>
                        void handleSend(
                          'Teach Back check: I will explain what I just learned in my own words next message. Grade my explanation — point out what I got wrong, what I oversimplified, and what I am still missing — before adding anything new.'
                        )
                      }
                      className={actionClass}
                    >
                      <span className={badgeClass} aria-hidden="true">
                        <GraduationCap className="w-3 h-3" />
                      </span>
                      <span className="min-w-0">Teach it back (Feynman check)</span>
                    </button>
                  )}
                  {showPractise && onPractiseTopic && (
                    <button
                      type="button"
                      onClick={() => onPractiseTopic(practiseTopics)}
                      className={actionClass}
                    >
                      <span className={badgeClass} aria-hidden="true">
                        <Target className="w-3 h-3" />
                      </span>
                      <span className="min-w-0 truncate">
                        Practise{' '}
                        {practiseTopics.length === 1
                          ? practiseTopics[0]
                          : `${practiseTopics.length} topics`}{' '}
                        now
                      </span>
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </div>
    );

    const previewContextValue = {
      artifact: previewArtifact,
      openArtifact: (visual: ChatVisual, title: string) => setPreviewArtifact({ visual, title }),
      closeArtifact: () => setPreviewArtifact(null)
    };

    if (variant === 'fullscreen') {
      return (
        <ArtifactPreviewContext.Provider value={previewContextValue}>
          <div className="flex h-full w-full overflow-hidden">
            {chatColumn}
            {previewArtifact && (
              <ArtifactPreviewSplitPane
                artifact={previewArtifact}
                onClose={previewContextValue.closeArtifact}
                bankQuestions={bankQuestions}
                bankId={bankId}
              />
            )}
          </div>
          <div className={previewArtifact ? 'md:hidden' : 'hidden'}>
            {previewArtifact && (
              <ArtifactPreviewModal
                artifact={previewArtifact}
                onClose={previewContextValue.closeArtifact}
                bankQuestions={bankQuestions}
                bankId={bankId}
              />
            )}
          </div>
        </ArtifactPreviewContext.Provider>
      );
    }

    return (
      <ArtifactPreviewContext.Provider value={previewContextValue}>
        {chatColumn}
        {previewArtifact && (
          <ArtifactPreviewModal
            artifact={previewArtifact}
            onClose={previewContextValue.closeArtifact}
            bankQuestions={bankQuestions}
            bankId={bankId}
          />
        )}
      </ArtifactPreviewContext.Provider>
    );
  }
);
