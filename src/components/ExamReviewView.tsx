import React, { useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  RotateCcw,
  RefreshCw,
  Bookmark,
  ArrowLeft,
  Send,
  ExternalLink,
  Flag
} from 'lucide-react';
import { db, type ExamSessionRecord, type InstantiatedExamItem } from '../db/database';
import { instantiateQuestionItem, normalizeSolutionSteps } from '../lib/parametricEngine';
import {
  formatMarks,
  gradeItemWithMarks,
  itemMaxMarks,
  negativeContribution,
  sectionBreakdown,
  sessionScoreParts
} from '../lib/examScoring';
import { matchSemanticRubric } from '../lib/semanticRubric';
import { sanitizeFormula, sanitizeExplanation } from '../lib/mathSanitize';
import { useCountUp } from '../hooks/useCountUp';
import { MathText } from './MathText';
import { LangToggle } from './LangToggle';
import { availableTranslationLanguages, localizeItem, useDisplayLang } from '../lib/lang';
import { QuestionDiagram } from '../tools/diagramGenerator';
import { InteractivePlaygroundCanvas } from '../tools/interactivePlayground';
import { Eli5IntuitionCard } from '../tools/eli5Intuition';
import { MemoryAidCard, ExamStrategyCard } from '../tools/studyAids';
import { SocraticHintLadderCard } from '../tools/socraticHintLadder';
import { DistractorAnalysisCard } from '../tools/distractorAnalyzer';
import { CodeRunnerSandboxCard } from '../tools/codeRunnerSandbox';
import { UnitDimensionCard } from '../tools/unitDimensionChecker';
import { ScrollArea } from '@/components/ui/scroll-area';
import { enumLabel } from '../lib/labels';
import { averageDwellSec, paceTargetSecPerItem, topSlowItems } from '../lib/examPace';
import { formatClock } from '../lib/examClock';

interface ExamReviewViewProps {
  session: ExamSessionRecord;
  /** May return a promise; the retake buttons stay disabled until it settles. */
  onRetakeRandomized: (strategy: 'random' | 'unseen_wrong' | 'weak_topics') => void | Promise<void>;
  /** Practice paper of exactly the questions missed on this paper (fresh numbers). */
  onRetryMissed?: () => void | Promise<void>;
  onBackToDashboard: () => void;
}

