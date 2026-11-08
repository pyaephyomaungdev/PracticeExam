import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageCircle,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Send,
  Eye,
  EyeOff,
  Calculator,
  BookOpen,
  FileText,
  PanelRightClose,
  PanelRightOpen,
  Strikethrough,
  Undo2,
  Wrench,
  AlertTriangle,
  LogOut
} from 'lucide-react';
import {
  db,
  getDecryptedOpenRouterApiKey,
  type ExamSessionRecord,
  type FormulaSheetItem,
  type InstantiatedExamItem,
  type QuestionRecord
} from '../db/database';
import { formatMasteryForPrompt, summarizeMastery } from '../lib/mastery';
import { updateReviewQueueAfterExam } from '../lib/reviewQueue';
import { condenseLearnerMemory, updateLearnerMemoryAfterExam } from '../lib/learnerMemory';
import { applyGradesToQuestions, buildCompletedRecord, canFinalize } from '../lib/examFinalize';
import { createExamClock, type ExamClock } from '../lib/examClock';
import { commitDwell, resumeItemIndex, sectionDwellSec } from '../lib/examPace';
import { useRailResize } from '../hooks/useRailResize';
import {
  ExamClockAnnouncer,
  ExamClockGlyph,
  ExamClockTimeText,
  ExamPaceReadout,
  ExamSectionTime
} from './ExamClockReadouts';
import { ExamBriefingCard } from './ExamBriefingCard';
import { updateQuestionStats } from '../lib/bankStats';

import {
  buildRenderedTranslations,
  instantiateQuestionItem,
  interpolateTemplate,
  normalizeSolutionSteps
} from '../lib/parametricEngine';
import { normalizeQuestionRecord } from '../lib/questionQuality';
import {
  formatMarks,
  gradeItemWithMarks,
  isExamItemAnswered,
  scoringContextFromBlueprint
} from '../lib/examScoring';
import { FillBlankPrompt } from './FillBlankPrompt';
import { MatchingAnswer, MatchingPairsList } from './MatchingAnswer';
import { ShortAnswerBox } from './ShortAnswerBox';
import { loadExampleBank } from '../lib/seedBanks';
import { sanitizeFormula, sanitizeExplanation } from '../lib/mathSanitize';
import { MathText } from './MathText';
import { LangToggle } from './LangToggle';
import {
  availableTranslationLanguages,
  localizeItem,
  scriptAttrs,
  useDisplayLang
} from '../lib/lang';
import { ConfirmModal } from './ui/ConfirmModal';
import { Button } from './ui/Button';
import { QuestionDiagram } from '../tools/diagramGenerator';
import { InteractivePlaygroundCanvas } from '../tools/interactivePlayground';
import { Eli5IntuitionCard } from '../tools/eli5Intuition';
import { MemoryAidCard, ExamStrategyCard } from '../tools/studyAids';
import { SocraticHintLadderCard } from '../tools/socraticHintLadder';
import { DistractorAnalysisCard } from '../tools/distractorAnalyzer';
import { CodeRunnerSandboxCard } from '../tools/codeRunnerSandbox';
import { UnitDimensionCard } from '../tools/unitDimensionChecker';
import { StudyChatPanel } from './StudyChatPanel';
import { useOnDemandTranslations } from '../hooks/useOnDemandTranslations';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ExamFormulaReferenceDrawer, synthesizeFormulaSheet } from '../tools/formulaCheatSheet';

interface ExamSessionViewProps {
  session: ExamSessionRecord;
  onSessionCompleted: (completedSession: ExamSessionRecord) => void;
  onExitSession: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** Patch that un-crosses `val` on an item (empty when it was not crossed out). */
function restoreOptionPatch(
  item: InstantiatedExamItem,
  val: string
): Partial<InstantiatedExamItem> {
  return item.eliminated?.includes(val)
    ? { eliminated: item.eliminated.filter((v) => v !== val) }
    : {};
}

type ToolTone = 'neutral' | 'active' | 'accent' | 'danger' | 'warn';

const TOOL_TONES: Record<ToolTone, string> = {
  neutral: 'bg-white border-ink text-ink hover:bg-magenta-tint',
  active: 'bg-ink border-ink text-white',
  accent: 'bg-magenta-tint border-magenta text-magenta',
  danger: 'bg-crimson-tint border-crimson text-crimson',
  warn: 'bg-white border-amber text-amber hover:bg-amber-tint'
};

interface ToolButtonProps {
  tone?: ToolTone;
  onClick: () => void;
  title?: string;
  pressed?: boolean;
  className?: string;
  /** Accessible name — required when the label text is hidden on small screens. */
  ariaLabel?: string;
  disabled?: boolean;
  children: React.ReactNode;
}

const ToolButton: React.FC<ToolButtonProps> = ({
  tone = 'neutral',
  onClick,
  title,
  pressed,
  className = '',
  ariaLabel,
  disabled,
  children
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={ariaLabel}
    aria-pressed={pressed}
    disabled={disabled}
    className={`h-11 sm:h-8 px-3 border shadow-tack font-mono-code text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${TOOL_TONES[tone]} ${className}`}
  >
    {children}
  </button>
);

interface OptionRowProps {
  letter: string;
  isSelected: boolean;
  isEliminated: boolean;
  onSelect: () => void;
  onToggleEliminate: () => void;
  children: React.ReactNode;
}

const OptionRow: React.FC<OptionRowProps> = ({
  letter,
  isSelected,
  isEliminated,
  onSelect,
  onToggleEliminate,
  children
}) => (
  <div
    className={`w-full border flex items-stretch transition-colors ${
      isSelected ? 'bg-magenta-tint border-magenta' : 'bg-booklet border-hairline hover:border-ink'
    }`}
  >
    {/* Crossed-out options keep readable contrast (muted ink + a line through) instead of
        fading to 40% opacity, which dropped them below AA. */}
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isSelected}
      className="flex-1 min-w-0 text-left p-4 flex items-start gap-4 cursor-pointer"
    >
      {/* Scantron OMR Oval Bubble */}
      <span
        className={`w-8 h-6 rounded-full border-2 font-mono-code text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
          isSelected
            ? 'bg-magenta border-magenta text-white'
            : isEliminated
              ? 'bg-white border-muted text-muted'
              : 'bg-white border-pencil text-pencil'
        }`}
      >
        {letter}
      </span>
      <span
        className={`min-w-0 break-words text-sm sm:text-base ${
          isEliminated ? 'text-muted line-through decoration-2' : 'text-ink'
        }`}
      >
        {children}
        {isEliminated && <span className="sr-only"> (crossed out)</span>}
      </span>
    </button>
    <button
      type="button"
      onClick={onToggleEliminate}
      aria-pressed={isEliminated}
      aria-label={isEliminated ? `Restore option ${letter}` : `Cross out option ${letter}`}
      title={isEliminated ? 'Restore this option' : 'Cross out this option'}
      className={`shrink-0 min-w-14 px-1.5 flex flex-col items-center justify-center gap-0.5 border-l cursor-pointer transition-colors ${
        isEliminated
          ? 'border-magenta text-magenta bg-magenta-tint'
          : 'border-hairline text-muted hover:text-magenta hover:bg-white'
      }`}
    >
      {isEliminated ? (
        <Undo2 className="w-4 h-4" aria-hidden />
      ) : (
        <Strikethrough className="w-4 h-4" aria-hidden />
      )}
      <span className="font-mono-code text-xs font-bold leading-none sm:hidden">
        {isEliminated ? 'Restore' : 'Cross out'}
      </span>
    </button>
  </div>
);

export const ExamSessionView: React.FC<ExamSessionViewProps> = ({
  session,
  onSessionCompleted,
  onExitSession
}) => {
  const [items, setItems] = useState<InstantiatedExamItem[]>(session.items);
  // A resumed paper reopens on the question the student had open (saved with autosave and on
  // every move); fresh and legacy papers start at item 1.
  const [currentIndex, setCurrentIndex] = useState(() =>
    resumeItemIndex(session.currentIndex, session.items.length)
  );
  // A timed paper runs on wall clock from startedAt: leaving and resuming never pauses the
  // countdown (a real exam doesn't). Practice sessions keep the lenient saved-elapsed anchor.
  const wallClockElapsedSec =
    session.mode === 'timed'
      ? Math.max(session.elapsedSec, Math.floor((Date.now() - session.startedAt) / 1000))
      : session.elapsedSec;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [formulas, setFormulas] = useState<FormulaSheetItem[]>([]);
  const [bankSubject, setBankSubject] = useState<string | undefined>(undefined);
  const [bankQuestions, setBankQuestions] = useState<QuestionRecord[]>([]);
  const [showFormulaSheet, setShowFormulaSheet] = useState(false);
  const [showScratchpad, setShowScratchpad] = useState(false);
  // Bumps on every parametric re-roll so the stem remounts with the settle-in animation
  // (the SampleSheet pattern — the exam booklet finally speaks the same motion language).
  const [reRollCount, setReRollCount] = useState(0);

  const startTimeRef = useRef(Date.now() - wallClockElapsedSec * 1000);
  const handleFinalizeExamRef = useRef<(auto?: boolean) => void>(() => {});
  const isSubmittingRef = useRef(false);

  // Pre-start briefing: the paper exists but the wall clock must not start until the student
  // has read the cover card. Fresh sessions only — resumed papers (elapsed > 0) and legacy
  // rows skip straight to the paper.
  const [briefed, setBriefed] = useState(
    () => Boolean(session.briefedAt) || session.elapsedSec > 0
  );
  const briefedRef = useRef(briefed);
  useEffect(() => {
    briefedRef.current = briefed;
  }, [briefed]);

  // Time analytics for the review "TIME SPENT" panel: dwell accrues per item while it is
  // open. Hidden-tab time accrues to the open item — a timed paper runs on wall clock, so
  // the analytics must tell the same story (PRODUCT.md honest stakes).
  // Seeded from the saved paper so a resumed attempt keeps the time already spent per item
  // (it restarted from {} on every mount, while "total on the clock" covered the whole paper).
  // handleBegin resets it for a fresh paper.
  const dwellMapRef = useRef<Record<string, number>>(session.itemDwellSec ?? {});
  const dwellAnchorRef = useRef(Date.now());
  // Dwell starts on the question the paper reopens on (see currentIndex above).
  const dwellIndexRef = useRef(resumeItemIndex(session.currentIndex, session.items.length));
  // Live mirrors for writes that run outside render (pagehide, hidden tab, unmount, moves).
  const itemsRef = useRef(items);
  const currentIndexRef = useRef(currentIndex);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);
  // Mirrors the briefing anchor so the autosave put keeps the Begin-time startedAt instead
  // of the stale session-prop value (which would resurrect briefing time on reload).
  const briefAnchorRef = useRef<{
    briefedAt: number;
    startedAt: number;
    elapsedSec: number;
  } | null>(null);

  // External exam clock (PERF-04): timer state lives OUTSIDE React, so per-second ticks
  // re-render only the ExamClockReadouts leaves — never this 2,000-line tree. Creation is
  // side-effect-free; start()/stop() happen in the effect below.
  const clockRef = useRef<ExamClock | null>(null);
  if (!clockRef.current) {
    clockRef.current = createExamClock({
      mode: session.mode,
      timeLimitSec: session.timeLimitSec,
      anchorStartedAtMs: startTimeRef.current,
      // The briefing card must never auto-submit a paper: the countdown only becomes
      // authoritative once the student presses Begin (briefedRef flips).
      onTimeout: () => {
        if (briefedRef.current) handleFinalizeExamRef.current(true);
      }
    });
  }
  const clock = clockRef.current;

