import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageCircle,
  Clock,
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

import {
  buildRenderedTranslations,
  gradeExamItem,
  instantiateQuestionItem,
  interpolateTemplate,
  normalizeSolutionSteps
} from '../lib/parametricEngine';
import { normalizeQuestionRecord } from '../lib/questionQuality';
import { languageInfo } from '../lib/languages';
import { safeFetchJson } from '../lib/utils';
import { loadExampleBank } from '../lib/seedBanks';
import { sanitizeFormula, sanitizeExplanation } from '../lib/mathSanitize';
import { MathText } from './MathText';
import { LangToggle } from './LangToggle';
import { availableTranslationLanguages, localizeItem, useDisplayLang } from '../lib/lang';
import { ConfirmModal } from './ui/ConfirmModal';
import { QuestionDiagram } from '../tools/diagramGenerator';
import { InteractivePlaygroundCanvas } from '../tools/interactivePlayground';
import { Eli5IntuitionCard } from '../tools/eli5Intuition';
import { MemoryAidCard, ExamStrategyCard } from '../tools/studyAids';
import { SocraticHintLadderCard } from '../tools/socraticHintLadder';
import { DistractorAnalysisCard } from '../tools/distractorAnalyzer';
import { CodeRunnerSandboxCard } from '../tools/codeRunnerSandbox';
import { UnitDimensionCard } from '../tools/unitDimensionChecker';
import { StudyChatPanel } from './StudyChatPanel';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  ExamFormulaReferenceDrawer,
  synthesizeFormulaSheet
} from '../tools/formulaCheatSheet';

interface ExamSessionViewProps {
  session: ExamSessionRecord;
  onSessionCompleted: (completedSession: ExamSessionRecord) => void;
  onExitSession: () => void;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

type ToolTone = 'neutral' | 'active' | 'accent' | 'danger' | 'warn';

const TOOL_TONES: Record<ToolTone, string> = {
  neutral: 'bg-white border-[#18181B] text-[#18181B] hover:bg-[#FDF2F8]',
  active: 'bg-[#18181B] border-[#18181B] text-white',
  accent: 'bg-[#FDF2F8] border-[#BE185D] text-[#BE185D]',
  danger: 'bg-[#FEF2F2] border-[#B91C1C] text-[#B91C1C]',
  warn: 'bg-white border-[#B45309] text-[#B45309] hover:bg-[#FFFBEB]'
};

interface ToolButtonProps {
  tone?: ToolTone;
  onClick: () => void;
  title?: string;
  pressed?: boolean;
  className?: string;
  /** Accessible name — required when the label text is hidden on small screens. */
  ariaLabel?: string;
  children: React.ReactNode;
}

const ToolButton: React.FC<ToolButtonProps> = ({
  tone = 'neutral',
  onClick,
  title,
  pressed,
  className = '',
  ariaLabel,
  children
}) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    aria-label={ariaLabel}
    aria-pressed={pressed}
    className={`h-11 sm:h-8 px-3 border shadow-[2px_2px_0px_#18181B] font-mono-code text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${TOOL_TONES[tone]} ${className}`}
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
    className={`w-full border flex items-stretch transition-colors ${isSelected
      ? 'bg-[#FDF2F8] border-[#BE185D]'
      : 'bg-[#F4F4F6] border-[#D4D4D8] hover:border-[#18181B]'
      }`}
  >
    <button
      type="button"
      onClick={onSelect}
      className={`flex-1 min-w-0 text-left p-4 flex items-start gap-4 cursor-pointer transition-opacity ${isEliminated ? 'opacity-40' : ''
        }`}
    >
      {/* Scantron OMR Oval Bubble */}
      <span
        className={`w-8 h-6 rounded-full border-2 font-mono-code text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${isSelected
          ? 'bg-[#BE185D] border-[#BE185D] text-white'
          : 'bg-white border-[#3F3F46] text-[#3F3F46]'
          }`}
      >
        {letter}
      </span>
      <span
        className={`text-sm sm:text-base text-[#18181B] leading-snug ${isEliminated ? 'line-through decoration-2' : ''
          }`}
      >
        {children}
      </span>
    </button>
    <button
      type="button"
      onClick={onToggleEliminate}
      aria-pressed={isEliminated}
      aria-label={isEliminated ? `Restore option ${letter}` : `Cross out option ${letter}`}
      title={isEliminated ? 'Restore this option' : 'Cross out this option'}
      className={`shrink-0 min-w-14 px-1.5 flex flex-col items-center justify-center gap-0.5 border-l cursor-pointer transition-colors ${isEliminated
        ? 'border-[#BE185D] text-[#BE185D] bg-[#FDF2F8]'
        : 'border-[#D4D4D8] text-[#52525B] hover:text-[#BE185D] hover:bg-white'
        }`}
    >
      {isEliminated ? <Undo2 className="w-4 h-4" aria-hidden /> : <Strikethrough className="w-4 h-4" aria-hidden />}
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
  const [currentIndex, setCurrentIndex] = useState(0);
  // A timed paper runs on wall clock from startedAt: leaving and resuming never pauses the
  // countdown (a real exam doesn't). Practice sessions keep the lenient saved-elapsed anchor.
  const wallClockElapsedSec =
    session.mode === 'timed'
      ? Math.max(session.elapsedSec, Math.floor((Date.now() - session.startedAt) / 1000))
      : session.elapsedSec;
  const [remainingSec, setRemainingSec] = useState(
    Math.max(session.timeLimitSec - wallClockElapsedSec, 0)
  );
  const [elapsedSec, setElapsedSec] = useState(wallClockElapsedSec);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [formulas, setFormulas] = useState<FormulaSheetItem[]>([]);
  const [bankSubject, setBankSubject] = useState<string | undefined>(undefined);
  const [bankQuestions, setBankQuestions] = useState<QuestionRecord[]>([]);
  const [showFormulaSheet, setShowFormulaSheet] = useState(false);
  const [showScratchpad, setShowScratchpad] = useState(false);
  const [eliminated, setEliminated] = useState<Record<number, string[]>>({});

  const startTimeRef = useRef(Date.now() - wallClockElapsedSec * 1000);
  const handleFinalizeExamRef = useRef<(auto?: boolean) => void>(() => { });
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    setItems(session.items);
    setCurrentIndex(0);
    const wallElapsed =
      session.mode === 'timed'
        ? Math.max(session.elapsedSec, Math.floor((Date.now() - session.startedAt) / 1000))
        : session.elapsedSec;
    setRemainingSec(Math.max(session.timeLimitSec - wallElapsed, 0));
    setElapsedSec(wallElapsed);
    startTimeRef.current = Date.now() - wallElapsed * 1000;
    setIsSubmitting(false);