export const ExamReviewView: React.FC<ExamReviewViewProps> = ({
  session,
  onRetakeRandomized,
  onRetryMissed,
  onBackToDashboard
}) => {
  const displayLang = useDisplayLang();
  const translationLangs = availableTranslationLanguages(session.items);
  const activeLang = displayLang;
  const [filter, setFilter] = useState<'all' | 'wrong' | 'correct' | 'flagged'>('all');
  /**
   * A 100-question bank renders 100 full KaTeX derivations at once, which stalls phones.
   * Show a page of results and let the student pull in more.
   */
  const [visibleCount, setVisibleCount] = useState(20);
  const [sandboxItemMap, setSandboxItemMap] = useState<Record<string, InstantiatedExamItem>>({});
  const [reportedIds, setReportedIds] = useState<Set<string>>(new Set());
  // One retake at a time: a double-click used to write two new papers (one became an orphan
  // "Paper in progress" card).
  const [retaking, setRetaking] = useState(false);
  const [retakeError, setRetakeError] = useState<string | null>(null);
  const filterBarRef = React.useRef<HTMLDivElement>(null);
  const runRetake = async (strategy: 'random' | 'unseen_wrong' | 'weak_topics' | 'missed') => {
    if (retaking) return;
    setRetaking(true);
    setRetakeError(null);
    try {
      if (strategy === 'missed') await onRetryMissed?.();
      else await onRetakeRandomized(strategy);
    } catch (err) {
      setRetakeError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not build a new paper. Try again from the bank page.'
      );
      setRetaking(false);
    }
  };

  React.useEffect(() => {
    (async () => {
      const qIds = session.items.map((it) => it.questionId);
      const questions = await db.questions.where('id').anyOf(qIds).toArray();
      const reported = new Set<string>();
      for (const q of questions) {
        if (q.reported) reported.add(q.id);
      }
      setReportedIds(reported);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per session; session.items is a fresh array from the parent on every render, so keying on session.id is deliberate
  }, [session.id]);

  const handleToggleReport = async (questionId: string) => {
    const q = await db.questions.get(questionId);
    if (!q) return;
    const nextReported = !q.reported;
    await db.questions.update(questionId, { reported: nextReported });
    setReportedIds((prev) => {
      const next = new Set(prev);
      if (nextReported) next.add(questionId);
      else next.delete(questionId);
      return next;
    });
  };

  const scoreParts = sessionScoreParts(session);
  const percentage = Math.round(scoreParts.pct * 100);
  // animate-text: one-shot count-up (honors prefers-reduced-motion — stamps instantly)
  const countedScore = useCountUp(scoreParts.earned, 900);
  const correctCount = session.items.filter((it) => it.isCorrect).length;
  const missedCount = session.items.length - correctCount;
  const negMarks = negativeContribution(session.items);
  const sections = sectionBreakdown(session);

  // Topic breakdown — a 10-mark miss weighs 10 times a 1-mark miss.
  const topicSummary: Record<string, { total: number; correct: number }> = {};
  for (const it of session.items) {
    if (!topicSummary[it.topic]) {
      topicSummary[it.topic] = { total: 0, correct: 0 };
    }
    const max = itemMaxMarks(it);
    const earned = Math.max(
      0,
      typeof it.earnedMarks === 'number' ? it.earnedMarks : it.isCorrect ? max : 0
    );
    topicSummary[it.topic].total += max;
    topicSummary[it.topic].correct += earned;
  }

  // Weakest topics first, so the "what to revise next" panel names real gaps rather than
  // whatever order the items happened to be graded in.
  const weakestTopics = Object.entries(topicSummary)
    .map(([topic, stat]) => ({ topic, ...stat }))
    .filter((t) => t.correct < t.total)
    .sort((a, b) => a.correct / a.total - b.correct / b.total)
    .slice(0, 5);

  // Time analytics — present only when the paper captured per-item dwell (legacy rows hide
  // the panel rather than fake numbers).
  const dwellAvg = averageDwellSec(session.itemDwellSec);
  const slowestItems = topSlowItems(session.itemDwellSec, session.items, 3);
  const paceTarget = paceTargetSecPerItem(session.timeLimitSec, session.items.length);

  const filteredItems = session.items.filter((it) => {
    if (filter === 'wrong') return !it.isCorrect;
    if (filter === 'correct') return Boolean(it.isCorrect);
    if (filter === 'flagged') return it.flagged;
    return true;
  });
  // Item numbers always mean the position on the paper, so "ITEM 7" under the Incorrect
  // filter matches the SLOWEST ITEMS panel and the student's memory of the paper.
  const paperPosition = new Map(session.items.map((it, i) => [it, i + 1]));

  const handleSpawnLiveSandbox = async (questionId: string) => {
    const qRecord = await db.questions.get(questionId);
    if (!qRecord) return;
    const mutated = instantiateQuestionItem(qRecord);
    setSandboxItemMap((prev) => ({
      ...prev,
      [questionId]: mutated
    }));
  };

  const handleGradeSandbox = (questionId: string) => {
    setSandboxItemMap((prev) => {
      const current = prev[questionId];
      if (!current) return prev;
      const result = gradeItemWithMarks(current);
      return {
        ...prev,
        [questionId]: {
          ...current,
          isCorrect: result.correct,
          earnedMarks: result.earned,
          checkedInPractice: true
        }
      };
    });
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Top Official Grading Ledger Banner */}
      <div className="border-2 border-ink shadow-lift bg-white">
        <div className="bg-ink text-booklet">
          <div className="px-5 py-3.5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="px-3 py-1.5 bg-pencil hover:bg-muted border border-muted shadow-tack text-white font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-[background-color,transform] motion-reduce:transition-none active:translate-x-[1px] active:translate-y-[1px] shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to bank
            </button>
            <span
              className="w-6 h-6 bg-magenta text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
            </span>
            <h2 className="min-w-0 flex-1 basis-56 font-serif-exam text-base sm:text-xl font-bold break-words leading-snug">
              Exam Results — {session.bankTitle}
            </h2>
          </div>

          <div className="px-4 sm:px-6 py-3 bg-ink-raised border-t border-pencil flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
            <LangToggle languages={translationLangs} />
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              {/* The most useful next step for a student, so it leads: exactly the questions
                  missed here, untimed, with new numbers. */}
              {onRetryMissed && missedCount > 0 && (
                <button
                  type="button"
                  onClick={() => void runRetake('missed')}
                  disabled={retaking}
                  className="px-3.5 py-2 bg-magenta hover:bg-magenta-deep border border-muted shadow-tack press-tack text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden />
                  Retry the {missedCount} I missed
                </button>
              )}
              {/* Label matches the strategy: questions you have not seen yet come first, then
                  the ones you missed ("Retry missed" promised a paper it did not build). */}
              <button
                type="button"
                onClick={() => void runRetake('unseen_wrong')}
                disabled={retaking}
                title="A fresh paper that puts unseen questions first, then the ones you missed"
                className={`px-3.5 py-2 border shadow-tack press-tack font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  onRetryMissed && missedCount > 0
                    ? 'bg-white hover:bg-booklet border-ink text-ink'
                    : 'bg-magenta hover:bg-magenta-deep border-muted text-white'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden />
                New + missed first
              </button>
              <button
                type="button"
                onClick={() => void runRetake('random')}
                disabled={retaking}
                title="A fresh randomized paper from the whole bank"
                className="px-3.5 py-2 bg-white hover:bg-booklet border border-ink shadow-tack press-tack text-ink font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden />
                New exam
              </button>
            </div>
          </div>
          {retakeError && (
            <p
              role="alert"
              className="px-4 sm:px-6 py-2.5 bg-crimson-tint border-t border-crimson text-crimson-deep text-xs font-bold"
            >
              {retakeError}
            </p>
          )}
        </div>

        {/* Score & Topic Mastery Table */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-ink">
          <div className="lg:col-span-4 p-4 sm:p-6 bg-booklet flex flex-col gap-4">
            <div>
              <span className="font-mono-code text-xs font-bold text-pencil">SCORE</span>
              <div className="mt-2 flex items-baseline gap-3">
                {/* animate-text: one-shot count-up — the "Final verified score" stamp moment */}
                <span className="fade-up font-mono-code text-3xl sm:text-4xl font-bold text-ink tabular-nums">
                  {formatMarks(countedScore)} / {formatMarks(scoreParts.max)}
                </span>
                <span
                  className={`fade-up font-mono-code text-base sm:text-lg font-bold px-2.5 py-0.5 border ${
                    percentage >= 75
                      ? 'bg-emerald-tint border-emerald text-emerald'
                      : percentage >= 50
                        ? 'bg-amber-tint border-amber text-amber'
                        : 'bg-crimson-tint border-crimson text-crimson'
                  }`}
                >
                  {percentage}%
                </span>
              </div>
            </div>

            <div
              className="h-2.5 bg-white border border-ink overflow-hidden"
              role="progressbar"
              aria-valuenow={percentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Final score"
            >
              <div
                className={`h-full ${percentage >= 75 ? 'bg-emerald' : percentage >= 50 ? 'bg-amber' : 'bg-crimson'}`}
                style={{ width: `${percentage}%` }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 font-mono-code text-center">
              <div
                className="fade-up p-2 bg-emerald-tint border border-emerald"
                style={{ animationDelay: '120ms' }}
              >
                <div className="text-lg font-bold text-emerald tabular-nums">{correctCount}</div>
                <div className="text-caption font-bold text-emerald">CORRECT</div>
              </div>
              <div
                className="fade-up p-2 bg-crimson-tint border border-crimson"
                style={{ animationDelay: '200ms' }}
              >
                <div className="text-lg font-bold text-crimson tabular-nums">{missedCount}</div>
                <div className="text-caption font-bold text-crimson">MISSED</div>
              </div>
              <div
                className="fade-up p-2 bg-white border border-ink"
                style={{ animationDelay: '280ms' }}
              >
                <div className="text-lg font-bold text-ink tabular-nums">
                  {session.items.filter((i) => i.flagged).length}
                </div>
                <div className="text-caption font-bold text-muted">FLAGGED</div>
              </div>
            </div>

            <div className="mt-auto pt-4 border-t border-hairline grid grid-cols-2 gap-4 font-mono-code text-xs">
              <div>
                <span className="text-muted block">TIME</span>
                <span className="font-bold text-ink">
                  {Math.floor(session.elapsedSec / 60)}m {session.elapsedSec % 60}s
                </span>
              </div>
              <div>
                <span className="text-muted block">SELECTION</span>
                <span className="font-bold text-ink uppercase">
                  {enumLabel(session.selectionStrategy)}
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-8 p-4 sm:p-6 bg-white">
            <span className="font-mono-code text-xs font-bold text-pencil block mb-3">TOPICS</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.entries(topicSummary).map(([topic, stat]) => {
                const pct = Math.round((stat.correct / stat.total) * 100);
                return (
                  <div
                    key={topic}
                    className="p-3 bg-booklet border border-ink shadow-tack flex items-center justify-between"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-bold text-xs text-ink truncate">{topic}</div>
                      <div className="font-mono-code text-xs text-muted">
                        {formatMarks(stat.correct)} of {formatMarks(stat.total)} marks
                      </div>
                    </div>
                    <span
                      className={`font-mono-code text-xs font-bold px-2 py-0.5 border shrink-0 ${
                        pct >= 75
                          ? 'bg-emerald-tint border-emerald text-emerald'
                          : 'bg-crimson-tint border-crimson text-crimson'
                      }`}
                    >
                      {pct}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {(sections.length > 0 || negMarks < 0) && (
          <div className="px-4 sm:px-6 py-3 border-t border-ink bg-panel flex flex-wrap gap-2">
            {sections.map((row) => (
              <span
                key={row.id}
                className="font-mono-code text-xs font-bold px-2 py-1 bg-white border border-ink"
              >
                {row.label}: {formatMarks(row.earned)}/{formatMarks(row.max)}
              </span>
            ))}
            {negMarks < 0 && (
              <span className="font-mono-code text-xs font-bold px-2 py-1 bg-crimson-tint border border-crimson text-crimson">
                Penalty {formatMarks(negMarks)}
              </span>
            )}
          </div>
        )}

        {/* Time analytics: where the minutes actually went. Hidden for legacy sessions that
            never captured per-item dwell — the panel never shows reconstructed guesses. */}
        {slowestItems.length > 0 && (
          <div className="px-4 sm:px-6 py-4 border-t border-ink bg-booklet grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
            <div>
              <span className="font-mono-code text-xs font-bold text-pencil block mb-2">
                TIME SPENT
              </span>
              <p className="font-mono-code text-xs text-ink leading-relaxed">
                Averaged {formatClock(dwellAvg ?? 0)} per item
                {session.mode === 'timed' && paceTarget
                  ? ` against a ${formatClock(paceTarget)} target`
                  : ''}
                .
              </p>
              <p className="font-mono-code text-caption text-muted mt-1.5">
                Total {formatClock(session.elapsedSec)} on the clock.
              </p>
            </div>
            <div className="space-y-1.5">
              <span className="font-mono-code text-caption font-bold text-muted block">
                SLOWEST ITEMS
              </span>
              {slowestItems.map((row) => (
                <div
                  key={row.questionId}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 bg-white border border-hairline px-2.5 py-1.5 font-mono-code text-xs"
                >
                  <span className="text-muted min-w-0 truncate">
                    ITEM {row.index} · {row.topic}
                  </span>
                  <span className="font-bold text-ink tabular-nums shrink-0">
                    {formatClock(row.dwellSec)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* What to do next — a raw score alone does not tell a student what to revise. */}
        {weakestTopics.length > 0 && (
          <div className="p-4 sm:p-5 bg-amber-tint border-t-2 border-ink space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono-code text-xs font-bold text-amber">
                WHAT TO REVISE NEXT
              </span>
            </div>
            <p className="text-sm text-ink leading-relaxed">
              You lost the most marks on{' '}
              {weakestTopics.slice(0, 3).map((t, i) => (
                <span key={t.topic}>
                  {i > 0 ? (i === weakestTopics.length - 1 ? ' and ' : ', ') : ''}
                  <strong>{t.topic}</strong>
                  {t.total > 0 ? ` (${Math.round((t.correct / t.total) * 100)}%)` : ''}
                </span>
              ))}
              .
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void runRetake('weak_topics')}
                disabled={retaking}
                className="px-3 py-2 bg-amber hover:bg-amber-deep border border-ink shadow-tack text-white font-mono-code text-xs font-bold cursor-pointer transition-[background-color,transform] motion-reduce:transition-none active:translate-x-[1px] active:translate-y-[1px] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Drill these weak topics
              </button>
              <button
                type="button"
                onClick={() => {
                  setFilter('wrong');
                  setVisibleCount(20);
                  // The app shell scrolls inside its own viewport, never the window, so
                  // window.scrollTo was a no-op. Bring the filtered list into view instead.
                  const reduce =
                    typeof window !== 'undefined' &&
                    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                  filterBarRef.current?.scrollIntoView({
                    behavior: reduce ? 'auto' : 'smooth',
                    block: 'start'
                  });
                }}
                className="px-3 py-2 bg-white border border-ink shadow-tack hover:bg-booklet font-mono-code text-xs font-bold text-ink cursor-pointer transition-colors"
              >
                Read only the {session.items.filter((i) => !i.isCorrect).length} missed answers
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Filter Bar */}
      <div
        ref={filterBarRef}
        className="scroll-mt-4 px-4 sm:px-5 py-3 bg-panel border-2 border-ink shadow-lift flex flex-wrap items-center justify-end gap-3"
      >
        <div className="flex flex-wrap items-center gap-2 font-mono-code text-xs w-full sm:w-auto">
          {(
            [
              { id: 'all', label: `All (${session.items.length})` },
              {
                id: 'wrong',
                label: `Incorrect (${session.items.filter((i) => !i.isCorrect).length})`
              },
              {
                id: 'correct',
                label: `Correct (${session.items.filter((i) => i.isCorrect).length})`
              },
              {
                id: 'flagged',
                label: `Flagged (${session.items.filter((i) => i.flagged).length})`
              }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={filter === tab.id}
              onClick={() => {
                setFilter(tab.id);
                setVisibleCount(20);
              }}
              className={`px-3 py-1.5 border shadow-tack font-bold cursor-pointer transition-colors ${
                filter === tab.id
                  ? 'bg-ink border-ink text-white'
                  : 'bg-white border-ink text-pencil hover:bg-magenta-tint'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Detailed Question & Step-by-Step Solution Sheets */}
      <div className="space-y-5">
        {filteredItems.slice(0, visibleCount).map((rawItem, idx) => {
          const item = localizeItem(rawItem, activeLang);
          const sandboxRaw = sandboxItemMap[item.questionId];
          const sandbox = sandboxRaw ? localizeItem(sandboxRaw, activeLang) : undefined;
          return (
            <div
              key={item.questionId + '-' + idx}
              className="border-2 border-ink shadow-lift bg-white"
            >
              {/* Item Status Header */}
              <div
                className={`px-4 sm:px-6 py-3 border-b border-ink flex flex-wrap items-center justify-between gap-2 ${
                  item.isCorrect ? 'bg-emerald-tint' : 'bg-crimson-tint'
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="h-6 inline-flex items-center font-mono-code text-xs font-bold px-2 bg-ink text-booklet tabular-nums shrink-0">
                    ITEM {paperPosition.get(rawItem) ?? idx + 1}
                  </span>
                  {item.isCorrect ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald shrink-0" />
                  ) : (
                    <XCircle className="w-5 h-5 text-crimson shrink-0" />
                  )}
                  <span className="font-mono-code text-xs font-bold text-ink">
                    [{item.serialCode}] • {item.topic}
                  </span>
                  <span
                    className={`font-mono-code text-xs font-bold px-2 py-0.5 border border-ink ${
                      item.isCorrect ? 'bg-emerald text-white' : 'bg-crimson text-white'
                    }`}
                  >
                    {item.isCorrect
                      ? 'CORRECT'
                      : item.earnedMarks && item.earnedMarks > 0
                        ? 'PARTIAL'
                        : 'INCORRECT'}
                  </span>
                  <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-white border border-ink text-ink">
                    {formatMarks(
                      typeof item.earnedMarks === 'number'
                        ? item.earnedMarks
                        : item.isCorrect
                          ? itemMaxMarks(item)
                          : 0
                    )}
                    /{formatMarks(itemMaxMarks(item))}
                  </span>
                  {item.flagged && (
                    <span className="font-mono-code text-xs px-2 py-0.5 bg-white border border-crimson text-crimson flex items-center gap-1">
                      <Bookmark className="w-3 h-3 fill-crimson" />
                      FLAGGED
                    </span>
                  )}
                  {item.sourceReference?.url && (
                    <a
                      href={item.sourceReference.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-6 font-mono-code text-caption font-bold px-2 py-0.5 bg-white border border-hairline text-ink hover:border-magenta inline-flex items-center gap-1"
                      title={item.sourceReference.title}
                    >
                      Web Ref <ExternalLink className="w-2.5 h-2.5 text-magenta" />
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  {item.type === 'parametric' && (
                    <button
                      type="button"
                      onClick={() => handleSpawnLiveSandbox(item.questionId)}
                      aria-label="Practice this question with fresh numbers"
                      className="flex-1 sm:flex-none px-3 py-1.5 sm:py-1 bg-ink hover:bg-magenta border border-ink shadow-tack text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Practice Fresh Numbers</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleToggleReport(item.questionId)}
                    title={
                      reportedIds.has(item.questionId)
                        ? 'Question reported as incorrect (excluded from future exams)'
                        : 'Report wrong answer or mistake in this question'
                    }
                    aria-label={
                      reportedIds.has(item.questionId)
                        ? 'Reported as defective'
                        : 'Report wrong answer or mistake in this question'
                    }
                    className={`flex-1 sm:flex-none px-3 py-1.5 sm:py-1 font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer border shadow-tack transition-colors ${
                      reportedIds.has(item.questionId)
                        ? 'bg-crimson-tint border-crimson text-crimson'
                        : 'bg-white border-ink text-muted hover:border-crimson hover:text-crimson'
                    }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      {reportedIds.has(item.questionId) ? 'Reported' : 'Report'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Prompt & Answer Comparison */}
              <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
                <div className="font-serif-exam text-base sm:text-lg text-ink leading-relaxed whitespace-pre-line">
                  <MathText
                    text={item.renderedQuestionText.replace(/Question prompt missing\s*/gi, '')}
                  />
                </div>

                {item.diagramSpec && (
                  <QuestionDiagram
                    spec={item.diagramSpec}
                    variables={item.mutatedVariables}
                    resolvedAnswer={item.resolvedCorrectAnswer}
                  />
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  <div
                    className={`p-3.5 border-2 ${
                      item.isCorrect
                        ? 'bg-emerald-tint border-emerald shadow-tack-3-emerald'
                        : 'bg-crimson-tint border-crimson shadow-tack-3-crimson'
                    }`}
                  >
                    <span className="font-mono-code text-xs font-bold text-pencil block">
                      YOUR ANSWER
                    </span>
                    <div className="font-mono-code text-sm font-bold text-ink mt-1 break-words">
                      {item.userAnswer === undefined ||
                      item.userAnswer === '' ||
                      (Array.isArray(item.userAnswer) && item.userAnswer.length === 0) ? (
                        <span className="text-crimson">[No Answer Submitted]</span>
                      ) : Array.isArray(item.userAnswer) ? (
                        <div className="space-y-1">
                          {item.userAnswer.map((ans, aIdx) => (
                            <div key={aIdx}>
                              • <MathText text={item.optionLabels?.[ans] ?? ans} />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <MathText
                          text={`${item.optionLabels?.[String(item.userAnswer)] ?? item.userAnswer}${
                            item.unit ? ` ${item.unit}` : ''
                          }`}
                        />
                      )}
                    </div>
                  </div>

                  <div className="p-3.5 bg-emerald-tint border-2 border-emerald shadow-tack-3-emerald">
                    <span className="font-mono-code text-xs font-bold text-emerald block">
                      CORRECT ANSWER
                    </span>
                    <div className="font-mono-code text-sm font-bold text-ink mt-1 break-words">
                      {item.type === 'matching' && item.pairs ? (
                        <div className="space-y-1">
                          {item.pairs.map((pair, pIdx) => (
                            <div key={pIdx}>
                              {pair.left} → {pair.right}
                            </div>
                          ))}
                        </div>
                      ) : Array.isArray(item.resolvedCorrectAnswer) ? (
                        <div className="space-y-1">
                          {item.resolvedCorrectAnswer.map((ans, aIdx) => (
                            <div key={aIdx}>
                              • <MathText text={item.optionLabels?.[ans] ?? ans} />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <MathText
                          text={`${item.optionLabels?.[String(item.resolvedCorrectAnswer)] ?? item.resolvedCorrectAnswer}${
                            item.unit ? ` ${item.unit}` : ''
                          }`}
                        />
                      )}
                    </div>
                  </div>
                </div>

                {item.type === 'short_answer' && item.rubric && item.rubric.length > 0 && (
                  <div className="p-3.5 bg-booklet border border-ink space-y-1.5">
                    <span className="font-mono-code text-xs font-bold text-ink">RUBRIC</span>
                    {matchSemanticRubric(item.userAnswer, item.rubric).map((row) => (
                      <div
                        key={row.keyword}
                        className={`font-mono-code text-xs font-bold ${
                          row.matched ? 'text-emerald' : 'text-crimson'
                        }`}
                      >
                        {row.matched ? '✓' : '×'} {row.keyword}
                        {row.matchedVia && row.matchedVia !== row.keyword
                          ? ` (via ${row.matchedVia})`
                          : ''}
                      </div>
                    ))}
                  </div>
                )}

                {/* Step-by-Step Solution Ledger — expanded for missed items, collapsed for correct
                    ones so a 100-item review is not a wall of KaTeX. Every derivation stays one
                    click away, so "show the work, always" still holds. */}
                <details
                  open={!item.isCorrect}
                  className="group border-2 border-ink shadow-tack-3 formula-grid-surface"
                >
                  <summary className="px-4 sm:px-5 py-3 bg-panel hover:bg-magenta-tint transition-colors cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 border-b border-ink list-none [&::-webkit-details-marker]:hidden">
                    <span className="font-mono-code text-xs font-bold text-ink">
                      WORKED SOLUTION
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      {item.mutatedVariables && (
                        <span className="font-mono-code text-xs text-amber font-semibold">
                          Computed for:{' '}
                          {Object.entries(item.mutatedVariables)
                            .map(([k, v]) => `${k}=${v}`)
                            .join(', ')}
                        </span>
                      )}
                      {/* Tracks the real open state (it used to be fixed at render time). */}
                      <span
                        aria-hidden
                        className="font-mono-code text-caption font-bold px-2 py-0.5 bg-white border border-ink text-ink"
                      >
                        <span className="group-open:hidden">SHOW</span>
                        <span className="hidden group-open:inline">HIDE</span>
                      </span>
                    </span>
                  </summary>

                  <div className="p-4 sm:p-5 space-y-3">
                    <div className="space-y-3">
                      {normalizeSolutionSteps(item.renderedSteps).map((step, sIdx) => {
                        const stepTitle = step.title?.trim() || `Step ${sIdx + 1}`;
                        const stepExpl = step.explanation?.trim();
                        const stepFormula = step.formula?.trim();
                        return (
                          <div
                            key={sIdx}
                            className="p-3.5 bg-white border border-ink shadow-tack space-y-1.5"
                          >
                            <div className="font-mono-code text-xs font-bold text-magenta">
                              {stepTitle}
                            </div>
                            {stepFormula && (
                              <ScrollArea className="px-3 py-1.5 bg-booklet border border-hairline text-sm">
                                <MathText text={`$${sanitizeFormula(stepFormula)}$`} />
                              </ScrollArea>
                            )}
                            {stepExpl && (
                              <p className="text-sm text-ink leading-relaxed break-words max-w-[56ch] whitespace-pre-line">
                                <MathText text={sanitizeExplanation(stepExpl)} />
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Up to six auxiliary tool cards — one disclosure instead of a second wall. */}
                    {Boolean(
                      item.socraticHints ||
                      (item.distractorAnalysis && item.distractorAnalysis.length > 0) ||
                      item.codeRunnerSpec ||
                      item.unitAnalysis ||
                      item.eli5Spec ||
                      item.memoryAid ||
                      item.examStrategy ||
                      item.playgroundSpec
                    ) && (
                      <details className="border border-ink shadow-tack bg-white">
                        <summary className="px-3 py-2 bg-booklet hover:bg-magenta-tint transition-colors font-mono-code text-xs font-bold text-ink cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
                          EXTRA HELP
                        </summary>
                        <div className="px-3 pb-3 space-y-3">
                          {item.socraticHints && (
                            <SocraticHintLadderCard
                              key={`hints-${item.questionId}`}
                              hints={item.socraticHints}
                            />
                          )}

                          {item.distractorAnalysis && item.distractorAnalysis.length > 0 && (
                            <DistractorAnalysisCard
                              items={item.distractorAnalysis}
                              correctAnswer={item.resolvedCorrectAnswer}
                            />
                          )}

                          {item.codeRunnerSpec && (
                            <CodeRunnerSandboxCard spec={item.codeRunnerSpec} />
                          )}

                          {item.unitAnalysis && <UnitDimensionCard spec={item.unitAnalysis} />}

                          {item.eli5Spec && <Eli5IntuitionCard spec={item.eli5Spec} />}

                          {item.memoryAid && <MemoryAidCard spec={item.memoryAid} />}

                          {item.examStrategy && <ExamStrategyCard spec={item.examStrategy} />}

                          {item.playgroundSpec && (
                            <InteractivePlaygroundCanvas
                              spec={item.playgroundSpec}
                              initialVariables={item.mutatedVariables}
                            />
                          )}
                        </div>
                      </details>
                    )}
                  </div>
                </details>

                {/* Interactive Parametric Retry Sandbox (if user clicked "Practice Fresh Numbers") */}
                {sandbox && (
                  <div className="p-4 sm:p-5 bg-amber-tint border-2 border-ink shadow-tack-3-amber space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono-code text-xs font-bold text-amber">
                        NEW NUMBERS
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSpawnLiveSandbox(item.questionId)}
                        className="px-2.5 py-1 bg-white border border-ink shadow-tack press-tack font-mono-code text-xs font-bold text-amber flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Roll again
                      </button>
                    </div>

                    <div className="font-serif-exam text-base text-ink bg-white p-4 border border-ink shadow-tack">
                      <MathText text={sandbox.renderedQuestionText} />
                    </div>

                    {sandbox.diagramSpec && (
                      <QuestionDiagram
                        spec={sandbox.diagramSpec}
                        variables={sandbox.mutatedVariables}
                        resolvedAnswer={sandbox.resolvedCorrectAnswer}
                      />
                    )}

                    <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3">
                      <input
                        type="text"
                        aria-label="Enter a new answer to re-check"
                        inputMode="decimal"
                        value={String(sandbox.userAnswer ?? '')}
                        onChange={(e) =>
                          setSandboxItemMap((prev) => ({
                            ...prev,
                            [item.questionId]: {
                              ...sandbox,
                              userAnswer: e.target.value,
                              checkedInPractice: false
                            }
                          }))
                        }
                        placeholder={`Enter new answer (${sandbox.unit || 'units'})`}
                        className="w-full sm:w-auto px-3.5 py-2 bg-white border border-ink font-mono-code text-sm font-bold text-ink"
                      />
                      <button
                        type="button"
                        onClick={() => handleGradeSandbox(item.questionId)}
                        className="w-full sm:w-auto px-4 py-2 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack press-tack text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Check Answer
                      </button>
                    </div>

                    {sandbox.checkedInPractice && (
                      <div className="p-4 bg-white border border-ink shadow-tack space-y-2">
                        <div
                          className={`font-mono-code text-xs font-bold ${
                            sandbox.isCorrect ? 'text-emerald' : 'text-crimson'
                          }`}
                        >
                          {sandbox.isCorrect
                            ? `✓ Correct — ${sandbox.resolvedCorrectAnswer} ${sandbox.unit || ''}`
                            : `✗ Not quite — ${sandbox.resolvedCorrectAnswer} ${
                                sandbox.unit || ''
                              }`}
                        </div>
                        <div className="space-y-2 pt-2 border-t border-hairline">
                          {sandbox.renderedSteps.map((st, i) => (
                            <div key={i} className="text-xs text-pencil">
                              <strong className="text-ink">{st.title}:</strong>{' '}
                              {st.formula && (
                                <MathText text={`$${sanitizeFormula(st.formula)}$ — `} />
                              )}
                              <MathText text={st.explanation} />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}

        {filteredItems.length > visibleCount && (
          <button
            type="button"
            onClick={() => setVisibleCount((n) => n + 20)}
            className="w-full py-3 bg-white border-2 border-ink shadow-lift hover:bg-booklet font-mono-code text-xs font-bold text-ink cursor-pointer transition-colors"
          >
            Show next {Math.min(20, filteredItems.length - visibleCount)} of{' '}
            {filteredItems.length - visibleCount} remaining
          </button>
        )}
      </div>
    </div>
  );
};