  // Defensive parity with the old interval effect's dep array: reconfigure if the session
  // record's mode/limit ever change, and re-anchor when the session is refetched.
  useEffect(() => {
    clock.configure(session.mode, session.timeLimitSec);
  }, [clock, session.mode, session.timeLimitSec]);
  useEffect(() => {
    clock.start();
    return () => clock.stop();
  }, [clock]);

  useEffect(() => {
    setItems(session.items);
    setCurrentIndex(resumeItemIndex(session.currentIndex, session.items.length));
    const wallElapsed =
      session.mode === 'timed'
        ? Math.max(session.elapsedSec, Math.floor((Date.now() - session.startedAt) / 1000))
        : session.elapsedSec;
    startTimeRef.current = Date.now() - wallElapsed * 1000;
    clock.reanchor(startTimeRef.current);
    setIsSubmitting(false);

    // Load bank formula sheet & hydrate any missing item metadata (unit, decimals, answerRemark, diagramSpec)
    (async () => {
      if (session.bankId === 'bank-stem-final-2026') {
        await loadExampleBank().catch(() => {});
      }
      const [bankRecord, loadedQuestions] = await Promise.all([
        db.questionBanks.get(session.bankId),
        db.questions.where('bankId').equals(session.bankId).toArray()
      ]);
      setBankSubject(bankRecord?.subject);
      setBankQuestions(loadedQuestions);
      const qMap = new Map(loadedQuestions.map((q) => [q.id, q]));
      const repairedDbQuestions: typeof loadedQuestions = [];

      setItems((prev) =>
        prev.map((it) => {
          const rawQ = qMap.get(it.questionId);
          // Even if rawQ is missing, normalize the item itself to repair any [object Object] corruption
          const normQ = rawQ
            ? normalizeQuestionRecord(rawQ, session.bankId)
            : normalizeQuestionRecord(
                {
                  id: it.questionId,
                  bankId: session.bankId,
                  serialCode: it.serialCode,
                  type: it.type,
                  topic: it.topic,
                  difficulty: it.difficulty,
                  questionText: it.renderedQuestionText,
                  options: it.shuffledOptions,
                  correctAnswer: it.resolvedCorrectAnswer,
                  steps: it.renderedSteps
                },
                session.bankId
              );

          if (
            rawQ &&
            (JSON.stringify(normQ.options) !== JSON.stringify(rawQ.options) ||
              normQ.correctAnswer !== rawQ.correctAnswer)
          ) {
            repairedDbQuestions.push(normQ);
          }

          const hasCorruptedOptions =
            Array.isArray(it.shuffledOptions) &&
            (it.shuffledOptions.some(
              (o) =>
                String(o).includes('[object Object]') ||
                String(o).trim().toLowerCase() === 'alternative option'
            ) ||
              String(it.resolvedCorrectAnswer).includes('[object Object]'));

          const repairedOptions =
            hasCorruptedOptions && normQ.options && normQ.options.length >= 2
              ? normQ.options
              : it.shuffledOptions;
          const repairedCorrectAnswer =
            hasCorruptedOptions && normQ.correctAnswer
              ? normQ.correctAnswer
              : it.resolvedCorrectAnswer;

          const interpMap: Record<string, number | string> = {
            ...(it.mutatedVariables || {}),
            ans: Array.isArray(repairedCorrectAnswer)
              ? repairedCorrectAnswer.join(', ')
              : repairedCorrectAnswer
          };

          let cleanText = it.renderedQuestionText || '';
          if (cleanText.includes('Question prompt missing')) {
            cleanText = cleanText.replace(/Question prompt missing\s*/gi, '').trim();
            if (
              !cleanText.startsWith('Given:') &&
              !cleanText.startsWith('In ') &&
              !cleanText.startsWith('Based ')
            ) {
              cleanText = `In the quantitative modeling of ${it.topic || 'the system'}, calculate the result: ${cleanText}`;
            }
          }

          const hasRealExistingSteps =
            it.renderedSteps &&
            it.renderedSteps.some(
              (s) =>
                s.explanation &&
                !s.explanation.includes('Step-by-step verification based on course principles.')
            );

          const cleanSteps = normalizeSolutionSteps(
            hasRealExistingSteps ? it.renderedSteps : normQ.steps
          );

          const hydratedTranslations =
            it.renderedTranslations && Object.keys(it.renderedTranslations).length > 0
              ? it.renderedTranslations
              : buildRenderedTranslations(normQ, cleanSteps, interpMap);

          return {
            ...it,
            renderedQuestionText: cleanText || it.renderedQuestionText,
            shuffledOptions: repairedOptions,
            resolvedCorrectAnswer: repairedCorrectAnswer,
            renderedSteps: cleanSteps,
            renderedTranslations: hydratedTranslations,
            unit: it.unit ?? normQ.parametricSpec?.unit ?? normQ.unit,
            decimals: it.decimals ?? normQ.parametricSpec?.decimals ?? normQ.decimals,
            answerRemark:
              it.answerRemark ??
              (normQ.answerRemark ? interpolateTemplate(normQ.answerRemark, interpMap) : undefined),
            diagramSpec: it.diagramSpec ?? normQ.diagramSpec,
            playgroundSpec: it.playgroundSpec ?? normQ.playgroundSpec,
            eli5Spec: it.eli5Spec ?? normQ.eli5Spec,
            memoryAid: it.memoryAid ?? normQ.memoryAid,
            examStrategy: it.examStrategy ?? normQ.examStrategy,
            pairs: it.pairs ?? normQ.pairs,
            rubric: it.rubric ?? normQ.rubric,
            minKeywords: it.minKeywords ?? normQ.minKeywords,
            wordLimit: it.wordLimit ?? normQ.wordLimit
          };
        })
      );

      if (repairedDbQuestions.length > 0) {
        db.questions.bulkPut(repairedDbQuestions).catch(() => {});
      }

      setFormulas(
        synthesizeFormulaSheet(
          bankRecord,
          loadedQuestions.length > 0 ? loadedQuestions : session.items
        )
      );
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hydrate exactly once per session.id; re-running on session identity churn would reset currentIndex and re-anchor the clock
  }, [session.id]);

  useEffect(() => {
    const onMasteryUpdated = () => {
      void db.questions
        .where('bankId')
        .equals(session.bankId)
        .toArray()
        .then((rows) => {
          if (rows && rows.length > 0) setBankQuestions(rows);
        })
        .catch(() => {});
    };
    window.addEventListener('study-chat-mastery-updated', onMasteryUpdated);
    return () => window.removeEventListener('study-chat-mastery-updated', onMasteryUpdated);
  }, [session.bankId]);

  // Persist in-progress answers to IndexedDB so route refreshes preserve state.
  //
  // Debounced (400ms trailing): ShortAnswerBox fires onChange per keystroke, and serializing
  // the whole session record (steps + translations) per character was write amplification on
  // the exact surface PERF-04 protects (quality-round-7 P2). The payload ref always holds the
  // latest state; finalize clears any pending timer and sets sessionCompletedRef so a stale
  // in-progress payload can never overwrite the completed record.
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autosavePayloadRef = useRef<ExamSessionRecord | null>(null);
  const sessionCompletedRef = useRef(false);

  /**
   * The paper's live progress, read at write time: the clock, the open question, and time per
   * question including the open one. The dwell refs are not advanced here; finalize still
   * commits the open item exactly once.
   */
  const progressSnapshot = useCallback(
    (): Pick<ExamSessionRecord, 'elapsedSec' | 'currentIndex' | 'itemDwellSec'> => ({
      // Read straight from the clock: fresher than a render-closure value (PERF-04).
      elapsedSec: clock.getElapsedSec(),
      currentIndex: currentIndexRef.current,
      itemDwellSec: commitDwell(
        dwellMapRef.current,
        itemsRef.current[dwellIndexRef.current]?.questionId,
        dwellAnchorRef.current,
        Date.now()
      )
    }),
    [clock]
  );

  /**
   * Saves time spent, the open question and the clock without waiting for an answer to change.
   * Autosave only fires on answers, so ten minutes spent reading one question were lost on a
   * reload. Same guards as autosave: never before Begin, while submitting or once completed,
   * and the status is rechecked inside the transaction so another tab's finalize always wins.
   */
  const persistProgress = useCallback(() => {
    if (session.status !== 'in_progress') return;
    if (!briefedRef.current || isSubmittingRef.current || sessionCompletedRef.current) return;
    const patch = progressSnapshot();
    void db
      .transaction('rw', db.examSessions, async () => {
        const fresh = await db.examSessions.get(session.id);
        if (!fresh || fresh.status === 'completed') return;
        await db.examSessions.update(session.id, patch);
      })
      .catch(() => {});
  }, [progressSnapshot, session.id, session.status]);

  /**
   * Writes now, for moments the page may be going away (pagehide, hidden tab, leaving, unmount):
   * the pending autosave payload with fresh progress when answers are waiting, else progress
   * alone. Best-effort: the browser may not finish a write during teardown, though IndexedDB
   * writes usually commit in practice.
   */
  const flushNow = useCallback(
    (opts: { guarded?: boolean } = {}) => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      const pending = autosavePayloadRef.current;
      autosavePayloadRef.current = null;
      if (sessionCompletedRef.current) return;
      if (!pending) {
        persistProgress();
        return;
      }
      const payload = { ...pending, ...progressSnapshot() };
      if (!opts.guarded) {
        // Teardown (pagehide, unmount): one direct put, the fastest write to land in time.
        db.examSessions.put(payload).catch(() => {});
        return;
      }
      // A hidden tab keeps running, so it can afford the status-guarded write autosave uses:
      // a finalize in another tab is never reverted to in_progress.
      void db
        .transaction('rw', db.examSessions, async () => {
          const fresh = await db.examSessions.get(payload.id);
          if (!fresh || fresh.status === 'completed') return;
          await db.examSessions.put(payload);
        })
        .catch(() => {});
    },
    [persistProgress, progressSnapshot]
  );

  useEffect(() => {
    const persistNow = () => {
      if (!autosavePayloadRef.current) return;
      // Progress is re-read at write time, so the debounced write never carries stale time.
      const payload = { ...autosavePayloadRef.current, ...progressSnapshot() };
      autosavePayloadRef.current = null;
      // Status-guarded like the finalize recheck: a second tab finalizing inside the 400ms
      // window must not be reverted to in_progress by this write — the transaction makes
      // check-and-put atomic against the finalize transaction (quality-round-8 F1).
      void db
        .transaction('rw', db.examSessions, async () => {
          const fresh = await db.examSessions.get(payload.id);
          if (!fresh || fresh.status === 'completed') return;
          await db.examSessions.put(payload);
        })
        .catch(() => {});
    };
    if (session.status !== 'in_progress' || isSubmitting) return;
    if (sessionCompletedRef.current) return;
    // Nothing to save while the briefing card is up (the student cannot answer yet). Writing
    // here stored a non-zero elapsedSec before Begin, so a reload or resume skipped the
    // briefing and the countdown had been running since the paper was created. Begin writes
    // its own anchor (handleBegin), and the first answer after it resumes autosave.
    if (!briefedRef.current) return;
    autosavePayloadRef.current = {
      ...session,
      // Keep the briefing anchor once Begin has run: the session prop still carries the
      // creation-time startedAt, and re-writing it would resurrect briefing time on reload.
      ...(briefAnchorRef.current ?? {}),
      items,
      // Clock, open question and per-item time, so a reload keeps them (refreshed again when
      // the debounced write actually runs).
      ...progressSnapshot()
    };
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null;
      persistNow();
    }, 400);
    // Cleanup on dep change only reschedules — the payload ref carries the pending state.
    return () => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- persist keyed on answers only; elapsedSec is read live off the clock (fresher than any dep) and adding session/isSubmitting would change when writes fire
  }, [items]);
  // Unmount flush: the last answers and the time spent land even when the paper is left
  // mid-debounce window.
  useEffect(() => () => flushNow(), [flushNow]);
  // pagehide + hidden-tab flush: React unmount never runs on tab close/reload, which dropped
  // the last ≤400ms of typing (quality-round-8 F2), and a phone often kills a backgrounded tab
  // without a pagehide, so the switch to hidden is the last reliable moment to save.
  useEffect(() => {
    const handlePageHide = () => flushNow();
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow({ guarded: true });
    };
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [flushNow]);

  // Commit dwell time for the item being left whenever the student moves on, then save the
  // move (time spent + the open question) so a reload or resume picks up from here.
  useEffect(() => {
    const prevIdx = dwellIndexRef.current;
    if (prevIdx === currentIndex) return;
    dwellMapRef.current = commitDwell(
      dwellMapRef.current,
      items[prevIdx]?.questionId,
      dwellAnchorRef.current,
      Date.now()
    );
    dwellAnchorRef.current = Date.now();
    dwellIndexRef.current = currentIndex;
    persistProgress();
  }, [currentIndex, items, persistProgress]);

  // Guard against an accidental tab close or reload mid-paper. Answers survive in IndexedDB and
  // the paper can be resumed from the bank page, but a timed attempt still deserves one warning.
  useEffect(() => {
    if (session.status !== 'in_progress') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isSubmittingRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [session.status]);

  // Scroll the question pane back to the top whenever the question changes.
  //
  // Only the booklet's own scroll container is reset. Resetting every Radix viewport also reset the
  // OMR answer-sheet rail, so the student was thrown back to question 01 in the rail and had to
  // scroll down again on every navigation.
  const questionScrollRef = useRef<HTMLDivElement | null>(null);
  // The ITEM header row and its heading, brought into view and focused on phones when the
  // question changes (revealItemHeading).
  const itemHeaderRef = useRef<HTMLDivElement | null>(null);
  const itemHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const revealedIndexRef = useRef(currentIndex);

  /**
   * Below lg the page scroller is App's exam ScrollArea, not the booklet viewport, so the reset
   * below did nothing there and the next question opened scrolled past its stem. This brings
   * the ITEM header up under the sticky bar (its scroll-mt) and moves focus to the heading, so
   * a screen reader announces the new question and focus never stays on a hidden sheet row.
   */
  const revealItemHeading = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia?.('(min-width: 1024px)').matches) return;
    itemHeaderRef.current?.scrollIntoView({ block: 'start' });
    itemHeadingRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    // The Tools popover is per-question chrome; a new question starts with the stem visible.
    setMobileToolsOpen(false);
    // A question with rough work on it reopens its scratchpad.
    if (itemsRef.current[currentIndex]?.scratchpad?.trim()) setShowScratchpad(true);
    // Compared with the last revealed index (not "first run"), so StrictMode's double effect
    // and the resume restore never count as a move.
    if (revealedIndexRef.current !== currentIndex) {
      revealedIndexRef.current = currentIndex;
      revealItemHeading();
    }
    const el = questionScrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
    el.scrollLeft = 0;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
    // The page itself does not scroll (the layout is a fixed-height sheet), but resetting it is
    // harmless and covers browsers that still scroll the document.
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [currentIndex, revealItemHeading]);

  const displayLang = useDisplayLang();
  const translationLangs = availableTranslationLanguages(items);
  const currentItem = localizeItem(items[currentIndex], displayLang);
  // DEBT-07: the on-demand translation sub-agent (batching, in-flight guard, retry semantics,
  // transactional bulk persist, cost accumulation) moved verbatim into
  // src/hooks/useOnDemandTranslations.ts — this view only consumes its UI state.
  const {
    isTranslatingOnDemand,
    notice: translationNotice,
    unavailableNotice: translationUnavailable
  } = useOnDemandTranslations({
    session,
    items,
    setItems,
    displayLang,
    currentIndex,
    translationLangs
  });

  // Section timing for the in-paper banner: committed dwell for this section's questions plus
  // the open question's running time. Read by a clock-subscribed leaf (ExamSectionTime), so
  // only that leaf re-renders each second.
  const currentSectionId = currentItem?.sectionId;
  const sectionLimitMin = session.blueprint?.sections.find(
    (s) => s.id === currentSectionId
  )?.timeLimitMin;
  const getSectionSpentSec = useCallback(() => {
    if (!currentSectionId) return 0;
    const committed = sectionDwellSec(dwellMapRef.current, itemsRef.current, currentSectionId);
    const open = itemsRef.current[dwellIndexRef.current];
    const live =
      open?.sectionId === currentSectionId
        ? Math.max(0, Math.floor((Date.now() - dwellAnchorRef.current) / 1000))
        : 0;
    return committed + live;
  }, [currentSectionId]);

  // Shared rail-resize hook (quality-round-8): one implementation for the exam answer sheet
  // (right side, inverted deltas, persisted hidden axis) and the study tools rail.
  const rail = useRailResize({
    side: 'right',
    min: 340,
    max: 520,
    defaultWidth: 360,
    widthStorageKey: 'exam-rail-width',
    hiddenStorageKey: 'exam-rail-hidden',
    label: 'Resize answer sheet'
  });
  const railWidth = rail.width;
  const railHidden = rail.hidden;
  const setRailHidden = rail.setHidden;
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showMutateConfirm, setShowMutateConfirm] = useState(false);
  // Collapses Scratchpad / Mutate / language toggle into one popover on phones so the question
  // stem starts near the top of the viewport instead of below four rows of chrome.
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  // Visually-hidden minute-milestone announcements moved into <ExamClockAnnouncer> — the
  // visible clock must NOT use aria-live: a polite announcement every second for five
  // minutes makes the exam unusable with a screen reader, so only whole-minute milestones
  // are announced instead.
  const [highlightUnanswered, setHighlightUnanswered] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  /** True when the rail was hidden by opening chat, so closing chat can restore it. */
  const railHiddenByChatRef = useRef(false);

  /**
   * Opens/closes the tutor panel.
   *
   * The panel is wide, so it takes the rail's place rather than squeezing three columns into
   * the same width. If the student had already hidden the answer sheet themselves we leave it
   * hidden on close — only a rail we hid ourself gets restored.
   *
   * Deliberately reads `chatOpen`/`railHidden` from the render scope instead of mutating a ref
   * inside a state updater: React may invoke updaters more than once (StrictMode, concurrent
   * rendering), which would corrupt the "who hid the rail" flag.
   */
  const toggleChat = () => {
    if (chatOpen) {
      setChatOpen(false);
      if (railHiddenByChatRef.current) setRailHidden(false);
      railHiddenByChatRef.current = false;
      return;
    }
    setMobileSheetOpen(false);
    railHiddenByChatRef.current = !railHidden;
    setRailHidden(true);
    setChatOpen(true);
  };

  /** Closes the panel from its own close button, restoring the rail the same way. */
  const closeChat = () => {
    setChatOpen(false);
    if (railHiddenByChatRef.current) setRailHidden(false);
    railHiddenByChatRef.current = false;
  };

  /**
   * Opens a question from the answer sheet. On phones the sheet replaces the booklet, so closing
   * it hid the row that had focus; focus now lands on the ITEM heading instead. A move to another
   * question does that through the currentIndex effect; the same question needs it here.
   */
  const openItemFromSheet = (idx: number) => {
    const sameItem = idx === currentIndex;
    setCurrentIndex(idx);
    if (!mobileSheetOpen) return;
    setMobileSheetOpen(false);
    if (sameItem) requestAnimationFrame(revealItemHeading);
  };

  /** The phone sheet's own Hide button: back to the open question, focus on its heading. */
  const closeMobileSheet = () => {
    setMobileSheetOpen(false);
    requestAnimationFrame(revealItemHeading);
  };
  useEffect(() => {
    handleFinalizeExamRef.current = handleFinalizeExam;
  });

  // Choosing an option (tap or keyboard) restores it if it was crossed out.
  const handleSelectSingleAnswer = (val: string) => {
    setFinalizeError(null);
    setItems((prev) =>
      prev.map((it, idx) =>
        idx === currentIndex
          ? { ...it, ...restoreOptionPatch(it, val), userAnswer: val, checkedInPractice: false }
          : it
      )
    );
  };

  const handleSetAnswer = (val: string | string[]) => {
    setFinalizeError(null);
    setItems((prev) =>
      prev.map((it, idx) =>
        idx === currentIndex ? { ...it, userAnswer: val, checkedInPractice: false } : it
      )
    );
  };

  const handleToggleMultiAnswer = (val: string) => {
    setFinalizeError(null);
    setItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== currentIndex) return it;
        const currArr = Array.isArray(it.userAnswer) ? it.userAnswer : [];
        const nextArr = currArr.includes(val)
          ? currArr.filter((v) => v !== val)
          : [...currArr, val];
        return {
          ...it,
          ...restoreOptionPatch(it, val),
          userAnswer: nextArr,
          checkedInPractice: false
        };
      })
    );
  };

  // Cross-outs live on the item (canonical option strings), so autosave keeps them across a
  // reload, a resume and a language switch. They used to be component state and vanished.
  const eliminatedForCurrent = currentItem?.eliminated ?? [];

  const handleToggleEliminate = (val: string) => {
    setFinalizeError(null);
    setItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== currentIndex) return it;
        if (it.eliminated?.includes(val)) return { ...it, ...restoreOptionPatch(it, val) };
        const eliminated = [...(it.eliminated ?? []), val];
        // A crossed-out option can't also be the chosen answer.
        if (Array.isArray(it.userAnswer)) {
          return it.userAnswer.includes(val)
            ? {
                ...it,
                eliminated,
                userAnswer: it.userAnswer.filter((v) => v !== val),
                checkedInPractice: false
              }
            : { ...it, eliminated };
        }
        return it.userAnswer === val
          ? { ...it, eliminated, userAnswer: undefined, checkedInPractice: false }
          : { ...it, eliminated };
      })
    );
  };

  const handleToggleFlag = async () => {
    const nextFlag = !currentItem.flagged;
    setItems((prev) =>
      prev.map((it, idx) => (idx === currentIndex ? { ...it, flagged: nextFlag } : it))
    );
    // Transactional stats patch: cannot revert concurrent finalize increments.
    await updateQuestionStats(currentItem.questionId, (q) => ({
      ...q.stats,
      bookmarked: nextFlag
    }));
  };

  const runMutateCurrentParametric = async () => {
    const qRecord = await db.questions.get(currentItem.questionId);
    if (!qRecord) return;
    const freshlyMutated = instantiateQuestionItem(qRecord);
    // Keep the paper's own fields: only the setup blueprint stamps marks, penalty and section,
    // so a re-roll used to turn a 5-mark item into a 1-mark one with no section (full marks
    // became unreachable and the answer sheet printed the section header twice).
    setItems((prev) =>
      prev.map((it, idx) =>
        idx === currentIndex
          ? {
              ...freshlyMutated,
              marks: it.marks,
              negativeMarks: it.negativeMarks,
              sectionId: it.sectionId,
              sectionLabel: it.sectionLabel,
              sectionTitle: it.sectionTitle,
              flagged: it.flagged
            }
          : it
      )
    );
    setReRollCount((n) => n + 1);
  };

  const handleMutateCurrentParametric = async () => {
    // Re-rolling replaces the instantiated item, which silently discards the typed answer and
    // any scratchpad notes — ask before destroying that work, mutate freely when there is none.
    const hasWork = isItemAnswered(currentItem) || Boolean(currentItem.scratchpad?.trim());
    if (hasWork) {
      setShowMutateConfirm(true);
      return;
    }
    await runMutateCurrentParametric();
  };

  const handleCheckInPractice = () => {
    setItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== currentIndex) return it;
        if (it.checkedInPractice) {
          return { ...it, checkedInPractice: false };
        }
        const result = gradeItemWithMarks(it, scoringContextFromBlueprint(session.blueprint));
        return {
          ...it,
          isCorrect: result.correct,
          earnedMarks: result.earned,
          checkedInPractice: true
        };
      })
    );
  };

  const handleFinalizeExam = async (autoTriggered = false) => {
    // Finalize exactly once: a completed paper revisited via browser Back or a
    // stale tab must never re-grade (double-counted stats, reset SM-2 queue).
    if (!canFinalize(session, isSubmitting || isSubmittingRef.current)) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setFinalizeError(null);

    // Kill any pending debounced autosave: its stale in-progress payload must never overwrite
    // the completed record this finalize is about to write (quality-round-7 inner-loop guard).
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    autosavePayloadRef.current = null;

    // Close out the open item's dwell so the record covers every question the student opened.
    dwellMapRef.current = commitDwell(
      dwellMapRef.current,
      items[dwellIndexRef.current]?.questionId,
      dwellAnchorRef.current,
      Date.now()
    );

    // Update per-question statistics in IndexedDB. Navigation (onSessionCompleted) is
    // deliberately fired AFTER the transaction commits — a throw there must not roll back
    // the stats + session save. On failure the paper stays open: the banner tells the
    // student to retry, and the submit lock is released so they can.
    let completedRecord: ExamSessionRecord | null = null;
    let questionsForMemory: Map<string, QuestionRecord> | null = null;
    try {
      // Grading runs inside the try: a throw here previously died before the try opened,
      // leaving the submit lock held forever with no banner (quality-round-7 P2) — the
      // finally below must cover every step after the lock is taken.
      const ctx = scoringContextFromBlueprint(session.blueprint);
      const gradedItems = items.map((it) => {
        const result = gradeItemWithMarks(it, ctx);
        return { ...it, isCorrect: result.correct, earnedMarks: result.earned };
      });

      await db.transaction('rw', db.questions, db.examSessions, db.reviewItems, async () => {
        // Re-read the persisted status INSIDE the transaction: canFinalize only sees this
        // tab's in-memory record, so two tabs on the same paper (or a stale remount) could
        // both pass the gate and double-count stats (quality-round-7 P2).
        const fresh = await db.examSessions.get(session.id);
        if (!fresh || fresh.status === 'completed') return;

        const questionIds = gradedItems.map((it) => it.questionId);
        const questions = await db.questions.bulkGet(questionIds);
        questionsForMemory = new Map(
          questions.filter((q): q is QuestionRecord => q !== null).map((q) => [q.id, q])
        );
        const updated = applyGradesToQuestions(questions, gradedItems);
        if (updated.length > 0) await db.questions.bulkPut(updated);

        completedRecord = buildCompletedRecord(session, gradedItems, {
          autoTriggered,
          elapsedSec: clock.getElapsedSec(),
          itemDwellSec: dwellMapRef.current
        });

        await db.examSessions.put(completedRecord);

        // Spaced-repetition queue: wrong answers (re)enter the drill queue, correct
        // answers advance entries that already exist. Same transaction as grading so
        // a crash can never desync the queue from the results it was derived from.
        await updateReviewQueueAfterExam(session.bankId, gradedItems);
      });
      if (completedRecord) {
        sessionCompletedRef.current = true;
        onSessionCompleted(completedRecord);
      } else {
        // The in-transaction recheck found the paper already graded elsewhere (second tab /
        // stale remount): route this view to the winning record instead of erroring.
        const done = await db.examSessions.get(session.id);
        if (done && done.status === 'completed') {
          onSessionCompleted(done);
        } else {
          // The row itself is gone (storage cleared underneath us) — say so instead of a
          // silent no-op (round-7 gap G5).
          setFinalizeError(
            'Your exam record could not be found — the paper cannot be graded in this tab. Reload the page to recover.'
          );
        }
      }

      // Learner memory is advisory and must never block or fail the submission: record the
      // misconceptions behind this attempt, then opportunistically condense when enough
      // unsummarised entries have piled up (no-op without a key or below the threshold).
      if (questionsForMemory) {
        void updateLearnerMemoryAfterExam(session.bankId, gradedItems, questionsForMemory);
      }
      void (async () => {
        try {
          const apiKey = await getDecryptedOpenRouterApiKey();
          if (apiKey) await condenseLearnerMemory(session.bankId, apiKey);
        } catch {
          /* condensation is best-effort */
        }
      })();
    } catch (err) {
      console.error(err);
      setFinalizeError(
        'Your answers could not be saved — your storage may be full or blocked. Your paper is still open; try submitting again.'
      );
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const isItemAnswered = isExamItemAnswered;

  const answeredCount = items.filter(isItemAnswered).length;
  const unansweredIdx = items.reduce<number[]>((acc, it, idx) => {
    if (!isItemAnswered(it)) acc.push(idx);
    return acc;
  }, []);
  const flaggedIdx = items.reduce<number[]>((acc, it, idx) => {
    if (it.flagged) acc.push(idx);
    return acc;
  }, []);

  // Chat context: the topics present in this exam, and the ones already answered wrong.
  const examTopics = Array.from(new Set(items.map((it) => it.topic).filter(Boolean)));
  const bankMastery = useMemo(() => summarizeMastery(bankQuestions), [bankQuestions]);
  const masterySummary = useMemo(() => formatMasteryForPrompt(bankMastery), [bankMastery]);
  const recentWrongTopics = Array.from(
    new Set([
      ...items.filter((it) => it.checkedInPractice && it.isCorrect === false).map((it) => it.topic),
      ...bankMastery.weakestTopics
    ])
  );

  /**
   * Exam keyboard shortcuts. Only active on the exam screen, and never while the student is typing
   * in the scratchpad or a numeric answer box.
   *
   *  A-H / 1-8  select option        → / N  next question
   *  T / F      true / false items    ← / P  previous question
   *  M          flag for review       S      open submit review
   *  Esc        close any open dialog
   *
   * Flag lives on M (mark) so it never collides with an answer key: F used to flag, which made
   * the "F" oval on true/false items and option F on six-option MCQs unreachable by keyboard.
   */
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return (
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
      );
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
      if (!briefed) return; // briefing card: no shortcuts until the paper begins
      if (showSubmitConfirm || showExitConfirm || showMutateConfirm || showFormulaSheet) return;
      if (isSubmittingRef.current) return;

      const key = event.key;
      const lower = key.toLowerCase();
      const item = items[currentIndex];
      if (!item) return;

      if (lower === 'arrowright' || lower === 'n') {
        event.preventDefault();
        setCurrentIndex((i) => Math.min(i + 1, items.length - 1));
        return;
      }
      if (lower === 'arrowleft' || lower === 'p') {
        event.preventDefault();
        setCurrentIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (lower === 'm') {
        event.preventDefault();
        void handleToggleFlag();
        return;
      }
      if (lower === 's') {
        event.preventDefault();
        setShowSubmitConfirm(true);
        return;
      }

      // True/false ovals are printed "T" and "F", so those are the keys that answer them.
      // handleSelectSingleAnswer also restores the option if it was crossed out.
      if (item.type === 'true_false' && (lower === 't' || lower === 'f')) {
        const target = lower === 't' ? 'True' : 'False';
        const optionText = item.shuffledOptions.find((opt) => opt === target);
        if (optionText) {
          event.preventDefault();
          handleSelectSingleAnswer(optionText);
        }
        return;
      }

      // Option selection: A-H letters, or 1-8 digits, mapping onto the visible option order.
      if (item.type === 'mcq_single' || item.type === 'mcq_multi' || item.type === 'true_false') {
        const letterIdx =
          item.type !== 'true_false' && /^[a-h]$/i.test(key)
            ? key.toUpperCase().charCodeAt(0) - 65
            : -1;
        const digitIdx = /^[1-8]$/.test(key) ? Number(key) - 1 : -1;
        const optIdx = letterIdx >= 0 ? letterIdx : digitIdx;
        if (optIdx >= 0 && optIdx < item.shuffledOptions.length) {
          event.preventDefault();
          const optionText = item.shuffledOptions[optIdx];
          // Both handlers restore a crossed-out option they select (restoreOptionPatch).
          if (item.type === 'mcq_multi') {
            handleToggleMultiAnswer(optionText);
          } else {
            handleSelectSingleAnswer(optionText);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the answer handlers are re-created every render; items/currentIndex (listed) already cover everything they observe, and listing them would re-bind the keydown listener on every keystroke
  }, [
    items,
    currentIndex,
    briefed,
    showSubmitConfirm,
    showExitConfirm,
    showMutateConfirm,
    showFormulaSheet
  ]);

  // Leave the briefing card: anchor the wall clock at this exact moment. Until this write,
  // App's loader re-anchor is a no-op for fresh sessions, so no briefing time is ever burned.
  const [beginning, setBeginning] = useState(false);
  const handleBegin = async () => {
    if (briefed || beginning) return;
    setBeginning(true);
    const now = Date.now();
    startTimeRef.current = now;
    clock.reanchor(now);
    dwellMapRef.current = {};
    dwellAnchorRef.current = now;
    dwellIndexRef.current = currentIndex;
    briefAnchorRef.current = { briefedAt: now, startedAt: now, elapsedSec: 0 };
    setBriefed(true);
    setBeginning(false);
    // The Begin button unmounts with the cover card; land focus on the first ITEM heading
    // instead of letting it fall back to the page.
    requestAnimationFrame(() => itemHeadingRef.current?.focus({ preventScroll: true }));
    try {
      await db.examSessions.update(session.id, {
        briefedAt: now,
        startedAt: now,
        elapsedSec: 0
      });
    } catch {
      /* best-effort: the paper is still open even if the anchor write fails */
    }
  };

  return (
    <main className="min-h-dvh lg:h-dvh" style={{ ['--rail' as string]: `${railWidth}px` }}>
      {!briefed ? (
        <ExamBriefingCard
          session={session}
          onBegin={handleBegin}
          onLeave={onExitSession}
          beginning={beginning}
        />
      ) : (
        <>
          {/* The page's one h1, for screen readers and the axe page-has-heading-one rule: the
              visible ITEM chip is the h2 that moves with each question. */}
          <h1 {...scriptAttrs(session.bankTitle)} className="sr-only">
            {session.mode === 'practice' ? 'Practice' : 'Exam'}: {session.bankTitle}
          </h1>
          <ExamClockAnnouncer clock={clock} mode={session.mode} />
          {/* Flush to the viewport: the exam fills the screen with no outer gutter or frame, so the
          booklet's own header and dividers are the only edges the student sees. */}
          <div className="flex flex-col lg:flex-row bg-white min-h-dvh lg:min-h-0 lg:h-full lg:overflow-hidden">
            {/* Mobile Sticky Top Exam Bar (<lg) */}
            <div className="lg:hidden sticky top-0 z-20 px-4 py-2.5 bg-ink text-booklet border-b border-pencil flex items-center justify-between gap-2">
              {/* Clock + pace chip. On a 360px phone the chip wraps under the clock (flex-wrap)
                  rather than pushing the buttons off the bar. */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <ExamClockGlyph clock={clock} mode={session.mode} className="w-4 h-4 shrink-0" />
                <ExamClockTimeText
                  clock={clock}
                  mode={session.mode}
                  className="font-mono-code text-base font-bold tabular-nums"
                  detailedAria
                />
                <ExamPaceReadout
                  variant="compact"
                  clock={clock}
                  mode={session.mode}
                  totalItems={items.length}
                  position={answeredCount + 1}
                  timeLimitSec={session.timeLimitSec}
                />
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowFormulaSheet((v) => !v)}
                  aria-label="Formula sheet"
                  aria-pressed={showFormulaSheet}
                  className={`min-h-11 sm:min-h-0 px-2 py-1 font-mono-code text-xs font-bold cursor-pointer flex items-center gap-1 ${
                    showFormulaSheet ? 'bg-magenta-bright text-ink' : 'bg-pencil text-booklet'
                  }`}
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden />
                  <span className="hidden sm:inline">Formulas</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileSheetOpen((v) => !v)}
                  aria-expanded={mobileSheetOpen}
                  aria-controls="exam-answer-sheet"
                  className="min-h-11 sm:min-h-0 px-2.5 py-1 bg-magenta text-white font-mono-code text-xs font-bold cursor-pointer"
                >
                  {mobileSheetOpen ? (
                    'Close sheet'
                  ) : (
                    <>
                      <span aria-hidden="true">
                        Sheet ({answeredCount}/{items.length})
                      </span>
                      <span className="sr-only">
                        Answer sheet, {answeredCount} of {items.length} answered
                      </span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setShowExitConfirm(true)}
                  disabled={isSubmitting}
                  aria-label="Exit exam"
                  className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center px-2 py-1 ml-1 pl-2.5 sm:ml-0 sm:pl-2 border-l border-pencil bg-pencil text-booklet font-mono-code text-xs font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden />
                  <span className="hidden sm:inline">Exit</span>
                </button>
              </div>
            </div>

            {/* Left / Main Exam Booklet Sheet (8 cols) */}
            <div
              className={`${mobileSheetOpen ? 'hidden lg:flex' : 'flex'} flex-1 min-w-0 flex-col justify-between lg:min-h-0`}
            >
              {/* Booklet header. Below lg it scrolls with the page, so it carries a scroll margin
              for the sticky exam bar: revealItemHeading brings it up just under that bar. */}
              <div
                ref={itemHeaderRef}
                className="relative bg-panel border-b border-ink shrink-0 z-10 scroll-mt-17 sm:scroll-mt-12 lg:scroll-mt-0"
              >
                <div className="px-4 sm:px-6 pt-3 pb-3 flex flex-col gap-3">
                  {/* Row 1 — where am I, plus per-item actions. On phones the topic takes its own
                  full-width line under the item number (order-last + basis-full) and wraps, so a
                  long or Myanmar topic is never cut off; from sm it wraps in its own column and
                  Flag stays beside the item number. */}
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2">
                    <h2
                      ref={itemHeadingRef}
                      tabIndex={-1}
                      className="h-8 m-0 shrink-0 inline-flex items-center whitespace-nowrap font-mono-code text-xs font-bold px-3 bg-ink text-booklet tabular-nums"
                    >
                      ITEM {currentIndex + 1}
                      <span className="mx-1.5 text-panel" aria-hidden="true">
                        /
                      </span>
                      <span className="sr-only"> of </span>
                      {items.length}
                    </h2>
                    <div className="order-last basis-full min-w-0 flex flex-col sm:order-none sm:basis-0 sm:flex-1">
                      <span
                        {...scriptAttrs(currentItem.topic)}
                        className="min-w-0 break-words font-serif-exam font-bold text-base text-ink"
                      >
                        {currentItem.topic}
                      </span>
                      <span
                        {...scriptAttrs(currentItem.sectionLabel)}
                        className="min-w-0 break-words font-mono-code text-xs text-muted"
                      >
                        {currentItem.serialCode}
                        {currentItem.sectionLabel ? ` · ${currentItem.sectionLabel}` : ''}
                      </span>
                    </div>
                    <span className="hidden sm:inline-flex font-mono-code text-xs font-bold px-2 py-0.5 border border-ink bg-white text-ink shrink-0">
                      +{formatMarks(currentItem.marks ?? 1)}
                      {(currentItem.negativeMarks ?? 0) > 0
                        ? ` / −${formatMarks(currentItem.negativeMarks ?? 0)}`
                        : ''}
                    </span>

                    <div className="ml-auto flex shrink-0 items-center gap-2">
                      {railHidden && (
                        <div className="hidden lg:flex items-center gap-2">
                          <ExamClockTimeText
                            clock={clock}
                            mode={session.mode}
                            className="font-mono-code text-sm font-bold tabular-nums px-2"
                          />
                          <ExamPaceReadout
                            variant="compact"
                            clock={clock}
                            mode={session.mode}
                            totalItems={items.length}
                            position={answeredCount + 1}
                            timeLimitSec={session.timeLimitSec}
                          />
                          <ToolButton
                            onClick={() => setShowExitConfirm(true)}
                            disabled={isSubmitting}
                          >
                            Exit
                          </ToolButton>
                        </div>
                      )}
                      <ToolButton
                        tone={currentItem.flagged ? 'danger' : 'neutral'}
                        onClick={handleToggleFlag}
                        pressed={Boolean(currentItem.flagged)}
                        title="Flag this item to review later (shortcut: M)"
                        ariaLabel={
                          currentItem.flagged
                            ? 'Flagged — select to unflag'
                            : 'Flag this item for review'
                        }
                      >
                        <Bookmark
                          className={`w-3.5 h-3.5 ${currentItem.flagged ? 'fill-crimson' : ''}`}
                        />
                        <span className="hidden sm:inline">
                          {currentItem.flagged ? 'Flagged' : 'Flag'}
                        </span>
                      </ToolButton>
                      {/* Mobile-only tools popover trigger: lives in Row 1's action cluster so
                      it never strands alone on its own row below the header (critique: the
                      orphan row). Desktop keeps the inline tool strip in Row 2 instead. */}
                      <div className="lg:hidden">
                        <ToolButton
                          tone={mobileToolsOpen ? 'active' : 'neutral'}
                          onClick={() => setMobileToolsOpen((v) => !v)}
                          pressed={mobileToolsOpen}
                          title="Scratchpad, new numbers and language"
                          ariaLabel="Question tools"
                        >
                          <Wrench className="w-3.5 h-3.5" />
                        </ToolButton>
                      </div>
                      {/* Practice tutor: same Row-1 cluster on phones — Row 2's only mobile
                      resident used to strand it alone (quality sweep, round 8 follow-up). */}
                      {session.mode === 'practice' && (
                        <div className="lg:hidden">
                          <ToolButton
                            tone={chatOpen ? 'active' : 'neutral'}
                            onClick={toggleChat}
                            pressed={chatOpen}
                            title="Ask a tutor about this question (practice mode)"
                            ariaLabel="Ask the tutor"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-magenta" />
                          </ToolButton>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Row 2 — reference tools (left) and view settings (right).
                  Scratchpad / Mutate / language live inline on desktop and inside one "Tools"
                  popover on phones, so the stem is not buried under four rows of chrome. */}
                  {/* Every control in this row is desktop-only (phones use the sticky bar and the
                  Tools popover), so the row itself is too: on phones it was an empty row that
                  still cost a 12px gap above the stem. */}
                  <div className="hidden lg:flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Duplicated in the mobile sticky bar, so the booklet copy is desktop-only —
                      one less wrapped row between the student and the question on phones. */}
                      <div className="hidden lg:inline-flex">
                        <ToolButton
                          tone={showFormulaSheet ? 'active' : 'neutral'}
                          onClick={() => setShowFormulaSheet((v) => !v)}
                          pressed={showFormulaSheet}
                          title="Open the formula and constants sheet"
                        >
                          <BookOpen className="w-3.5 h-3.5 text-magenta" />
                          Formula sheet
                          <span className="px-1.5 py-px text-xs leading-4 bg-magenta text-white tabular-nums">
                            {formulas.length}
                          </span>
                        </ToolButton>
                      </div>

                      <div className="hidden lg:inline-flex">
                        <ToolButton
                          tone={
                            showScratchpad || Boolean(currentItem.scratchpad?.trim())
                              ? 'accent'
                              : 'neutral'
                          }
                          onClick={() => setShowScratchpad((v) => !v)}
                          pressed={showScratchpad}
                          title="Open a scratchpad for rough work on this question"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          Scratchpad
                          {Boolean(currentItem.scratchpad?.trim()) && (
                            <>
                              <span className="w-1.5 h-1.5 bg-magenta" aria-hidden="true" />
                              <span className="sr-only">(has notes)</span>
                            </>
                          )}
                        </ToolButton>
                      </div>

                      {currentItem.type === 'parametric' && (
                        <div className="hidden lg:inline-flex">
                          <ToolButton
                            tone="warn"
                            onClick={handleMutateCurrentParametric}
                            title="Get new numbers for this question (the answer is worked out again)"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            New numbers
                          </ToolButton>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {/* Language chrome earns its space only when the bank actually carries
                          translations — on a monolingual paper the toggle is dead weight in the
                          most quiet surface in the product (critique: tools-row density). */}
                      {translationLangs.length > 0 && (
                        <div className="hidden lg:inline-flex">
                          <LangToggle languages={translationLangs} />
                        </div>
                      )}
                      {session.mode === 'practice' && (
                        <div className="hidden lg:inline-flex">
                          <ToolButton
                            tone={chatOpen ? 'active' : 'neutral'}
                            onClick={toggleChat}
                            pressed={chatOpen}
                            title="Ask a tutor about this question (practice mode)"
                            ariaLabel="Ask the tutor"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-magenta" />
                            <span className="hidden sm:inline">Ask tutor</span>
                          </ToolButton>
                        </div>
                      )}
                      {/* Wrapper div carries the lg-only visibility: putting `hidden lg:inline-flex`
                      on ToolButton itself loses to its base `inline-flex` (Tailwind v4 orders
                      display utilities alphabetically, so `hidden` never wins). */}
                      <div className="hidden lg:inline-flex">
                        <ToolButton
                          onClick={() => setRailHidden(!railHidden)}
                          title={railHidden ? 'Show answer sheet' : 'Hide answer sheet'}
                        >
                          {railHidden ? (
                            <PanelRightOpen className="w-3.5 h-3.5" />
                          ) : (
                            <PanelRightClose className="w-3.5 h-3.5" />
                          )}
                          {railHidden ? 'Show sheet' : 'Hide sheet'}
                        </ToolButton>
                      </div>
                    </div>
                  </div>

                  {/* Mobile Tools popover — the same three controls, one tap away. */}
                  {mobileToolsOpen && (
                    <div className="lg:hidden border border-hairline bg-white p-2 flex flex-wrap items-center gap-2">
                      <ToolButton
                        tone={
                          showScratchpad || Boolean(currentItem.scratchpad?.trim())
                            ? 'accent'
                            : 'neutral'
                        }
                        onClick={() => setShowScratchpad((v) => !v)}
                        pressed={showScratchpad}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Scratchpad
                        {Boolean(currentItem.scratchpad?.trim()) && (
                          <>
                            <span className="w-1.5 h-1.5 bg-magenta" aria-hidden="true" />
                            <span className="sr-only">(has notes)</span>
                          </>
                        )}
                      </ToolButton>
                      {currentItem.type === 'parametric' && (
                        <ToolButton tone="warn" onClick={handleMutateCurrentParametric}>
                          <RefreshCw className="w-3.5 h-3.5" />
                          New numbers
                        </ToolButton>
                      )}
                      {translationLangs.length > 0 && <LangToggle languages={translationLangs} />}
                    </div>
                  )}
                </div>

                {/* Progress through the exam */}
                <div
                  className="absolute left-0 bottom-0 h-0.5 bg-magenta transition-[width] duration-300"
                  style={{ width: `${((currentIndex + 1) / Math.max(items.length, 1)) * 100}%` }}
                  aria-hidden="true"
                />
              </div>

              <ScrollArea className="flex-1 lg:min-h-0" viewportRef={questionScrollRef}>
                {/* Collapsible Official Exam Formula & Constants Reference Sheet */}
                <ExamFormulaReferenceDrawer
                  open={showFormulaSheet}
                  onClose={() => setShowFormulaSheet(false)}
                  bankTitle={session.bankTitle}
                  formulas={formulas}
                  currentTopic={currentItem.topic}
                />

                {/* Question Prompt & Answer Controls */}
                <div className="p-4 sm:p-8 lg:p-10 space-y-6 max-w-3xl mx-auto w-full">
                  {currentItem.sectionLabel && (
                    <div className="px-3 py-2 bg-ink text-booklet flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <p
                        {...scriptAttrs(
                          `${currentItem.sectionLabel} ${currentItem.sectionTitle ?? ''}`
                        )}
                        className="min-w-0 break-words font-serif-exam font-bold"
                      >
                        {currentItem.sectionLabel}
                        {currentItem.sectionTitle ? ` — ${currentItem.sectionTitle}` : ''}
                      </p>
                      <p className="font-mono-code text-xs font-bold">
                        +{formatMarks(currentItem.marks ?? 1)} marks
                        {(currentItem.negativeMarks ?? 0) > 0
                          ? ` · −${formatMarks(currentItem.negativeMarks ?? 0)} if wrong`
                          : ''}
                      </p>
                      {/* Section target from the blueprint (Full Mock papers): time spent here so
                      far against it, from the dwell refs, in a leaf that ticks on its own. */}
                      {sectionLimitMin ? (
                        <p className="basis-full font-mono-code text-xs font-bold text-panel">
                          <span aria-hidden="true">Time in this section: </span>
                          <ExamSectionTime
                            clock={clock}
                            getSpentSec={getSectionSpentSec}
                            limitMin={sectionLimitMin}
                          />
                        </p>
                      ) : null}
                    </div>
                  )}

                  {/* Translation status for this question. Timed papers never call AI (DESIGN.md:
                  no OpenRouter during an exam), so they say what is missing instead. */}
                  <p role="status" className="text-xs text-pencil empty:hidden">
                    {isTranslatingOnDemand ? (
                      <span className="motion-safe:animate-pulse">
                        Translating… uses your OpenRouter key
                      </span>
                    ) : (
                      translationNotice
                    )}
                  </p>
                  {translationUnavailable && (
                    <p className="text-xs text-pencil">{translationUnavailable}</p>
                  )}

                  {currentItem.type === 'fill_blank' ? (
                    <FillBlankPrompt
                      text={currentItem.renderedQuestionText.replace(
                        /Question prompt missing\s*/gi,
                        ''
                      )}
                      value={currentItem.userAnswer}
                      onChange={handleSetAnswer}
                    />
                  ) : (
                    <div
                      key={`stem-${reRollCount}`}
                      className="roll-in font-serif-exam text-lg sm:text-xl leading-relaxed text-ink max-w-[70ch] whitespace-pre-line"
                    >
                      <MathText
                        text={currentItem.renderedQuestionText.replace(
                          /Question prompt missing\s*/gi,
                          ''
                        )}
                      />
                    </div>
                  )}

                  {currentItem.diagramSpec && (
                    <QuestionDiagram
                      spec={currentItem.diagramSpec}
                      variables={currentItem.mutatedVariables}
                      resolvedAnswer={currentItem.resolvedCorrectAnswer}
                    />
                  )}

                  {/* Single-Select MCQ or True/False */}
                  {(currentItem.type === 'mcq_single' || currentItem.type === 'true_false') && (
                    <div className="space-y-3 pt-2">
                      {currentItem.shuffledOptions.map((optionText, optIdx) => {
                        // True/False items carry T/F ovals everywhere — the rail already does, so
                        // the booklet must not label the same question A/B.
                        const letter =
                          currentItem.type === 'true_false'
                            ? optionText === 'True'
                              ? 'T'
                              : 'F'
                            : OPTION_LETTERS[optIdx] || String(optIdx + 1);
                        const isSelected = currentItem.userAnswer === optionText;
                        return (
                          <OptionRow
                            key={optIdx}
                            letter={letter}
                            isSelected={isSelected}
                            isEliminated={eliminatedForCurrent.includes(optionText)}
                            onSelect={() => handleSelectSingleAnswer(optionText)}
                            onToggleEliminate={() => handleToggleEliminate(optionText)}
                          >
                            <MathText text={currentItem.optionLabels?.[optionText] ?? optionText} />
                          </OptionRow>
                        );
                      })}
                    </div>
                  )}

                  {/* Multi-Select MCQ */}
                  {currentItem.type === 'mcq_multi' && (
                    <div className="space-y-3 pt-2">
                      <p className="text-sm font-bold text-magenta">Select all that apply</p>
                      {currentItem.shuffledOptions.map((optionText, optIdx) => {
                        const letter = OPTION_LETTERS[optIdx] || String(optIdx + 1);
                        const currArr = Array.isArray(currentItem.userAnswer)
                          ? currentItem.userAnswer
                          : [];
                        const isSelected = currArr.includes(optionText);
                        return (
                          <OptionRow
                            key={optIdx}
                            letter={letter}
                            isSelected={isSelected}
                            isEliminated={eliminatedForCurrent.includes(optionText)}
                            onSelect={() => handleToggleMultiAnswer(optionText)}
                            onToggleEliminate={() => handleToggleEliminate(optionText)}
                          >
                            <MathText text={currentItem.optionLabels?.[optionText] ?? optionText} />
                          </OptionRow>
                        );
                      })}
                    </div>
                  )}

                  {currentItem.type === 'matching' &&
                    currentItem.pairs &&
                    currentItem.pairs.length > 0 && (
                      <MatchingAnswer
                        pairs={currentItem.pairs}
                        rights={
                          currentItem.shuffledOptions.length > 0
                            ? currentItem.shuffledOptions
                            : currentItem.pairs.map((p) => p.right)
                        }
                        value={
                          Array.isArray(currentItem.userAnswer) ? currentItem.userAnswer : undefined
                        }
                        onChange={handleSetAnswer}
                      />
                    )}

                  {currentItem.type === 'short_answer' && (
                    <ShortAnswerBox
                      value={
                        typeof currentItem.userAnswer === 'string' ? currentItem.userAnswer : ''
                      }
                      onChange={handleSelectSingleAnswer}
                      wordLimit={currentItem.wordLimit}
                    />
                  )}

                  {/* Numerical or Parametric Calculation Input */}
                  {(currentItem.type === 'numerical' || currentItem.type === 'parametric') && (
                    <div className="p-5 bg-booklet border border-ink max-w-lg">
                      <label
                        htmlFor="numeric-exam-answer"
                        className="text-sm font-bold text-ink flex items-center gap-2 mb-2"
                      >
                        <Calculator className="w-4 h-4 text-magenta" />
                        Your calculated result
                      </label>
                      <div className="flex items-stretch gap-2">
                        <input
                          id="numeric-exam-answer"
                          type="text"
                          inputMode="decimal"
                          value={String(currentItem.userAnswer ?? '')}
                          onChange={(e) => handleSelectSingleAnswer(e.target.value)}
                          placeholder="e.g. 42.5"
                          className="flex-1 min-w-0 px-3.5 py-2.5 bg-white border border-ink font-mono-code text-base font-bold text-ink"
                        />
                        {currentItem.unit && (
                          <span className="px-3.5 flex items-center bg-panel border border-hairline font-mono-code text-sm font-bold text-pencil">
                            {currentItem.unit}
                          </span>
                        )}
                      </div>
                      <div className="space-y-2 mt-2">
                        <p className="font-mono-code text-xs text-muted">
                          Precision tolerance: ±{Math.round((currentItem.tolerance ?? 0.05) * 100)}%
                          accepted.
                          {currentItem.decimals !== undefined
                            ? ` • Round to ${currentItem.decimals} decimal place${
                                currentItem.decimals === 1 ? '' : 's'
                              }.`
                            : ''}
                        </p>
                        {currentItem.answerRemark && (
                          <p className="text-sm text-pencil bg-white px-2.5 py-1.5 border border-hairline leading-relaxed max-w-[64ch] break-words">
                            <strong className="text-magenta">Remark:</strong>{' '}
                            <MathText text={currentItem.answerRemark} />
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Toggleable Per-Question Rough Work / Scratchpad */}
                  {/* Shown only while open, so Hide works on a question that has notes (the old
                  condition also OR-ed in the note text, which kept it on screen). A question with
                  notes reopens it when you move to it; the Scratchpad buttons keep a dot. */}
                  {showScratchpad && (
                    <div className="p-4 bg-booklet border border-ink max-w-2xl">
                      <div className="flex items-center justify-between gap-3 mb-2">
                        <label
                          htmlFor="exam-scratchpad"
                          className="text-sm font-bold text-ink flex items-center gap-2"
                        >
                          <FileText className="w-4 h-4 text-magenta" />
                          Scratchpad
                          <span className="font-normal text-xs text-muted">
                            Saved automatically
                          </span>
                        </label>
                        <button
                          type="button"
                          onClick={() => setShowScratchpad(false)}
                          className="min-h-6 inline-flex items-center font-mono-code text-xs font-semibold text-pencil hover:text-magenta underline cursor-pointer"
                        >
                          Hide
                        </button>
                      </div>
                      <textarea
                        id="exam-scratchpad"
                        rows={3}
                        value={currentItem.scratchpad ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setItems((prev) =>
                            prev.map((it, idx) =>
                              idx === currentIndex ? { ...it, scratchpad: val } : it
                            )
                          );
                        }}
                        placeholder="Jot down intermediate values, formula substitutions, or unit conversions here..."
                        {...scriptAttrs(currentItem.scratchpad)}
                        className="w-full px-3.5 py-2.5 bg-white border border-hairline focus:border-ink font-mono-code text-base sm:text-sm text-ink resize-y"
                      />
                    </div>
                  )}

                  {/* Untimed Practice Mode: Instant Step-by-Step Verification */}
                  {session.mode === 'practice' &&
                    (() => {
                      const hasAnswer =
                        currentItem.userAnswer !== undefined &&
                        currentItem.userAnswer !== '' &&
                        (!Array.isArray(currentItem.userAnswer) ||
                          currentItem.userAnswer.length > 0);

                      return (
                        <div className="pt-2 space-y-4">
                          {currentItem.socraticHints && !currentItem.checkedInPractice && (
                            <SocraticHintLadderCard
                              key={`hints-${currentItem.questionId}-${currentIndex}`}
                              hints={currentItem.socraticHints}
                            />
                          )}

                          {/* Dark, not magenta: Submit stays the one magenta action on the
                          exam screen. Named like the results page's WORKED SOLUTION. */}
                          <Button
                            variant="dark"
                            size="lg"
                            onClick={handleCheckInPractice}
                            aria-expanded={Boolean(currentItem.checkedInPractice)}
                            leftIcon={
                              currentItem.checkedInPractice ? (
                                <EyeOff className="w-4 h-4 text-magenta-bright" aria-hidden />
                              ) : (
                                <Eye className="w-4 h-4 text-magenta-bright" aria-hidden />
                              )
                            }
                            className="w-full sm:w-auto min-h-11 sm:min-h-0"
                          >
                            {currentItem.checkedInPractice
                              ? 'Hide worked solution'
                              : hasAnswer
                                ? 'Check answer'
                                : 'Show worked solution'}
                          </Button>

                          {currentItem.checkedInPractice && (
                            <div className="space-y-4 pt-1">
                              {/* Detailed User vs Verified Answer Comparison Grid */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-hairline">
                                <div
                                  className={`p-3.5 border ${
                                    currentItem.isCorrect
                                      ? 'bg-emerald-tint border-emerald'
                                      : 'bg-crimson-tint border-crimson'
                                  }`}
                                >
                                  <span className="text-xs font-bold text-muted block">
                                    Your answer
                                  </span>
                                  <div
                                    className={`font-mono-code text-sm font-bold mt-1 break-words ${
                                      currentItem.isCorrect ? 'text-emerald' : 'text-crimson'
                                    }`}
                                  >
                                    {!hasAnswer ? (
                                      <span className="text-crimson">No answer</span>
                                    ) : currentItem.type === 'matching' && currentItem.pairs ? (
                                      <div className="text-ink">
                                        <MatchingPairsList
                                          pairs={currentItem.pairs}
                                          answers={currentItem.userAnswer}
                                        />
                                      </div>
                                    ) : Array.isArray(currentItem.userAnswer) ? (
                                      <div className="space-y-1">
                                        {currentItem.userAnswer.map((ans, aIdx) => (
                                          <div key={aIdx}>
                                            •{' '}
                                            <MathText
                                              text={currentItem.optionLabels?.[ans] ?? ans}
                                            />
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <MathText
                                        text={`${currentItem.optionLabels?.[String(currentItem.userAnswer)] ?? currentItem.userAnswer}${
                                          currentItem.unit ? ` ${currentItem.unit}` : ''
                                        }`}
                                      />
                                    )}
                                  </div>
                                </div>

                                <div className="p-3.5 bg-emerald-tint border border-emerald">
                                  <span className="text-xs font-bold text-emerald block">
                                    Correct answer
                                  </span>
                                  <div className="font-mono-code text-sm font-bold text-ink mt-1 break-words">
                                    {currentItem.type === 'matching' && currentItem.pairs ? (
                                      <MatchingPairsList pairs={currentItem.pairs} />
                                    ) : Array.isArray(currentItem.resolvedCorrectAnswer) ? (
                                      <div className="space-y-1">
                                        {currentItem.resolvedCorrectAnswer.map((ans, aIdx) => (
                                          <div key={aIdx}>
                                            •{' '}
                                            <MathText
                                              text={currentItem.optionLabels?.[ans] ?? ans}
                                            />
                                          </div>
                                        ))}
                                      </div>
                                    ) : (
                                      <MathText
                                        text={`${currentItem.optionLabels?.[String(currentItem.resolvedCorrectAnswer)] ?? currentItem.resolvedCorrectAnswer}${
                                          currentItem.unit ? ` ${currentItem.unit}` : ''
                                        }`}
                                      />
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Status & Tolerance Details */}
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  {currentItem.isCorrect ? (
                                    <CheckCircle2 className="w-5 h-5 text-emerald" />
                                  ) : (
                                    <XCircle className="w-5 h-5 text-crimson" />
                                  )}
                                  <span
                                    className={`font-bold text-sm ${
                                      currentItem.isCorrect ? 'text-emerald' : 'text-crimson'
                                    }`}
                                  >
                                    {currentItem.isCorrect
                                      ? 'Correct — verified against the derivation'
                                      : hasAnswer
                                        ? 'Incorrect — review the steps below'
                                        : 'Unanswered — review the steps below'}
                                  </span>
                                </div>
                                {currentItem.tolerance !== undefined &&
                                  (currentItem.type === 'parametric' ||
                                    currentItem.type === 'numerical') && (
                                    <span className="font-mono-code text-xs text-muted">
                                      Tolerance: ±
                                      {((currentItem.tolerance ?? 0.05) * 100).toFixed(0)}% accepted
                                    </span>
                                  )}
                              </div>

                              <div className="space-y-3">
                                {normalizeSolutionSteps(currentItem.renderedSteps).map(
                                  (step, sIdx) => {
                                    const stepTitle = step.title?.trim() || `Step ${sIdx + 1}`;
                                    const stepExpl = step.explanation?.trim();
                                    const stepFormula = step.formula?.trim();
                                    return (
                                      <div
                                        key={sIdx}
                                        className="p-3.5 bg-white border border-hairline space-y-1.5"
                                      >
                                        <div
                                          {...scriptAttrs(stepTitle)}
                                          className="font-bold text-sm text-ink font-mono-code break-words"
                                        >
                                          {stepTitle}
                                        </div>
                                        {/* Long derivations scroll inside their box, never the page. */}
                                        {stepFormula && (
                                          <div className="max-w-full overflow-x-auto px-3 py-1.5 bg-booklet border border-hairline text-sm">
                                            <MathText text={`$${sanitizeFormula(stepFormula)}$`} />
                                          </div>
                                        )}
                                        {stepExpl && (
                                          <p className="text-sm text-pencil leading-relaxed max-w-[56ch] whitespace-pre-line break-words">
                                            <MathText text={sanitizeExplanation(stepExpl)} />
                                          </p>
                                        )}
                                      </div>
                                    );
                                  }
                                )}
                              </div>

                              {currentItem.socraticHints && (
                                <SocraticHintLadderCard
                                  key={`hints-${currentItem.questionId}-${currentIndex}`}
                                  hints={currentItem.socraticHints}
                                />
                              )}

                              {currentItem.distractorAnalysis &&
                                currentItem.distractorAnalysis.length > 0 && (
                                  <DistractorAnalysisCard
                                    items={currentItem.distractorAnalysis}
                                    correctAnswer={currentItem.resolvedCorrectAnswer}
                                  />
                                )}

                              {currentItem.codeRunnerSpec && (
                                <CodeRunnerSandboxCard spec={currentItem.codeRunnerSpec} />
                              )}

                              {currentItem.unitAnalysis && (
                                <UnitDimensionCard spec={currentItem.unitAnalysis} />
                              )}

                              {currentItem.eli5Spec && (
                                <Eli5IntuitionCard spec={currentItem.eli5Spec} />
                              )}

                              {currentItem.memoryAid && (
                                <MemoryAidCard spec={currentItem.memoryAid} />
                              )}

                              {currentItem.examStrategy && (
                                <ExamStrategyCard spec={currentItem.examStrategy} />
                              )}

                              {currentItem.playgroundSpec && (
                                <InteractivePlaygroundCanvas
                                  spec={currentItem.playgroundSpec}
                                  initialVariables={currentItem.mutatedVariables}
                                />
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                </div>
              </ScrollArea>

              {/* Submit failure banner — the save failed, the paper is still open for a retry */}
              {finalizeError && (
                <div
                  role="alert"
                  className="mx-4 sm:mx-6 mb-2 px-3 py-2 bg-crimson-tint border border-crimson flex flex-wrap items-baseline gap-x-2.5 gap-y-1"
                >
                  <span className="font-mono-code text-xs font-bold text-crimson shrink-0">
                    SUBMIT FAILED
                  </span>
                  <span className="text-sm font-semibold text-crimson">{finalizeError}</span>
                </div>
              )}

              {/* Bottom Booklet Pagination Bar. On phones Previous and Next split the bar as two
              44px buttons; the answered count is in the sticky bar's Sheet button there. */}
              <div className="px-4 sm:px-6 py-3.5 bg-panel border-t-2 border-ink flex items-center justify-between gap-2">
                <Button
                  variant="secondary"
                  size="lg"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                  leftIcon={<ChevronLeft className="w-4 h-4" aria-hidden />}
                  className="flex-1 sm:flex-none min-h-11 sm:min-h-0"
                >
                  Previous
                </Button>

                <span className="hidden sm:inline font-mono-code text-xs font-semibold text-pencil text-center">
                  {answeredCount} of {items.length} answered
                </span>

                {currentIndex < items.length - 1 ? (
                  <Button
                    variant="dark"
                    size="lg"
                    onClick={() => setCurrentIndex((i) => Math.min(items.length - 1, i + 1))}
                    rightIcon={<ChevronRight className="w-4 h-4" aria-hidden />}
                    className="flex-1 sm:flex-none min-h-11 sm:min-h-0"
                  >
                    Next
                  </Button>
                ) : (
                  <Button
                    size="lg"
                    onClick={() => setShowSubmitConfirm(true)}
                    loading={isSubmitting}
                    loadingText="Submitting…"
                    leftIcon={<Send className="w-4 h-4" aria-hidden />}
                    // On desktop, while the rail (with its own magenta Submit) is showing,
                    // this copy goes dark so the screen keeps one magenta action.
                    className={`flex-1 sm:flex-none min-h-11 sm:min-h-0 ${
                      !railHidden && !chatOpen
                        ? 'lg:bg-ink lg:hover:bg-ink-raised lg:text-booklet'
                        : ''
                    }`}
                  >
                    Submit exam
                  </Button>
                )}
              </div>
            </div>

            {/* Right Column: Sticky Optical Answer Sheet (OMR) Navigator & Timer Rail (4 cols) */}
            {!railHidden && (
              <div
                {...rail.separatorProps}
                className="relative hidden lg:block w-1.5 shrink-0 cursor-col-resize bg-ink hover:bg-magenta transition-colors touch-none before:absolute before:inset-y-0 before:-left-2.5 before:-right-2.5 before:content-['']"
              />
            )}
            {chatOpen && session.mode === 'practice' && (
              <div className="w-full lg:w-[360px] shrink-0 flex flex-col lg:min-h-0 max-h-[70vh] lg:max-h-none">
                <StudyChatPanel
                  item={items[currentIndex] ?? null}
                  bankId={session.bankId}
                  bankTitle={session.bankTitle}
                  subject={bankSubject}
                  topics={examTopics}
                  recentWrongTopics={recentWrongTopics}
                  masterySummary={masterySummary}
                  bankQuestions={bankQuestions}
                  displayLanguage={displayLang}
                  answerRevealed={Boolean(items[currentIndex]?.checkedInPractice)}
                  onClose={closeChat}
                />
              </div>
            )}

            {/* While the tutor panel is open, the answer sheet is only reachable on mobile via the
            OMR button; showing it here as well would leave three cramped columns. */}
            {(mobileSheetOpen || (!railHidden && !chatOpen)) && (
              <div
                id="exam-answer-sheet"
                className={`${mobileSheetOpen ? 'flex' : 'hidden'} ${
                  railHidden ? 'lg:hidden' : 'lg:flex'
                } lg:w-[var(--rail)] shrink-0 bg-booklet flex-col justify-between lg:min-h-0 border-t lg:border-t-0 border-ink`}
              >
                <div className="flex flex-col lg:flex-1 lg:min-h-0">
                  {/* Timer & Session Mode Box (Desktop only, since Mobile has sticky top clock) */}
                  <div className="hidden lg:flex px-5 py-4 bg-ink text-booklet border-b border-pencil items-center justify-between">
                    <div>
                      <span className="font-mono-code text-xs text-panel block">
                        {session.mode === 'timed' ? 'Time remaining' : 'Time elapsed'}
                      </span>
                      <ExamClockTimeText
                        clock={clock}
                        mode={session.mode}
                        className="font-mono-code text-2xl font-bold tabular-nums tracking-tight"
                      />
                    </div>
                    <ExamClockGlyph clock={clock} mode={session.mode} className="w-6 h-6" />
                  </div>

                  {/* Pace strip (timed papers): informational readout on a light band so the
                  standard AA-checked tokens apply. Glanceable, never an interruption. */}
                  {session.mode === 'timed' && (
                    <div className="hidden lg:block px-5 py-2 bg-booklet border-b border-hairline">
                      {/* Verdict from questions answered, not the open one: browsing ahead or
                      back no longer flips it. */}
                      <ExamPaceReadout
                        clock={clock}
                        mode={session.mode}
                        totalItems={items.length}
                        position={answeredCount + 1}
                        timeLimitSec={session.timeLimitSec}
                      />
                    </div>
                  )}

                  {/* Optical Answer Sheet (OMR) Header */}
                  <div className="px-4 sm:px-5 py-2.5 bg-panel border-b border-hairline flex items-center justify-between">
                    <span className="font-mono-code text-xs font-bold text-ink">
                      Answer sheet ({answeredCount}/{items.length})
                    </span>
                    <button
                      type="button"
                      onClick={closeMobileSheet}
                      className="min-h-11 sm:min-h-6 px-1 lg:hidden inline-flex items-center font-mono-code text-xs text-magenta font-bold cursor-pointer"
                    >
                      Hide
                    </button>
                  </div>

                  {/* High-Density Scantron Bubble Rows */}
                  <ScrollArea className="max-h-[360px] lg:max-h-none lg:flex-1 lg:min-h-0 bg-white border-b border-hairline">
                    {unansweredIdx.length > 0 && (
                      <div className="sticky top-0 z-10 px-4 py-2 bg-amber-tint border-b border-amber flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono-code text-xs font-bold text-amber">
                          {unansweredIdx.length} unanswered
                        </span>
                        <button
                          type="button"
                          onClick={() => openItemFromSheet(unansweredIdx[0])}
                          className="min-h-6 inline-flex items-center font-mono-code text-xs font-bold text-amber-deep underline cursor-pointer"
                        >
                          Jump to first
                        </button>
                      </div>
                    )}
                    <div className="divide-y divide-hairline">
                      {items.map((item, idx) => {
                        const isCurrent = idx === currentIndex;
                        const hasAnswer = isItemAnswered(item);
                        const isMissing = highlightUnanswered && !hasAnswer;
                        const sectionBreak =
                          item.sectionId &&
                          (idx === 0 || items[idx - 1].sectionId !== item.sectionId);
                        const bubbleType =
                          item.type === 'mcq_single' ||
                          item.type === 'mcq_multi' ||
                          item.type === 'true_false';

                        return (
                          <React.Fragment key={item.questionId + '-' + idx}>
                            {sectionBreak && (
                              <div
                                {...scriptAttrs(item.sectionLabel)}
                                className="px-4 py-1.5 bg-ink text-booklet font-mono-code text-xs font-bold break-words"
                              >
                                {item.sectionLabel ?? item.sectionId}
                              </div>
                            )}
                            <button
                              type="button"
                              aria-current={isCurrent ? 'true' : undefined}
                              onClick={() => openItemFromSheet(idx)}
                              className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                                isCurrent
                                  ? 'bg-magenta-tint'
                                  : isMissing
                                    ? 'bg-amber-tint hover:bg-amber-tint'
                                    : 'hover:bg-booklet'
                              }`}
                            >
                              <span className="flex items-center gap-2.5">
                                <span
                                  className={`font-mono-code text-xs font-bold w-6 text-right ${
                                    isCurrent ? 'text-magenta' : 'text-ink'
                                  }`}
                                >
                                  {String(idx + 1).padStart(2, '0')}.
                                </span>
                                {item.flagged && (
                                  <Bookmark
                                    className="w-3.5 h-3.5 text-crimson fill-crimson"
                                    aria-hidden
                                  />
                                )}
                                {/* Bubble fill and the bookmark are visual-only; say the state too. */}
                                <span className="sr-only">
                                  {hasAnswer ? 'answered' : 'unanswered'}
                                  {item.flagged ? ', flagged' : ''}
                                </span>
                              </span>

                              {bubbleType ? (
                                <span className="flex items-center gap-1.5" aria-hidden>
                                  {item.shuffledOptions.map((opt, oIdx) => {
                                    const letter =
                                      item.type === 'true_false'
                                        ? opt === 'True'
                                          ? 'T'
                                          : 'F'
                                        : OPTION_LETTERS[oIdx] || String(oIdx + 1);
                                    const filled = Array.isArray(item.userAnswer)
                                      ? item.userAnswer.includes(opt)
                                      : item.userAnswer === opt;
                                    return (
                                      <span
                                        key={oIdx}
                                        className={`w-6 h-4 rounded-full border font-mono-code text-caption font-bold flex items-center justify-center ${
                                          filled
                                            ? 'bg-magenta border-magenta text-white'
                                            : 'bg-white border-pencil/60 text-pencil'
                                        }`}
                                      >
                                        {letter}
                                      </span>
                                    );
                                  })}
                                </span>
                              ) : (
                                (() => {
                                  const chipText = hasAnswer
                                    ? item.type === 'matching'
                                      ? `${Array.isArray(item.userAnswer) ? item.userAnswer.filter(Boolean).length : 0}/${item.pairs?.length ?? 0}`
                                      : item.type === 'short_answer'
                                        ? 'Written'
                                        : String(
                                            Array.isArray(item.userAnswer)
                                              ? item.userAnswer.join(', ')
                                              : item.userAnswer
                                          )
                                    : '—';
                                  // Wraps instead of truncating: a long or Myanmar blank answer
                                  // stays readable in full.
                                  return (
                                    <span
                                      {...scriptAttrs(chipText)}
                                      className={`min-w-[72px] max-w-[8rem] break-words font-mono-code text-xs px-2.5 py-0.5 border text-center font-bold ${
                                        hasAnswer
                                          ? 'bg-magenta border-magenta text-white'
                                          : 'bg-booklet border-hairline text-muted'
                                      }`}
                                    >
                                      {chipText}
                                    </span>
                                  );
                                })()
                              )}
                            </button>
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </ScrollArea>
                </div>

                {/* Submit & Exit Controls */}
                <div className="p-4 space-y-2 bg-panel">
                  <Button
                    size="lg"
                    fullWidth
                    onClick={() => setShowSubmitConfirm(true)}
                    loading={isSubmitting}
                    loadingText="Submitting…"
                    leftIcon={<Send className="w-4 h-4" aria-hidden />}
                    className="min-h-11 sm:min-h-0"
                  >
                    Submit exam ({answeredCount}/{items.length})
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    fullWidth
                    onClick={() => setShowExitConfirm(true)}
                    disabled={isSubmitting}
                    className="min-h-11 sm:min-h-0 font-semibold text-pencil hover:text-ink"
                  >
                    Exit exam
                  </Button>
                  {/* The exam shortcuts were real but undiscoverable — one quiet disclosure fixes it.
                  Hidden on phones, which have no keyboard to use them with. */}
                  <details className="hidden sm:block pt-1">
                    <summary className="py-1 font-mono-code text-xs font-semibold text-pencil hover:text-ink cursor-pointer select-none">
                      Keyboard shortcuts
                    </summary>
                    <ul className="mt-2 space-y-1 font-mono-code text-xs text-muted">
                      <li>
                        <span className="font-bold text-ink">A–H / 1–8</span> — select answer
                      </li>
                      <li>
                        <span className="font-bold text-ink">T / F</span> — true or false
                      </li>
                      <li>
                        <span className="font-bold text-ink">N / →</span> — next question
                      </li>
                      <li>
                        <span className="font-bold text-ink">P / ←</span> — previous question
                      </li>
                      <li>
                        <span className="font-bold text-ink">M</span> — flag for review
                      </li>
                      <li>
                        <span className="font-bold text-ink">S</span> — open submit review
                      </li>
                      <li>
                        <span className="font-bold text-ink">Esc</span> — close any dialog
                      </li>
                    </ul>
                  </details>
                </div>
              </div>
            )}
          </div>

          <ConfirmModal
            open={showSubmitConfirm}
            icon={
              unansweredIdx.length > 0 ? (
                <AlertTriangle className="w-3.5 h-3.5" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )
            }
            title="Submit this exam now?"
            description={
              unansweredIdx.length > 0
                ? 'Unanswered questions will be marked wrong.'
                : 'Submitting grades the paper and opens the review.'
            }
            details={
              <div className="space-y-1">
                <div>
                  Answered: <strong>{answeredCount}</strong> of <strong>{items.length}</strong>
                </div>
                {unansweredIdx.length > 0 && (
                  <div className="text-amber-deep">
                    Unanswered: {unansweredIdx.length} (Q
                    {unansweredIdx
                      .slice(0, 8)
                      .map((i) => i + 1)
                      .join(', Q')}
                    {unansweredIdx.length > 8 ? '…' : ''})
                  </div>
                )}
                {flaggedIdx.length > 0 && (
                  <div className="text-crimson">Flagged for review: {flaggedIdx.length}</div>
                )}
              </div>
            }
            confirmLabel={unansweredIdx.length > 0 ? 'Submit anyway' : 'Submit exam'}
            cancelLabel="Keep working"
            variant={unansweredIdx.length > 0 ? 'danger' : 'primary'}
            onConfirm={() => {
              setShowSubmitConfirm(false);
              handleFinalizeExam(false);
            }}
            onCancel={() => {
              setShowSubmitConfirm(false);
              // Send the student straight to the first unanswered question instead of leaving them
              // hunting through the answer sheet.
              if (unansweredIdx.length > 0) {
                setCurrentIndex(unansweredIdx[0]);
                setHighlightUnanswered(true);
              }
            }}
          />

          <ConfirmModal
            open={showMutateConfirm}
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            title="New numbers for this question?"
            description="Your current answer and scratchpad for this question are cleared. The rest of the paper is untouched."
            confirmLabel="Roll anyway"
            cancelLabel="Keep my answer"
            variant="danger"
            onConfirm={() => {
              setShowMutateConfirm(false);
              void runMutateCurrentParametric();
            }}
            onCancel={() => setShowMutateConfirm(false)}
          />

          <ConfirmModal
            open={showExitConfirm}
            icon={<LogOut className="w-3.5 h-3.5" />}
            title="Leave the exam?"
            description="Answers save automatically. Timed papers keep counting while you are away."
            details={`Progress: ${answeredCount} of ${items.length} questions answered`}
            confirmLabel="Leave"
            cancelLabel="Keep working"
            variant="danger"
            onConfirm={() => {
              setShowExitConfirm(false);
              // Queue the save before navigating, so reopening the paper straight away
              // already sees the latest answers, time and open question.
              flushNow({ guarded: true });
              onExitSession();
            }}
            onCancel={() => setShowExitConfirm(false)}
          />
        </>
      )}
    </main>
  );
};