    // Load bank formula sheet & hydrate any missing item metadata (unit, decimals, answerRemark, diagramSpec)
    (async () => {
      if (session.bankId === 'bank-stem-final-2026') {
        await loadExampleBank().catch(() => { });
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
            if (!cleanText.startsWith('Given:') && !cleanText.startsWith('In ') && !cleanText.startsWith('Based ')) {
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
              (normQ.answerRemark
                ? interpolateTemplate(normQ.answerRemark, interpMap)
                : undefined),
            diagramSpec: it.diagramSpec ?? normQ.diagramSpec,
            playgroundSpec: it.playgroundSpec ?? normQ.playgroundSpec,
            eli5Spec: it.eli5Spec ?? normQ.eli5Spec,
            memoryAid: it.memoryAid ?? normQ.memoryAid,
            examStrategy: it.examStrategy ?? normQ.examStrategy
          };
        })
      );

      if (repairedDbQuestions.length > 0) {
        db.questions.bulkPut(repairedDbQuestions).catch(() => { });
      }

      setFormulas(
        synthesizeFormulaSheet(
          bankRecord,
          loadedQuestions.length > 0 ? loadedQuestions : session.items
        )
      );
    })();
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


  // Persist in-progress answers to IndexedDB so route refreshes preserve state
  useEffect(() => {
    if (session.status === 'in_progress' && !isSubmitting) {
      db.examSessions.put({
        ...session,
        items,
        elapsedSec
      }).catch(() => { });
    }
  }, [items]);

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

  useEffect(() => {
    // The Tools popover is per-question chrome; a new question starts with the stem visible.
    setMobileToolsOpen(false);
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
  }, [currentIndex]);

  const displayLang = useDisplayLang();
  const translationLangs = availableTranslationLanguages(items);
  const currentItem = localizeItem(items[currentIndex], displayLang);
  const [isTranslatingOnDemand, setIsTranslatingOnDemand] = useState(false);
  /** One-line transient failure notice shown near the "Translating via Sub-Agent…" chip. */
  const [translationNotice, setTranslationNotice] = useState<string | null>(null);
  const attemptedTranslationIdsRef = useRef<Set<string>>(new Set());
  /** Number of on-demand translation requests currently running across effect instances. */
  const translationInFlightRef = useRef(0);

  // On-demand Translation Sub-Agent for existing banks that were compiled before translations were stored
  useEffect(() => {
    if (!displayLang || displayLang === 'en') return;
    const targetCode = displayLang === 'both' ? (translationLangs[0] || 'my') : displayLang;
    const curr = items[currentIndex];
    if (!curr) return;

    const alreadyHasTr = Boolean(curr.renderedTranslations?.[targetCode]?.questionText);
    const hasMyanmarInStem = /[\u1000-\u109F]/.test(curr.renderedQuestionText || '');
    const attemptKey = `${curr.questionId}:${targetCode}`;
    if (alreadyHasTr || (targetCode === 'my' && hasMyanmarInStem) || attemptedTranslationIdsRef.current.has(attemptKey)) {
      return;
    }

    // Collect up to 4 items starting from currentIndex that lack this translation
    const batchToTranslate = items
      .slice(currentIndex, currentIndex + 4)
      .filter((it) => {
        const key = `${it.questionId}:${targetCode}`;
        return !it.renderedTranslations?.[targetCode]?.questionText && !attemptedTranslationIdsRef.current.has(key);
      });

    if (batchToTranslate.length === 0) return;

    let cancelled = false;
    translationInFlightRef.current += 1;
    setIsTranslatingOnDemand(true);
    setTranslationNotice(null);

    (async () => {
      try {
        const apiKey = await getDecryptedOpenRouterApiKey();
        if (!apiKey) {
          console.warn('Translation sub-agent requires an OpenRouter API key (add it in Settings).');
          return;
        }
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-OpenRouter-Key': apiKey
        };

        const langName = languageInfo(targetCode)?.name || 'Burmese';
        // Record the exact option array sent per item: the response options come back in that
        // order, and the session displays a different (shuffled) order that the labels must be
        // re-mapped onto.
        const originalOptionsById = new Map<string, string[]>();
        const { ok, status, data } = await safeFetchJson<{ translationsById?: Record<string, any>; costUsd?: number; modelUsed?: string }>(
          '/api/translate-questions',
          {
            method: 'POST',
            headers,
            body: JSON.stringify({
              targetLanguageCode: targetCode,
              targetLanguageName: langName,
              // The persisted translation contract (QuestionTranslation.options) is "same
              // length/order as QuestionRecord.options" and every read side maps persisted
              // options positionally against the original list, so we must translate the
              // unshuffled bank options — never the per-attempt shuffle.
              items: await Promise.all(batchToTranslate.map(async (it) => {
                const q = await db.questions.get(it.questionId);
                const sentOptions =
                  q?.options && q.options.length === it.shuffledOptions.length
                    ? q.options
                    : it.shuffledOptions;
                originalOptionsById.set(it.questionId, sentOptions);
                return {
                  id: it.questionId,
                  questionText: it.renderedQuestionText,
                  options: sentOptions,
                  steps: normalizeSolutionSteps(it.renderedSteps).map((s) => ({
                    title: s.title,
                    explanation: s.explanation
                  })),
                  answerRemark: it.answerRemark
                };
              }))
            })
          }
        );

        if (cancelled) return;
        if (!ok) {
          if (status >= 400 && status < 500) {
            // Definitive rejection (bad key, malformed request): retrying won't help, so treat
            // these items as attempted for the rest of the session.
            batchToTranslate.forEach((it) => attemptedTranslationIdsRef.current.add(`${it.questionId}:${targetCode}`));
          } else {
            // Network failure or server-side error: leave the items unmarked (the effect
            // retries) and surface the failure instead of silently swallowing it.
            setTranslationNotice('Translation is temporarily unavailable — will retry.');
          }
          return;
        }
        if (!data?.translationsById) return;
        const trMap = data.translationsById;
        // Mark attempted only once the request definitively succeeded — and only the ids the
        // server actually translated.
        Object.keys(trMap).forEach((qId) => attemptedTranslationIdsRef.current.add(`${qId}:${targetCode}`));

        setItems((prev) =>
          prev.map((it) => {
            const tr = trMap[it.questionId];
            if (!tr) return it;
            // The response options are in the question's ORIGINAL order (that is what we sent),
            // but this session displays the shuffled order. Key the labels by option text —
            // mapping positionally against the shuffle used to misattach them.
            const optionLabels: Record<string, string> = {};
            const sentOptions = originalOptionsById.get(it.questionId);
            if (Array.isArray(tr.options) && sentOptions) {
              const byOriginalText = new Map<string, string>();
              sentOptions.forEach((opt, i) => {
                if (tr.options[i]) byOriginalText.set(opt, String(tr.options[i]));
              });
              it.shuffledOptions.forEach((opt) => {
                const label = byOriginalText.get(opt);
                if (label) optionLabels[opt] = label;
              });
            }
            const renderedSteps = Array.isArray(tr.steps)
              ? normalizeSolutionSteps(it.renderedSteps).map((enStep, i) => ({
                title: tr.steps[i]?.title || enStep.title,
                formula: enStep.formula,
                explanation: tr.steps[i]?.explanation || enStep.explanation
              }))
              : undefined;

            return {
              ...it,
              renderedTranslations: {
                ...(it.renderedTranslations || {}),
                [targetCode]: {
                  questionText: tr.questionText || it.renderedQuestionText,
                  steps: renderedSteps,
                  answerRemark: tr.answerRemark || it.answerRemark,
                  optionLabels: Object.keys(optionLabels).length > 0 ? optionLabels : undefined
                }
              }
            };
          })
        );

        // Also persist the newly generated translations back into IndexedDB questions table
        for (const [qId, tr] of Object.entries(trMap)) {
          const existingQ = await db.questions.get(qId);
          if (existingQ) {
            await db.questions.put({
              ...existingQ,
              translations: {
                ...(existingQ.translations || {}),
                [targetCode]: tr
              }
            });
          }
        }

        // Accumulate on-demand translation cost into the bank's actualCostUsd
        if (typeof data.costUsd === 'number' && data.costUsd > 0 && session.bankId) {
          const bank = await db.questionBanks.get(session.bankId);
          if (bank) {
            await db.questionBanks.put({
              ...bank,
              actualCostUsd: (bank.actualCostUsd || 0) + data.costUsd,
              updatedAt: Date.now()
            });
          }
        }
      } catch {
        // Transient failure: leave the items unmarked (retryable) and surface it.
        setTranslationNotice('Translation is temporarily unavailable — will retry.');
      } finally {
        translationInFlightRef.current = Math.max(0, translationInFlightRef.current - 1);
        if (translationInFlightRef.current === 0) setIsTranslatingOnDemand(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [displayLang, currentIndex, items]);

  const RAIL_MIN = 340;
  const RAIL_MAX = 520;
  const RAIL_DEFAULT = 360;
  const [railWidth, setRailWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('exam-rail-width'));
    return saved >= RAIL_MIN && saved <= RAIL_MAX ? saved : RAIL_DEFAULT;
  });
  const [railHidden, setRailHidden] = useState<boolean>(
    () => localStorage.getItem('exam-rail-hidden') === '1'
  );
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [showMutateConfirm, setShowMutateConfirm] = useState(false);
  // Collapses Scratchpad / Mutate / language toggle into one popover on phones so the question
  // stem starts near the top of the viewport instead of below four rows of chrome.
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  // Visually-hidden polite announcements for the final countdown. The visible clock must NOT
  // use aria-live: a polite announcement every second for five minutes makes the exam
  // unusable with a screen reader, so only whole-minute milestones are announced instead.
  const [timeAnnouncement, setTimeAnnouncement] = useState('');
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
  useEffect(() => {
    localStorage.setItem('exam-rail-width', String(railWidth));
  }, [railWidth]);
  useEffect(() => {
    localStorage.setItem('exam-rail-hidden', railHidden ? '1' : '0');
  }, [railHidden]);

  const startRailDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = railWidth;
    const move = (ev: PointerEvent) => {
      setRailWidth(Math.min(RAIL_MAX, Math.max(RAIL_MIN, startW - (ev.clientX - startX))));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  useEffect(() => {
    handleFinalizeExamRef.current = handleFinalizeExam;
  });

  // Countdown / Elapsed Timer with Drift-Resistant Ref & Visibility Handling
  useEffect(() => {
    const updateTime = () => {
      if (isSubmittingRef.current) return;
      const elapsed = Math.max(0, Math.floor((Date.now() - startTimeRef.current) / 1000));
      setElapsedSec(elapsed);

      if (session.mode === 'timed') {
        const remaining = Math.max(0, session.timeLimitSec - elapsed);
        setRemainingSec(remaining);
        if (remaining <= 0) {
          handleFinalizeExamRef.current(true);
        }
      }
    };

    const interval = setInterval(updateTime, 1000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        updateTime();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [session.mode, session.timeLimitSec]);

  const formatClock = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  useEffect(() => {
    if (session.mode !== 'timed') return;
    if (remainingSec <= 0 || remainingSec > 300 || remainingSec % 60 !== 0) return;
    setTimeAnnouncement(
      `${remainingSec / 60} minute${remainingSec === 60 ? '' : 's'} remaining`
    );
  }, [remainingSec, session.mode]);

  const handleSelectSingleAnswer = (val: string) => {
    setFinalizeError(null);
    setItems((prev) =>
      prev.map((it, idx) =>
        idx === currentIndex
          ? { ...it, userAnswer: val, checkedInPractice: false }
          : it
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
        return { ...it, userAnswer: nextArr, checkedInPractice: false };
      })
    );
  };

  const eliminatedForCurrent = eliminated[currentIndex] ?? [];

  const restoreOption = (val: string) => {
    setEliminated((prev) => ({
      ...prev,
      [currentIndex]: (prev[currentIndex] ?? []).filter((v) => v !== val)
    }));
  };

  const handleToggleEliminate = (val: string) => {
    if (eliminatedForCurrent.includes(val)) {
      restoreOption(val);
      return;
    }
    setEliminated((prev) => ({
      ...prev,
      [currentIndex]: [...(prev[currentIndex] ?? []), val]
    }));
    // A crossed-out option can't also be the chosen answer.
    setItems((prev) =>
      prev.map((it, idx) => {
        if (idx !== currentIndex) return it;
        if (Array.isArray(it.userAnswer)) {
          return it.userAnswer.includes(val)
            ? { ...it, userAnswer: it.userAnswer.filter((v) => v !== val), checkedInPractice: false }
            : it;
        }
        return it.userAnswer === val
          ? { ...it, userAnswer: undefined, checkedInPractice: false }
          : it;
      })
    );
  };

  const handleToggleFlag = async () => {
    const nextFlag = !currentItem.flagged;
    setItems((prev) =>
      prev.map((it, idx) =>
        idx === currentIndex ? { ...it, flagged: nextFlag } : it
      )
    );
    const qRecord = await db.questions.get(currentItem.questionId);
    if (qRecord) {
      await db.questions.put({
        ...qRecord,
        stats: { ...qRecord.stats, bookmarked: nextFlag }
      });
    }
  };

  const runMutateCurrentParametric = async () => {
    const qRecord = await db.questions.get(currentItem.questionId);
    if (!qRecord) return;
    const freshlyMutated = instantiateQuestionItem(qRecord);
    setItems((prev) =>
      prev.map((it, idx) => (idx === currentIndex ? freshlyMutated : it))
    );
  };

  const handleMutateCurrentParametric = async () => {
    // Re-rolling replaces the instantiated item, which silently discards the typed answer and
    // any scratchpad notes — ask before destroying that work, mutate freely when there is none.
    const hasWork =
      isItemAnswered(currentItem) || Boolean(currentItem.scratchpad?.trim());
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
        const correct = gradeExamItem(it);
        return { ...it, isCorrect: correct, checkedInPractice: true };
      })
    );
  };

  const handleFinalizeExam = async (autoTriggered = false) => {
    if (isSubmitting || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setFinalizeError(null);

    const gradedItems = items.map((it) => {
      const correct = gradeExamItem(it);
      return { ...it, isCorrect: correct };
    });

    const totalCorrect = gradedItems.filter((it) => it.isCorrect).length;

    // Update per-question statistics in IndexedDB. Navigation (onSessionCompleted) is
    // deliberately fired AFTER the transaction commits — a throw there must not roll back
    // the stats + session save. On failure the paper stays open: the banner tells the
    // student to retry, and the submit lock is released so they can.
    let completedRecord: ExamSessionRecord | null = null;
    let questionsForMemory: Map<string, QuestionRecord> | null = null;
    try {
      await db.transaction(
        'rw',
        db.questions,
        db.examSessions,
        db.reviewItems,
        async () => {
          const questionIds = gradedItems.map((it) => it.questionId);
          const questions = await db.questions.bulkGet(questionIds);
          questionsForMemory = new Map(
            questions.filter((q): q is QuestionRecord => q !== null).map((q) => [q.id, q])
          );
          const updated = questions
            .map((q, i) => {
              if (!q) return null;
              const item = gradedItems[i];
              return {
                ...q,
                stats: {
                  timesSeen: (q.stats?.timesSeen || 0) + 1,
                  timesCorrect:
                    (q.stats?.timesCorrect || 0) + (item.isCorrect ? 1 : 0),
                  timesWrong:
                    (q.stats?.timesWrong || 0) + (item.isCorrect ? 0 : 1),
                  lastAttemptedAt: Date.now(),
                  bookmarked: item.flagged
                }
              };
            })
            .filter((q): q is NonNullable<typeof q> => q !== null);
          if (updated.length > 0) await db.questions.bulkPut(updated);

          completedRecord = {
            ...session,
            elapsedSec: autoTriggered ? session.timeLimitSec : elapsedSec,
            completedAt: Date.now(),
            status: 'completed',
            autoSubmitted: autoTriggered,
            score: totalCorrect,
            totalQuestions: gradedItems.length,
            items: gradedItems
          };

          await db.examSessions.put(completedRecord);

          // Spaced-repetition queue: wrong answers (re)enter the drill queue, correct
          // answers advance entries that already exist. Same transaction as grading so
          // a crash can never desync the queue from the results it was derived from.
          await updateReviewQueueAfterExam(session.bankId, gradedItems);
        }
      );
      if (completedRecord) onSessionCompleted(completedRecord);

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

  const isItemAnswered = (it: InstantiatedExamItem) =>
    Array.isArray(it.userAnswer)
      ? it.userAnswer.length > 0
      : it.userAnswer !== undefined && String(it.userAnswer).trim() !== '';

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
   *  A-F / 1-6  select option        → / N  next question
   *  ← / P      previous question     F      flag for review
   *  S          open submit review    Esc    close any open dialog
   */
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null): boolean => {
      const el = target as HTMLElement | null;
      if (!el) return false;
      const tag = el.tagName;
      return (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        el.isContentEditable === true
      );
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target)) return;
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
      if (lower === 'f') {
        event.preventDefault();
        void handleToggleFlag();
        return;
      }
      if (lower === 's') {
        event.preventDefault();
        setShowSubmitConfirm(true);
        return;
      }

      // Option selection: A-H letters, or 1-8 digits, mapping onto the visible option order.
      if (item.type === 'mcq_single' || item.type === 'mcq_multi' || item.type === 'true_false') {
        const letterIdx = /^[a-h]$/i.test(key) ? key.toUpperCase().charCodeAt(0) - 65 : -1;
        const digitIdx = /^[1-8]$/.test(key) ? Number(key) - 1 : -1;
        const optIdx = letterIdx >= 0 ? letterIdx : digitIdx;
        if (optIdx >= 0 && optIdx < item.shuffledOptions.length) {
          event.preventDefault();
          const optionText = item.shuffledOptions[optIdx];
          if (item.type === 'mcq_multi') {
            restoreOption(optionText);
            handleToggleMultiAnswer(optionText);
          } else {
            handleSelectSingleAnswer(optionText);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    items,
    currentIndex,
    showSubmitConfirm,
    showExitConfirm,
    showMutateConfirm,
    showFormulaSheet
  ]);

  return (
    <div className="p-2 pr-4 sm:p-3 sm:pr-5 lg:p-5 min-h-dvh lg:h-dvh" style={{ ['--rail' as string]: `${railWidth}px` }}>
      <span className="sr-only" role="status" aria-live="polite">
        {timeAnnouncement}
      </span>
      <div className="flex flex-col lg:flex-row bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] min-h-[calc(100dvh-16px)] sm:min-h-[calc(100dvh-24px)] lg:min-h-0 lg:h-full lg:overflow-hidden">
        {/* Mobile Sticky Top Exam Bar (<lg) */}
        <div className="lg:hidden sticky top-0 z-20 px-4 py-2.5 bg-[#18181B] text-[#F4F4F6] border-b border-[#3F3F46] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock
              className={`w-4 h-4 shrink-0 ${session.mode === 'timed' && remainingSec < 120
                ? 'text-[#F87171] animate-pulse'
                : 'text-[#F472B6]'
                }`}
            />
            <span
              className="font-mono-code text-base font-bold tabular-nums"
              role="timer"
              aria-label={
                session.mode === 'timed'
                  ? `${Math.floor(remainingSec / 60)} minutes ${remainingSec % 60} seconds remaining`
                  : `${Math.floor(elapsedSec / 60)} minutes elapsed`
              }
            >
              {session.mode === 'timed'
                ? formatClock(remainingSec)
                : formatClock(elapsedSec)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowFormulaSheet((v) => !v)}
              aria-label="Formula sheet"
              className={`min-h-11 sm:min-h-0 px-2 py-1 font-mono-code text-xs font-bold cursor-pointer flex items-center gap-1 ${showFormulaSheet
                ? 'bg-[#F472B6] text-[#18181B]'
                : 'bg-[#3F3F46] text-[#F4F4F6]'
                }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Formulas</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileSheetOpen((v) => !v)}
              className="min-h-11 sm:min-h-0 px-2.5 py-1 bg-[#BE185D] text-white font-mono-code text-xs font-bold cursor-pointer"
            >
              {mobileSheetOpen ? 'Close Sheet' : `OMR (${answeredCount}/${items.length})`}
            </button>
            <button
              type="button"
              onClick={() => setShowExitConfirm(true)}
              aria-label="Exit exam"
              className="min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 inline-flex items-center justify-center px-2 py-1 bg-[#3F3F46] text-[#F4F4F6] font-mono-code text-xs font-semibold cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Exit</span>
            </button>
          </div>
        </div>

        {/* Left / Main Exam Booklet Sheet (8 cols) */}
        <div className={`${mobileSheetOpen ? 'hidden lg:flex' : 'flex'} flex-1 min-w-0 flex-col justify-between lg:min-h-0`}>
          {/* Booklet Subheader Bar — Always Sticky at Top */}
          <div className="relative bg-[#E4E4E7] border-b border-[#18181B] shrink-0 z-10">
            <div className="px-4 sm:px-6 pt-3 pb-3 flex flex-col gap-3">
              {/* Row 1 — where am I, plus per-item actions. Never wraps: the title truncates so the
                  flag button stays beside the item number instead of dropping to its own row. */}
              <div className="flex flex-nowrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-x-3">
                  <span className="h-8 inline-flex items-center whitespace-nowrap font-mono-code text-xs font-bold px-3 bg-[#18181B] text-[#F4F4F6] tabular-nums">
                    ITEM {currentIndex + 1}
                    <span className="mx-1.5 text-[#52525B]">/</span>
                    {items.length}
                  </span>
                  <div className="flex min-w-0 flex-col leading-tight">
                    <span className="font-serif-exam font-bold text-base text-[#18181B] truncate">
                      {currentItem.topic}
                    </span>
                    <span className="font-mono-code text-xs text-[#52525B]">
                      {currentItem.serialCode}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {railHidden && (
                    <div className="hidden lg:flex items-center gap-2">
                      <span className="font-mono-code text-sm font-bold tabular-nums px-2">
                        {session.mode === 'timed' ? formatClock(remainingSec) : formatClock(elapsedSec)}
                      </span>
                      <ToolButton
                        onClick={() => setShowExitConfirm(true)}
                      >
                        Exit
                      </ToolButton>
                    </div>
                  )}
                  <ToolButton
                    tone={currentItem.flagged ? 'danger' : 'neutral'}
                    onClick={handleToggleFlag}
                    pressed={Boolean(currentItem.flagged)}
                    title="Flag this item to review later (shortcut: F)"
                    ariaLabel={currentItem.flagged ? 'Flagged — select to unflag' : 'Flag this item for review'}
                  >
                    <Bookmark className={`w-3.5 h-3.5 ${currentItem.flagged ? 'fill-[#B91C1C]' : ''}`} />
                    <span className="hidden sm:inline">{currentItem.flagged ? 'Flagged' : 'Flag'}</span>
                  </ToolButton>
                </div>
              </div>

              {/* Row 2 — reference tools (left) and view settings (right).
                  Scratchpad / Mutate / language live inline on desktop and inside one "Tools"
                  popover on phones, so the stem is not buried under four rows of chrome. */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Duplicated in the mobile sticky bar, so the booklet copy is desktop-only —
                      one less wrapped row between the student and the question on phones. */}
                  <div className="hidden lg:inline-flex">
                    <ToolButton
                      tone={showFormulaSheet ? 'active' : 'neutral'}
                      onClick={() => setShowFormulaSheet((v) => !v)}
                      pressed={showFormulaSheet}
                      title="Open Official Course Formula & Constants Reference Sheet"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[#BE185D]" />
                      Formula Sheet
                      <span className="px-1.5 py-px text-[11px] leading-4 bg-[#BE185D] text-white tabular-nums">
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
                      title="Open Rough Work / Calculation Scratchpad"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Scratchpad
                      {Boolean(currentItem.scratchpad?.trim()) && (
                        <span className="w-1.5 h-1.5 bg-[#BE185D]" aria-label="Has notes" />
                      )}
                    </ToolButton>
                  </div>

                  {currentItem.type === 'parametric' && (
                    <div className="hidden lg:inline-flex">
                      <ToolButton
                        tone="warn"
                        onClick={handleMutateCurrentParametric}
                        title="Re-roll dynamic variable values and recompute exact formula solution"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Mutate Numbers
                      </ToolButton>
                    </div>
                  )}

                  <div className="lg:hidden">
                    <ToolButton
                      tone={mobileToolsOpen ? 'active' : 'neutral'}
                      onClick={() => setMobileToolsOpen((v) => !v)}
                      pressed={mobileToolsOpen}
                      title="Scratchpad, number mutation and language tools"
                      ariaLabel="Question tools"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                    </ToolButton>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isTranslatingOnDemand && (
                    <span className="px-2 py-1 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] font-mono-code text-[11px] font-bold animate-pulse">
                      Translating via Sub-Agent…
                    </span>
                  )}
                  {translationNotice && (
                    <span className="px-2 py-1 font-mono-code text-[11px] text-[#52525B]">
                      {translationNotice}
                    </span>
                  )}
                  <div className="hidden lg:inline-flex">
                    <LangToggle languages={translationLangs} />
                  </div>
                  {session.mode === 'practice' && (
                    <ToolButton
                      tone={chatOpen ? 'active' : 'neutral'}
                      onClick={() => toggleChat()}
                      pressed={chatOpen}
                      title="Ask a tutor about this question (practice mode)"
                      ariaLabel="Ask the tutor"
                    >
                      <MessageCircle className="w-3.5 h-3.5 text-[#BE185D]" />
                      <span className="hidden sm:inline">Ask tutor</span>
                    </ToolButton>
                  )}
                  {/* Wrapper div carries the lg-only visibility: putting `hidden lg:inline-flex`
                      on ToolButton itself loses to its base `inline-flex` (Tailwind v4 orders
                      display utilities alphabetically, so `hidden` never wins). */}
                  <div className="hidden lg:inline-flex">
                    <ToolButton
                      onClick={() => setRailHidden((h) => !h)}
                      title={railHidden ? 'Show answer sheet' : 'Hide answer sheet'}
                    >
                      {railHidden ? <PanelRightOpen className="w-3.5 h-3.5" /> : <PanelRightClose className="w-3.5 h-3.5" />}
                      {railHidden ? 'Show sheet' : 'Hide sheet'}
                    </ToolButton>
                  </div>
                </div>
              </div>

              {/* Mobile Tools popover — the same three controls, one tap away. */}
              {mobileToolsOpen && (
                <div className="lg:hidden border border-[#D4D4D8] bg-white p-2 flex flex-wrap items-center gap-2">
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
                  </ToolButton>
                  {currentItem.type === 'parametric' && (
                    <ToolButton tone="warn" onClick={handleMutateCurrentParametric}>
                      <RefreshCw className="w-3.5 h-3.5" />
                      Mutate Numbers
                    </ToolButton>
                  )}
                  <LangToggle languages={translationLangs} />
                </div>
              )}
            </div>

            {/* Progress through the exam */}
            <div
              className="absolute left-0 bottom-0 h-0.5 bg-[#BE185D] transition-[width] duration-300"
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
              <div className="font-serif-exam text-lg sm:text-xl leading-relaxed text-[#18181B] max-w-[70ch] whitespace-pre-line">
                <MathText text={currentItem.renderedQuestionText.replace(/Question prompt missing\s*/gi, '')} />
              </div>

              {currentItem.diagramSpec && (
                <QuestionDiagram
                  spec={currentItem.diagramSpec}
                  variables={currentItem.mutatedVariables}
                  resolvedAnswer={currentItem.resolvedCorrectAnswer}
                />
              )}

              {/* Single-Select MCQ or True/False */}
              {(currentItem.type === 'mcq_single' ||
                currentItem.type === 'true_false') && (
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
                          onSelect={() => {
                            restoreOption(optionText);
                            handleSelectSingleAnswer(optionText);
                          }}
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
                  <p className="text-sm font-bold text-[#BE185D]">
                    Select all that apply
                  </p>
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
                        onSelect={() => {
                          restoreOption(optionText);
                          handleToggleMultiAnswer(optionText);
                        }}
                        onToggleEliminate={() => handleToggleEliminate(optionText)}
                      >
                        <MathText text={currentItem.optionLabels?.[optionText] ?? optionText} />
                      </OptionRow>
                    );
                  })}
                </div>
              )}

              {/* Numerical or Parametric Calculation Input */}
              {(currentItem.type === 'numerical' ||
                currentItem.type === 'parametric') && (
                  <div className="p-5 bg-[#F4F4F6] border border-[#18181B] max-w-lg">
                    <label
                      htmlFor="numeric-exam-answer"
                      className="text-sm font-bold text-[#18181B] flex items-center gap-2 mb-2"
                    >
                      <Calculator className="w-4 h-4 text-[#BE185D]" />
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
                        className="flex-1 min-w-0 px-3.5 py-2.5 bg-white border border-[#18181B] font-mono-code text-base font-bold text-[#18181B]"
                      />
                      {currentItem.unit && (
                        <span className="px-3.5 flex items-center bg-[#E4E4E7] border border-[#D4D4D8] font-mono-code text-sm font-bold text-[#3F3F46]">
                          {currentItem.unit}
                        </span>
                      )}
                    </div>
                    <div className="space-y-2 mt-2">
                      <p className="font-mono-code text-xs text-[#52525B]">
                        Precision tolerance: ±
                        {Math.round((currentItem.tolerance ?? 0.05) * 100)}% accepted.
                        {currentItem.decimals !== undefined
                          ? ` • Round to ${currentItem.decimals} decimal place${currentItem.decimals === 1 ? '' : 's'
                          }.`
                          : ''}
                      </p>
                      {currentItem.answerRemark && (
                        <p className="text-xs text-[#3F3F46] bg-white px-2.5 py-1.5 border border-[#D4D4D8] leading-snug">
                          <strong className="text-[#BE185D]">Remark:</strong>{' '}
                          <MathText text={currentItem.answerRemark} />
                        </p>
                      )}
                    </div>
                  </div>
                )}

              {/* Toggleable Per-Question Rough Work / Scratchpad */}
              {(showScratchpad || Boolean(currentItem.scratchpad?.trim())) && (
                <div className="p-4 bg-[#F4F4F6] border border-[#18181B] max-w-2xl">
                  <div className="flex items-center justify-between gap-3 mb-2">
                    <label
                      htmlFor="exam-scratchpad"
                      className="text-sm font-bold text-[#18181B] flex items-center gap-2"
                    >
                      <FileText className="w-4 h-4 text-[#BE185D]" />
                      Scratchpad
                      <span className="font-normal text-xs text-[#52525B]">
                        Saved automatically
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowScratchpad(false)}
                      className="font-mono-code text-xs font-semibold text-[#3F3F46] hover:text-[#BE185D] underline cursor-pointer"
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
                    className="w-full px-3.5 py-2.5 bg-white border border-[#D4D4D8] focus:border-[#18181B] font-mono-code text-xs text-[#18181B] resize-y"
                  />
                </div>
              )}

              {/* Untimed Practice Mode: Instant Step-by-Step Verification */}
              {session.mode === 'practice' && (() => {
                const hasAnswer =
                  currentItem.userAnswer !== undefined &&
                  currentItem.userAnswer !== '' &&
                  (!Array.isArray(currentItem.userAnswer) || currentItem.userAnswer.length > 0);

                return (
                  <div className="pt-2 space-y-4">
                    {currentItem.socraticHints && !currentItem.checkedInPractice && (
                      <SocraticHintLadderCard
                        key={`hints-${currentItem.questionId}-${currentIndex}`}
                        hints={currentItem.socraticHints}
                      />
                    )}

                    <button
                      type="button"
                      onClick={handleCheckInPractice}
                      className="px-4 py-2 bg-[#18181B] hover:bg-[#3F3F46] text-white font-mono-code text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      {currentItem.checkedInPractice ? (
                        <>
                          <EyeOff className="w-4 h-4 text-[#F472B6]" />
                          Hide Derivation
                        </>
                      ) : (
                        <>
                          <Eye className="w-4 h-4 text-[#F472B6]" />
                          Check Answer & Reveal Derivation
                        </>
                      )}
                    </button>

                    {currentItem.checkedInPractice && (
                      <div className="space-y-4 pt-1">
                        {/* Detailed User vs Verified Answer Comparison Grid */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-[#D4D4D8]">
                          <div
                            className={`p-3.5 border ${currentItem.isCorrect
                                ? 'bg-[#F0FDF4] border-[#15803D]'
                                : 'bg-[#FEF2F2] border-[#B91C1C]'
                              }`}
                          >
                            <span className="text-xs font-bold text-[#52525B] block">
                              Your answer
                            </span>
                            <div
                              className={`font-mono-code text-sm font-bold mt-1 break-words ${currentItem.isCorrect ? 'text-[#15803D]' : 'text-[#B91C1C]'
                                }`}
                            >
                              {!hasAnswer ? (
                                <span className="text-[#B91C1C]">[No Answer Submitted Yet]</span>
                              ) : Array.isArray(currentItem.userAnswer) ? (
                                <div className="space-y-1">
                                  {currentItem.userAnswer.map((ans, aIdx) => (
                                    <div key={aIdx}>
                                      • <MathText text={currentItem.optionLabels?.[ans] ?? ans} />
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <MathText
                                  text={`${currentItem.optionLabels?.[String(currentItem.userAnswer)] ?? currentItem.userAnswer}${currentItem.unit ? ` ${currentItem.unit}` : ''
                                    }`}
                                />
                              )}
                            </div>
                          </div>

                          <div className="p-3.5 bg-[#F0FDF4] border border-[#15803D]">
                            <span className="text-xs font-bold text-[#15803D] block">
                              Correct answer
                            </span>
                            <div className="font-mono-code text-sm font-bold text-[#18181B] mt-1 break-words">
                              {Array.isArray(currentItem.resolvedCorrectAnswer) ? (
                                <div className="space-y-1">
                                  {currentItem.resolvedCorrectAnswer.map((ans, aIdx) => (
                                    <div key={aIdx}>
                                      • <MathText text={currentItem.optionLabels?.[ans] ?? ans} />
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <MathText
                                  text={`${currentItem.optionLabels?.[String(currentItem.resolvedCorrectAnswer)] ?? currentItem.resolvedCorrectAnswer}${currentItem.unit ? ` ${currentItem.unit}` : ''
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
                              <CheckCircle2 className="w-5 h-5 text-[#15803D]" />
                            ) : (
                              <XCircle className="w-5 h-5 text-[#B91C1C]" />
                            )}
                            <span
                              className={`font-bold text-sm ${currentItem.isCorrect ? 'text-[#15803D]' : 'text-[#B91C1C]'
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
                            (currentItem.type === 'parametric' || currentItem.type === 'numerical') && (
                              <span className="font-mono-code text-xs text-[#52525B]">
                                Tolerance: ±{((currentItem.tolerance ?? 0.05) * 100).toFixed(0)}% accepted
                              </span>
                            )}
                        </div>

                        <div className="space-y-3">
                          {normalizeSolutionSteps(currentItem.renderedSteps).map((step, sIdx) => {
                            const stepTitle = step.title?.trim() || `Step ${sIdx + 1}`;
                            const stepExpl = step.explanation?.trim();
                            const stepFormula = step.formula?.trim();
                            return (
                              <div
                                key={sIdx}
                                className="p-3.5 bg-white border border-[#D4D4D8] space-y-1.5"
                              >
                                <div className="font-bold text-xs text-[#18181B] font-mono-code">
                                  {stepTitle}
                                </div>
                                {stepFormula && (
                                  <div className="px-3 py-1.5 bg-[#F4F4F6] border border-[#D4D4D8] text-sm">
                                    <MathText text={`$${sanitizeFormula(stepFormula)}$`} />
                                  </div>
                                )}
                                {stepExpl && (
                                  <p className="text-sm text-[#3F3F46] leading-relaxed whitespace-pre-line">
                                    <MathText text={sanitizeExplanation(stepExpl)} />
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {currentItem.socraticHints && (
                          <SocraticHintLadderCard
                            key={`hints-${currentItem.questionId}-${currentIndex}`}
                            hints={currentItem.socraticHints}
                          />
                        )}

                        {currentItem.distractorAnalysis && currentItem.distractorAnalysis.length > 0 && (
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

                        {currentItem.memoryAid && <MemoryAidCard spec={currentItem.memoryAid} />}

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
              className="mx-4 sm:mx-6 mb-2 px-3 py-2 bg-[#FEF2F2] border border-[#B91C1C] flex items-center gap-2.5"
            >
              <span className="font-mono-code text-xs font-bold text-[#B91C1C] shrink-0">
                SUBMIT FAILED
              </span>
              <span className="font-mono-code text-xs font-semibold text-[#B91C1C]">
                {finalizeError}
              </span>
            </div>
          )}

          {/* Bottom Booklet Pagination Bar */}
          <div className="px-4 sm:px-6 py-3.5 bg-[#E4E4E7] border-t-2 border-[#18181B] flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={currentIndex === 0}
              onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
              className="px-3.5 py-2.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#FDF2F8] disabled:opacity-40 disabled:hover:bg-white disabled:cursor-not-allowed font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Previous</span>
            </button>

            <span className="font-mono-code text-xs font-semibold text-[#3F3F46] text-center">
              {answeredCount} of {items.length} answered
            </span>

            {currentIndex < items.length - 1 ? (
              <button
                type="button"
                onClick={() =>
                  setCurrentIndex((i) => Math.min(items.length - 1, i + 1))
                }
                className="px-3.5 py-2.5 bg-[#18181B] hover:bg-[#3F3F46] text-white border border-[#18181B] shadow-[2px_2px_0px_#BE185D] font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(true)}
                disabled={isSubmitting}
                className="px-4 py-2.5 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-60 disabled:cursor-not-allowed text-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Submit exam</span>
              </button>
            )}
          </div>
        </div>

        {/* Right Column: Sticky Optical Answer Sheet (OMR) Navigator & Timer Rail (4 cols) */}
        {!railHidden && (
          <div
            role="separator"
            aria-orientation="vertical"
            title="Drag to resize · double-click to reset"
            onPointerDown={startRailDrag}
            onDoubleClick={() => setRailWidth(RAIL_DEFAULT)}
            className="hidden lg:block w-1.5 shrink-0 cursor-col-resize bg-[#18181B] hover:bg-[#BE185D] transition-colors touch-none"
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
          className={`${mobileSheetOpen ? 'flex' : 'hidden'} ${railHidden ? 'lg:hidden' : 'lg:flex'
            } lg:w-[var(--rail)] shrink-0 bg-[#F4F4F6] flex-col justify-between lg:min-h-0 border-t lg:border-t-0 border-[#18181B]`}
        >
          <div className="flex flex-col lg:flex-1 lg:min-h-0">
            {/* Timer & Session Mode Box (Desktop only, since Mobile has sticky top clock) */}
            <div className="hidden lg:flex px-5 py-4 bg-[#18181B] text-[#F4F4F6] border-b border-[#3F3F46] items-center justify-between">
              <div>
                <span className="font-mono-code text-xs text-[#E4E4E7] block">
                  {session.mode === 'timed'
                    ? 'Time remaining'
                    : 'Time elapsed'}
                </span>
                <span
                  className="font-mono-code text-2xl font-bold tabular-nums tracking-tight"
                  role="timer"
                >
                  {session.mode === 'timed'
                    ? formatClock(remainingSec)
                    : formatClock(elapsedSec)}
                </span>
              </div>
              <Clock
                className={`w-6 h-6 ${session.mode === 'timed' && remainingSec < 120
                  ? 'text-[#F87171] animate-pulse'
                  : 'text-[#F472B6]'
                  }`}
              />
            </div>

            {/* Optical Answer Sheet (OMR) Header */}
            <div className="px-4 sm:px-5 py-2.5 bg-[#E4E4E7] border-b border-[#D4D4D8] flex items-center justify-between">
              <span className="font-mono-code text-xs font-bold text-[#18181B]">
                Answer sheet ({answeredCount}/{items.length})
              </span>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                className="lg:hidden font-mono-code text-xs text-[#BE185D] font-bold cursor-pointer"
              >
                Hide
              </button>
            </div>

            {/* High-Density Scantron Bubble Rows */}
            <ScrollArea className="max-h-[360px] lg:max-h-none lg:flex-1 lg:min-h-0 bg-white border-b border-[#D4D4D8]">
              {unansweredIdx.length > 0 && (
                <div className="sticky top-0 z-10 px-4 py-2 bg-[#FFFBEB] border-b border-[#B45309] flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-code text-xs font-bold text-[#B45309]">
                    {unansweredIdx.length} unanswered
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentIndex(unansweredIdx[0]);
                      setMobileSheetOpen(false);
                    }}
                    className="font-mono-code text-xs font-bold text-[#B45309] underline cursor-pointer"
                  >
                    Jump to first
                  </button>
                </div>
              )}
              <div className="divide-y divide-[#D4D4D8]">
                {items.map((item, idx) => {
                  const isCurrent = idx === currentIndex;
                  const hasAnswer = isItemAnswered(item);
                  const isMissing = highlightUnanswered && !hasAnswer;

                  return (
                    <button
                      type="button"
                      key={item.questionId + '-' + idx}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => {
                        setCurrentIndex(idx);
                        setMobileSheetOpen(false);
                      }}
                      className={`w-full text-left px-4 py-2.5 flex items-center justify-between cursor-pointer transition-colors ${isCurrent
                          ? 'bg-[#FDF2F8]'
                          : isMissing
                            ? 'bg-[#FFFBEB] hover:bg-[#FEF3C7]'
                            : 'hover:bg-[#F4F4F6]'
                        }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <span
                          className={`font-mono-code text-xs font-bold w-6 text-right ${isCurrent ? 'text-[#BE185D]' : 'text-[#18181B]'
                            }`}
                        >
                          {String(idx + 1).padStart(2, '0')}.
                        </span>
                        {item.flagged && (
                          <Bookmark className="w-3.5 h-3.5 text-[#B91C1C] fill-[#B91C1C]" />
                        )}
                      </span>

                      {/* Render OMR Bubbles for MCQ / TF or Numeric Value Pill */}
                      {item.type === 'numerical' || item.type === 'parametric' ? (
                        <span
                          className={`font-mono-code text-xs px-2.5 py-0.5 border min-w-[72px] text-center font-bold ${hasAnswer
                            ? 'bg-[#BE185D] border-[#BE185D] text-white'
                            : 'bg-[#F4F4F6] border-[#D4D4D8] text-[#52525B]'
                            }`}
                        >
                          {hasAnswer ? String(item.userAnswer) : '—'}
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5">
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
                                className={`w-6 h-4 rounded-full border font-mono-code text-[11px] font-bold flex items-center justify-center ${filled
                                  ? 'bg-[#BE185D] border-[#BE185D] text-white'
                                  : 'bg-white border-[#3F3F46]/60 text-[#3F3F46]'
                                  }`}
                              >
                                {letter}
                              </span>
                            );
                          })}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </ScrollArea>
          </div>

          {/* Submit & Exit Controls */}
          <div className="p-4 space-y-2 bg-[#E4E4E7]">
            <button
              type="button"
              onClick={() => setShowSubmitConfirm(true)}
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-60 disabled:cursor-not-allowed text-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-bold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Send className="w-4 h-4" />
              Submit exam ({answeredCount}/{items.length})
            </button>
            <button
              type="button"
              onClick={() => setShowExitConfirm(true)}
              className="w-full py-2 px-4 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-xs font-semibold text-[#3F3F46] hover:text-[#18181B] cursor-pointer transition-colors"
            >
              Exit exam
            </button>
            {/* The exam shortcuts were real but undiscoverable — one quiet disclosure fixes it. */}
            <details className="pt-1">
              <summary className="font-mono-code text-xs font-semibold text-[#3F3F46] hover:text-[#18181B] cursor-pointer select-none">
                Keyboard shortcuts
              </summary>
              <ul className="mt-2 space-y-1 font-mono-code text-xs text-[#52525B]">
                <li><span className="font-bold text-[#18181B]">A–F / 1–6</span> — select answer</li>
                <li><span className="font-bold text-[#18181B]">N / →</span> — next question</li>
                <li><span className="font-bold text-[#18181B]">P / ←</span> — previous question</li>
                <li><span className="font-bold text-[#18181B]">F</span> — flag for review</li>
                <li><span className="font-bold text-[#18181B]">S</span> — open submit review</li>
                <li><span className="font-bold text-[#18181B]">Esc</span> — close any dialog</li>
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
            ? 'Some questions are still unanswered and will be marked wrong. Review them first, or submit anyway to see graded results and full derivations.'
            : 'Every question has an answer. Submitting will grade the paper and open the full step-by-step review.'
        }
        details={
          <div className="space-y-1">
            <div>
              Answered: <strong>{answeredCount}</strong> of <strong>{items.length}</strong>
            </div>
            {unansweredIdx.length > 0 && (
              <div className="text-[#B91C1C]">
                Unanswered: {unansweredIdx.length} (Q
                {unansweredIdx.slice(0, 8).map((i) => i + 1).join(', Q')}
                {unansweredIdx.length > 8 ? '…' : ''})
              </div>
            )}
            {flaggedIdx.length > 0 && (
              <div className="text-[#B45309]">
                Flagged for review: {flaggedIdx.length}
              </div>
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
        title="Mutate numbers on this question?"
        description="Re-rolling replaces this item with freshly generated variable values. Your current answer and any scratchpad notes for this question will be cleared — the rest of the paper is untouched."
        confirmLabel="Mutate anyway"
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
        title="Leave exam session?"
        description="Your answers are saved automatically and you can resume this paper from its question bank page. Timed papers keep counting while you are away — practice sessions pause until you return."
        details={`Progress: ${answeredCount} of ${items.length} questions answered
          `}
        confirmLabel="Leave Exam"
        cancelLabel="Continue Exam"
        variant="danger"
        onConfirm={() => {
          setShowExitConfirm(false);
          onExitSession();
        }}
        onCancel={() => setShowExitConfirm(false)}
      />
    </div>
  );
};
