import React, { useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  RotateCcw,
  RefreshCw,
  Bookmark,
  ArrowLeft,
  SlidersHorizontal,
  Send,
  ExternalLink,
  Flag
} from 'lucide-react';
import {
  db,
  type ExamSessionRecord,
  type InstantiatedExamItem
} from '../db/database';
import {
  gradeExamItem,
  instantiateQuestionItem,
  normalizeSolutionSteps
} from '../lib/parametricEngine';
import { sanitizeFormula, sanitizeExplanation } from '../lib/mathSanitize';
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

interface ExamReviewViewProps {
  session: ExamSessionRecord;
  onRetakeRandomized: (strategy: 'random' | 'unseen_wrong' | 'weak_topics') => void;
  onBackToDashboard: () => void;
}

export const ExamReviewView: React.FC<ExamReviewViewProps> = ({
  session,
  onRetakeRandomized,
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
  const [sandboxItemMap, setSandboxItemMap] = useState<
    Record<string, InstantiatedExamItem>
  >({});
  const [reportedIds, setReportedIds] = useState<Set<string>>(new Set());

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

  const percentage =
    session.totalQuestions > 0
      ? Math.round((session.score / session.totalQuestions) * 100)
      : 0;

  // Topic breakdown
  const topicSummary: Record<string, { total: number; correct: number }> = {};
  for (const it of session.items) {
    if (!topicSummary[it.topic]) {
      topicSummary[it.topic] = { total: 0, correct: 0 };
    }
    topicSummary[it.topic].total += 1;
    if (it.isCorrect) topicSummary[it.topic].correct += 1;
  }

  // Weakest topics first, so the "what to revise next" panel names real gaps rather than
  // whatever order the items happened to be graded in.
  const weakestTopics = Object.entries(topicSummary)
    .map(([topic, stat]) => ({ topic, ...stat }))
    .filter((t) => t.correct < t.total)
    .sort((a, b) => a.correct / a.total - b.correct / b.total)
    .slice(0, 5);

  const filteredItems = session.items.filter((it) => {
    if (filter === 'wrong') return !it.isCorrect;
    if (filter === 'correct') return Boolean(it.isCorrect);
    if (filter === 'flagged') return it.flagged;
    return true;
  });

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
      const correct = gradeExamItem(current);
      return {
        ...prev,
        [questionId]: {
          ...current,
          isCorrect: correct,
          checkedInPractice: true
        }
      };
    });
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Top Official Grading Ledger Banner */}
      <div className="border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white">
        <div className="bg-[#18181B] text-[#F4F4F6]">
          <div className="px-4 sm:px-6 py-3.5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="button"
              onClick={onBackToDashboard}
              className="px-3 py-1.5 bg-[#3F3F46] hover:bg-[#52525B] border border-white/25 shadow-[2px_2px_0px_#000000] text-white font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all active:translate-x-[1px] active:translate-y-[1px] shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              All Banks
            </button>
            <span
              className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
            </span>
            <h2 className="min-w-0 flex-1 basis-56 font-serif-exam text-base sm:text-xl font-bold break-words leading-snug">
              Exam Results — {session.bankTitle}
            </h2>
          </div>

          <div className="px-4 sm:px-6 py-3 bg-[#27272A] border-t border-[#3F3F46] flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
            <LangToggle languages={translationLangs} />
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <button
                type="button"
                onClick={() => onRetakeRandomized('unseen_wrong')}
                aria-label="Retry unseen and missed questions"
                className="px-3.5 py-2 bg-[#BE185D] hover:bg-[#9D174D] border border-white/25 shadow-[2px_2px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#000000] text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retry Unseen &amp; Missed
              </button>
              <button
                type="button"
                onClick={() => onRetakeRandomized('random')}
                aria-label="Start a new randomized exam"
                className="px-3.5 py-2 bg-white hover:bg-[#F4F4F6] border border-[#18181B] shadow-[2px_2px_0px_#000000] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#000000] text-[#18181B] font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                New Randomized Exam
              </button>
            </div>
          </div>
        </div>

        {/* Score & Topic Mastery Table */}
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[#18181B]">
          <div className="lg:col-span-4 p-4 sm:p-6 bg-[#F4F4F6] flex flex-col gap-4">
            <div>
              <span className="font-mono-code text-xs font-bold text-[#3F3F46]">
                FINAL VERIFIED SCORE
              </span>
              <div className="mt-2 flex items-baseline gap-3">
                <span className="font-mono-code text-3xl sm:text-4xl font-bold text-[#18181B] tabular-nums">
                  {session.score} / {session.totalQuestions}
                </span>
                <span
                  className={`font-mono-code text-base sm:text-lg font-bold px-2.5 py-0.5 border ${percentage >= 75
                    ? 'bg-[#F0FDF4] border-[#15803D] text-[#15803D]'
                    : percentage >= 50
                      ? 'bg-[#FFFBEB] border-[#B45309] text-[#B45309]'
                      : 'bg-[#FEF2F2] border-[#B91C1C] text-[#B91C1C]'
                    }`}
                >
                  {percentage}%
                </span>
              </div>
            </div>

            <div
              className="h-2.5 bg-white border border-[#18181B] overflow-hidden"
              role="progressbar"
              aria-valuenow={percentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Final score"
            >
              <div
                className={`h-full ${percentage >= 75 ? 'bg-[#15803D]' : percentage >= 50 ? 'bg-[#B45309]' : 'bg-[#B91C1C]'}`}
                style={{ width: `${percentage}%` }}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 font-mono-code text-center">
              <div className="p-2 bg-[#F0FDF4] border border-[#15803D]">
                <div className="text-lg font-bold text-[#15803D] tabular-nums">{session.score}</div>
                <div className="text-[10px] font-bold text-[#15803D]">CORRECT</div>
              </div>
              <div className="p-2 bg-[#FEF2F2] border border-[#B91C1C]">
                <div className="text-lg font-bold text-[#B91C1C] tabular-nums">
                  {session.totalQuestions - session.score}
                </div>
                <div className="text-[10px] font-bold text-[#B91C1C]">MISSED</div>
              </div>
              <div className="p-2 bg-white border border-[#18181B]">
                <div className="text-lg font-bold text-[#18181B] tabular-nums">
                  {session.items.filter((i) => i.flagged).length}
                </div>
                <div className="text-[10px] font-bold text-[#52525B]">FLAGGED</div>
              </div>
            </div>

            <div className="mt-auto pt-4 border-t border-[#D4D4D8] grid grid-cols-2 gap-4 font-mono-code text-xs">
              <div>
                <span className="text-[#52525B] block">TIME ELAPSED</span>
                <span className="font-bold text-[#18181B]">
                  {Math.floor(session.elapsedSec / 60)}m {session.elapsedSec % 60}s
                </span>
              </div>
              <div>
                <span className="text-[#52525B] block">SELECTION MODE</span>
                <span className="font-bold text-[#18181B] uppercase">
                  {session.selectionStrategy.replace('_', ' ')}
                </span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-8 p-4 sm:p-6 bg-white">
            <span className="font-mono-code text-xs font-bold text-[#3F3F46] block mb-3">
              TOPIC-BY-TOPIC ACCURACY BREAKDOWN
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.entries(topicSummary).map(([topic, stat]) => {
                const pct = Math.round((stat.correct / stat.total) * 100);
                return (
                  <div
                    key={topic}
                    className="p-3 bg-[#F4F4F6] border border-[#18181B] shadow-[2px_2px_0px_#18181B] flex items-center justify-between"
                  >
                    <div className="min-w-0 pr-2">
                      <div className="font-bold text-xs text-[#18181B] truncate">
                        {topic}
                      </div>
                      <div className="font-mono-code text-[11px] text-[#52525B]">
                        {stat.correct} of {stat.total} Correct
                      </div>
                    </div>
                    <span
                      className={`font-mono-code text-xs font-bold px-2 py-0.5 border shrink-0 ${pct >= 75
                        ? 'bg-[#F0FDF4] border-[#15803D] text-[#15803D]'
                        : 'bg-[#FEF2F2] border-[#B91C1C] text-[#B91C1C]'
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

        {/* What to do next — a raw score alone does not tell a student what to revise. */}
        {weakestTopics.length > 0 && (
          <div className="p-4 sm:p-5 bg-[#FFFBEB] border-t-2 border-[#18181B] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono-code text-xs font-bold text-[#B45309]">
                WHAT TO REVISE NEXT
              </span>
              <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-white border border-[#B45309] text-[#B45309] font-bold">
                {weakestTopics.length} WEAK TOPIC{weakestTopics.length === 1 ? '' : 'S'}
              </span>
            </div>
            <p className="text-sm text-[#18181B] leading-relaxed">
              You lost the most marks on{' '}
              {weakestTopics.slice(0, 3).map((t, i) => (
                <span key={t.topic}>
                  {i > 0 ? (i === weakestTopics.length - 1 ? ' and ' : ', ') : ''}
                  <strong>{t.topic}</strong>
                  {t.total > 0 ? ` (${Math.round((t.correct / t.total) * 100)}%)` : ''}
                </span>
              ))}
              . Read those derivations below first, then retake an exam built only from
              the topics you have not mastered.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onRetakeRandomized('weak_topics')}
                className="px-3 py-2 bg-[#B45309] hover:bg-[#92400E] border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-white font-mono-code text-xs font-bold cursor-pointer transition-all active:translate-x-[1px] active:translate-y-[1px]"
              >
                Drill these weak topics
              </button>
              <button
                type="button"
                onClick={() => {
                  setFilter('wrong');
                  setVisibleCount(20);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="px-3 py-2 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#F4F4F6] font-mono-code text-xs font-bold text-[#18181B] cursor-pointer transition-colors"
              >
                Read only the {session.items.filter((i) => !i.isCorrect).length} missed answers
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Filter Bar */}
      <div className="px-4 sm:px-5 py-3 bg-[#E4E4E7] border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-[#18181B]" />
          <span className="font-mono-code text-xs font-bold text-[#18181B]">
            FILTER SOLUTIONS:
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono-code text-xs w-full sm:w-auto">
          {(
            [
              { id: 'all', label: `All (${session.items.length})` },
              {
                id: 'wrong',
                label: `Incorrect (${session.items.filter((i) => !i.isCorrect).length
                  })`
              },
              {
                id: 'correct',
                label: `Correct (${session.items.filter((i) => i.isCorrect).length
                  })`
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
              onClick={() => {
                setFilter(tab.id);
                setVisibleCount(20);
              }}
              className={`px-3 py-1.5 border shadow-[2px_2px_0px_#18181B] font-bold cursor-pointer transition-colors ${filter === tab.id
                ? 'bg-[#18181B] border-[#18181B] text-white'
                : 'bg-white border-[#18181B] text-[#3F3F46] hover:bg-[#FDF2F8]'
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
              className="border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white"
            >
              {/* Item Status Header */}
              <div
                className={`px-4 sm:px-6 py-3 border-b border-[#18181B] flex flex-wrap items-center justify-between gap-2 ${item.isCorrect ? 'bg-[#F0FDF4]' : 'bg-[#FEF2F2]'
                  }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="h-6 inline-flex items-center font-mono-code text-[11px] font-bold px-2 bg-[#18181B] text-[#F4F4F6] tabular-nums shrink-0">
                    ITEM {idx + 1}
                  </span>
                  {item.isCorrect ? (
                    <CheckCircle2 className="w-5 h-5 text-[#15803D] shrink-0" />
                  ) : (
                    <XCircle className="w-5 h-5 text-[#B91C1C] shrink-0" />
                  )}
                  <span className="font-mono-code text-xs font-bold text-[#18181B]">
                    [{item.serialCode}] • {item.topic}
                  </span>
                  <span
                    className={`font-mono-code text-xs font-bold px-2 py-0.5 border border-[#18181B] ${item.isCorrect
                      ? 'bg-[#15803D] text-white'
                      : 'bg-[#B91C1C] text-white'
                      }`}
                  >
                    {item.isCorrect ? 'CORRECT' : 'INCORRECT'}
                  </span>
                  {item.flagged && (
                    <span className="font-mono-code text-xs px-2 py-0.5 bg-white border border-[#B91C1C] text-[#B91C1C] flex items-center gap-1">
                      <Bookmark className="w-3 h-3 fill-[#B91C1C]" />
                      FLAGGED
                    </span>
                  )}
                  {item.sourceReference?.url && (
                    <a
                      href={item.sourceReference.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono-code text-[10px] font-bold px-2 py-0.5 bg-white border border-[#D4D4D8] text-[#18181B] hover:border-[#BE185D] inline-flex items-center gap-1"
                      title={item.sourceReference.title}
                    >
                      Web Ref <ExternalLink className="w-2.5 h-2.5 text-[#BE185D]" />
                    </a>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  {item.type === 'parametric' && (
                    <button
                      type="button"
                      onClick={() => handleSpawnLiveSandbox(item.questionId)}
                      aria-label="Practice this question with fresh numbers"
                      className="flex-1 sm:flex-none px-3 py-1.5 sm:py-1 bg-[#18181B] hover:bg-[#BE185D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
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
                    aria-label={reportedIds.has(item.questionId) ? 'Reported as defective' : 'Report wrong answer or mistake in this question'}
                    className={`flex-1 sm:flex-none px-3 py-1.5 sm:py-1 font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer border shadow-[2px_2px_0px_#18181B] transition-colors ${reportedIds.has(item.questionId)
                      ? 'bg-[#FEF2F2] border-[#B91C1C] text-[#B91C1C]'
                      : 'bg-white border-[#18181B] text-[#52525B] hover:border-[#B91C1C] hover:text-[#B91C1C]'
                      }`}
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      {reportedIds.has(item.questionId) ? 'Reported as Defective' : 'Report Wrong Answer'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Prompt & Answer Comparison */}
              <div className="p-4 sm:p-6 space-y-4 sm:space-y-5">
                <div className="font-serif-exam text-base sm:text-lg text-[#18181B] leading-relaxed whitespace-pre-line">
                  <MathText text={item.renderedQuestionText.replace(/Question prompt missing\s*/gi, '')} />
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
                    className={`p-3.5 border-2 ${item.isCorrect
                      ? 'bg-[#F0FDF4] border-[#15803D] shadow-[3px_3px_0px_#15803D]'
                      : 'bg-[#FEF2F2] border-[#B91C1C] shadow-[3px_3px_0px_#B91C1C]'
                      }`}
                  >
                    <span className="font-mono-code text-[11px] font-bold text-[#3F3F46] block">
                      YOUR SUBMITTED ANSWER
                    </span>
                    <div className="font-mono-code text-sm font-bold text-[#18181B] mt-1 break-words">
                      {item.userAnswer === undefined ||
                        item.userAnswer === '' ||
                        (Array.isArray(item.userAnswer) &&
                          item.userAnswer.length === 0) ? (
                        <span className="text-[#B91C1C]">
                          [No Answer Submitted]
                        </span>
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
                          text={`${item.optionLabels?.[String(item.userAnswer)] ?? item.userAnswer}${item.unit ? ` ${item.unit}` : ''
                            }`}
                        />
                      )}
                    </div>
                  </div>

                  <div className="p-3.5 bg-[#F0FDF4] border-2 border-[#15803D] shadow-[3px_3px_0px_#15803D]">
                    <span className="font-mono-code text-[11px] font-bold text-[#15803D] block">
                      VERIFIED CORRECT ANSWER
                    </span>
                    <div className="font-mono-code text-sm font-bold text-[#18181B] mt-1 break-words">
                      {Array.isArray(item.resolvedCorrectAnswer) ? (
                        <div className="space-y-1">
                          {item.resolvedCorrectAnswer.map((ans, aIdx) => (
                            <div key={aIdx}>
                              • <MathText text={item.optionLabels?.[ans] ?? ans} />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <MathText
                          text={`${item.optionLabels?.[String(item.resolvedCorrectAnswer)] ?? item.resolvedCorrectAnswer}${item.unit ? ` ${item.unit}` : ''
                            }`}
                        />
                      )}
                    </div>
                  </div>
                </div>

                {/* Step-by-Step Solution Ledger — expanded for missed items, collapsed for correct
                    ones so a 100-item review is not a wall of KaTeX. Every derivation stays one
                    click away, so "show the work, always" still holds. */}
                <details
                  open={!item.isCorrect}
                  className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] formula-grid-surface"
                >
                  <summary className="px-4 sm:px-5 py-3 bg-[#E4E4E7] hover:bg-[#FDF2F8] transition-colors cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 border-b border-[#18181B] list-none [&::-webkit-details-marker]:hidden">
                    <span className="font-mono-code text-xs font-bold text-[#18181B]">
                      STEP-BY-STEP DERIVATION &amp; EXPLANATION
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      {item.mutatedVariables && (
                        <span className="font-mono-code text-[11px] text-[#B45309] font-semibold">
                          Computed for:{' '}
                          {Object.entries(item.mutatedVariables)
                            .map(([k, v]) => `${k}=${v}`)
                            .join(', ')}
                        </span>
                      )}
                      <span className="font-mono-code text-[10px] font-bold px-2 py-0.5 bg-white border border-[#18181B] text-[#18181B]">
                        {item.isCorrect ? 'SHOW' : 'HIDE'}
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
                            className="p-3.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] space-y-1.5"
                          >
                            <div className="font-mono-code text-xs font-bold text-[#BE185D]">
                              {stepTitle}
                            </div>
                            {stepFormula && (
                              <ScrollArea className="px-3 py-1.5 bg-[#F4F4F6] border border-[#D4D4D8] text-sm">
                                <MathText text={`$${sanitizeFormula(stepFormula)}$`} />
                              </ScrollArea>
                            )}
                            {stepExpl && (
                              <p className="text-sm text-[#18181B] leading-relaxed break-words whitespace-pre-line">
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
                        <details className="border border-[#18181B] shadow-[2px_2px_0px_#18181B] bg-white">
                          <summary className="px-3 py-2 bg-[#F4F4F6] hover:bg-[#FDF2F8] transition-colors font-mono-code text-[11px] font-bold text-[#18181B] cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
                            EXTRA HELP FOR THIS QUESTION — hints, distractor analysis, sandboxes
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

                            {item.unitAnalysis && (
                              <UnitDimensionCard spec={item.unitAnalysis} />
                            )}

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
                  <div className="p-4 sm:p-5 bg-[#FFFBEB] border-2 border-[#18181B] shadow-[3px_3px_0px_#B45309] space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono-code text-xs font-bold text-[#B45309]">
                        PRACTICE WITH NEW NUMBERS
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSpawnLiveSandbox(item.questionId)}
                        className="px-2.5 py-1 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold text-[#B45309] flex items-center gap-1 cursor-pointer transition-all"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Roll Numbers Again
                      </button>
                    </div>

                    <div className="font-serif-exam text-base text-[#18181B] bg-white p-4 border border-[#18181B] shadow-[2px_2px_0px_#18181B]">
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
                        placeholder={`Enter new answer (${sandbox.unit || 'units'
                          })`}
                        className="w-full sm:w-auto px-3.5 py-2 bg-white border border-[#18181B] font-mono-code text-sm font-bold text-[#18181B]"
                      />
                      <button
                        type="button"
                        onClick={() => handleGradeSandbox(item.questionId)}
                        className="w-full sm:w-auto px-4 py-2 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Check Answer
                      </button>
                    </div>

                    {sandbox.checkedInPractice && (
                      <div className="p-4 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] space-y-2">
                        <div
                          className={`font-mono-code text-xs font-bold ${sandbox.isCorrect
                            ? 'text-[#15803D]'
                            : 'text-[#B91C1C]'
                            }`}
                        >
                          {sandbox.isCorrect
                            ? `✓ CORRECT! Exact answer for these mutated parameters is ${sandbox.resolvedCorrectAnswer} ${sandbox.unit || ''
                            }`
                            : `✗ Not quite. Correct answer for these parameters is ${sandbox.resolvedCorrectAnswer} ${sandbox.unit || ''
                            }`}
                        </div>
                        <div className="space-y-2 pt-2 border-t border-[#D4D4D8]">
                          {sandbox.renderedSteps.map((st, i) => (
                            <div key={i} className="text-xs text-[#3F3F46]">
                              <strong className="text-[#18181B]">
                                {st.title}:
                              </strong>{' '}
                              {st.formula && <MathText text={`$${sanitizeFormula(st.formula)}$ — `} />}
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
            className="w-full py-3 bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] hover:bg-[#F4F4F6] font-mono-code text-xs font-bold text-[#18181B] cursor-pointer transition-colors"
          >
            Show next {Math.min(20, filteredItems.length - visibleCount)} of{' '}
            {filteredItems.length - visibleCount} remaining
          </button>
        )}
      </div>
    </div>
  );
};
