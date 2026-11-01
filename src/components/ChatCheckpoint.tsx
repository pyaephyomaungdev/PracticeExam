import React, { useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Strikethrough,
  Undo2,
  RotateCcw
} from 'lucide-react';
import type { CheckpointQuestion } from '../lib/chatVisuals';
import { ChatMarkdown } from './ChatMarkdown';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/**
 * "Do you understand this?" checkpoint — styled identically to the Exam/Quiz booklet
 * (`ExamSessionView.tsx`) with an `ITEM X / Y` header bar, Scantron OMR oval option rows,
 * option cross-out (strikethrough) toggles, and a bottom booklet pagination bar.
 */
export const ChatCheckpoint: React.FC<{
  title: string;
  questions: CheckpointQuestion[];
  /** Optional: report the result back so the tutor can follow up. */
  onAnswered?: (result: { correct: number; total: number; missed: string[] }) => void;
  /** Optional: automatically persist checkpoint completion to Dexie mastery & chat history. */
  onComplete?: (result: { correct: number; total: number; missed: string[] }) => void;
  /** Optional: previously persisted result for this checkpoint message. */
  savedResult?: { correct: number; total: number; missed: string[]; completedAt?: number };
}> = ({ title, questions, onAnswered, onComplete, savedResult }) => {

  const [currentIndex, setCurrentIndex] = useState(0);
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const [eliminated, setEliminated] = useState<Record<number, number[]>>({});


  if (questions.length === 0) return null;

  const safeIndex = Math.min(currentIndex, questions.length - 1);
  const currentQ = questions[safeIndex];
  const picked = selected[safeIndex];
  const isRevealed = Boolean(revealed[safeIndex]);
  const isCorrect = picked === currentQ.correctIndex;
  const eliminatedForCurrent = eliminated[safeIndex] ?? [];

  const answeredCount = Object.keys(selected).length;
  const correctCount = questions.reduce(
    (sum, q, i) => sum + (selected[i] === q.correctIndex ? 1 : 0),
    0
  );
  const allAnswered = answeredCount === questions.length;

  const toggleEliminate = (questionIndex: number, optionIndex: number) => {
    if (revealed[questionIndex]) return;
    setEliminated((prev) => {
      const curr = prev[questionIndex] ?? [];
      const next = curr.includes(optionIndex)
        ? curr.filter((idx) => idx !== optionIndex)
        : [...curr, optionIndex];
      return { ...prev, [questionIndex]: next };
    });
  };

  const restoreOption = (questionIndex: number, optionIndex: number) => {
    setEliminated((prev) => {
      const curr = prev[questionIndex] ?? [];
      if (!curr.includes(optionIndex)) return prev;
      return {
        ...prev,
        [questionIndex]: curr.filter((idx) => idx !== optionIndex)
      };
    });
  };

  const choose = (questionIndex: number, optionIndex: number) => {
    if (revealed[questionIndex]) return; // locked once answered

    restoreOption(questionIndex, optionIndex);
    const nextSelected = { ...selected, [questionIndex]: optionIndex };
    const nextRevealed = { ...revealed, [questionIndex]: true };
    setSelected(nextSelected);
    setRevealed(nextRevealed);

    if (onComplete && Object.keys(nextSelected).length === questions.length) {
      const finalCorrect = questions.reduce(
        (sum, q, i) => sum + (nextSelected[i] === q.correctIndex ? 1 : 0),
        0
      );
      const missed = questions
        .filter((q, i) => nextSelected[i] !== q.correctIndex)
        .map((q) => q.prompt);
      onComplete({ correct: finalCorrect, total: questions.length, missed });
    }
  };


  const reset = () => {
    setSelected({});
    setRevealed({});
    setEliminated({});
    setCurrentIndex(0);
  };

  return (
    <div className="my-2 border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white overflow-hidden">
      {/* Booklet Subheader Bar — matches ExamSessionView */}
      <div className="relative bg-[#E4E4E7] border-b border-[#18181B] px-3.5 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <span className="h-7 inline-flex items-center font-mono-code text-xs font-bold px-2.5 bg-[#18181B] text-[#F4F4F6] tabular-nums shrink-0">
            ITEM {safeIndex + 1}
            <span className="mx-1.5 text-[#71717A]">/</span>
            {questions.length}
          </span>
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="font-serif-exam font-bold text-sm sm:text-base text-[#18181B] truncate">
              {title}
            </span>
            <span className="font-mono-code text-[10px] text-[#71717A]">
              QUICK CHECK · {answeredCount} OF {questions.length} ANSWERED
              {savedResult && answeredCount === 0
                ? ` · LAST SCORE: ${savedResult.correct}/${savedResult.total}`
                : ''}
            </span>
          </div>
        </div>


        {/* Question quick-jump pills when there are multiple items */}
        {questions.length > 1 && (
          <div className="flex items-center gap-1">
            {questions.map((q, idx) => {
              const isCurr = idx === safeIndex;
              const isAns = revealed[idx];
              const isRight = selected[idx] === q.correctIndex;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setCurrentIndex(idx)}
                  title={`Jump to question ${idx + 1}`}
                  className={`w-6 h-6 font-mono-code text-[11px] font-bold border transition-colors cursor-pointer flex items-center justify-center ${
                    isCurr
                      ? 'bg-[#18181B] text-white border-[#18181B]'
                      : isAns
                        ? isRight
                          ? 'bg-[#F0FDF4] text-[#15803D] border-[#15803D]'
                          : 'bg-[#FEF2F2] text-[#B91C1C] border-[#B91C1C]'
                        : 'bg-white text-[#3F3F46] border-[#18181B] hover:bg-[#FDF2F8]'
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
        )}

        {/* Bottom progress indicator line — matches ExamSessionView */}
        <div
          className="absolute left-0 bottom-0 h-0.5 bg-[#BE185D] transition-[width] duration-300"
          style={{
            width: `${((safeIndex + 1) / Math.max(questions.length, 1)) * 100}%`
          }}
          aria-hidden="true"
        />
      </div>

      {/* Question Prompt & Scantron Option Rows — matches ExamSessionView */}
      <div className="p-4 sm:p-6 space-y-4 bg-white">
        <div className="font-serif-exam text-base sm:text-lg leading-relaxed text-[#18181B]">
          <ChatMarkdown text={currentQ.prompt} compact />
        </div>

        <div className="space-y-2.5 pt-1">
          {currentQ.options.map((option, oi) => {
            const letter = OPTION_LETTERS[oi] ?? String(oi + 1);
            const chosen = picked === oi;
            const isEliminated = eliminatedForCurrent.includes(oi);
            const showCorrect = isRevealed && oi === currentQ.correctIndex;
            const showWrong = isRevealed && chosen && !isCorrect;

            return (
              <div
                key={oi}
                className={`w-full border flex items-stretch transition-colors ${
                  showCorrect
                    ? 'bg-[#F0FDF4] border-[#15803D]'
                    : showWrong
                      ? 'bg-[#FEF2F2] border-[#B91C1C]'
                      : chosen
                        ? 'bg-[#FDF2F8] border-[#BE185D]'
                        : isRevealed
                          ? 'bg-[#F4F4F6] border-[#D4D4D8] opacity-75'
                          : 'bg-[#F4F4F6] border-[#D4D4D8] hover:border-[#18181B]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => choose(safeIndex, oi)}
                  disabled={isRevealed}
                  aria-pressed={chosen}
                  className={`flex-1 min-w-0 text-left p-3 sm:p-3.5 flex items-start gap-3.5 transition-opacity ${
                    isRevealed ? 'cursor-default' : 'cursor-pointer'
                  } ${isEliminated && !isRevealed ? 'opacity-40' : ''}`}
                >
                  {/* Scantron OMR Oval Bubble — matches ExamSessionView */}
                  <span
                    className={`w-8 h-6 rounded-full border-2 font-mono-code text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                      showCorrect
                        ? 'bg-[#15803D] border-[#15803D] text-white'
                        : showWrong
                          ? 'bg-[#B91C1C] border-[#B91C1C] text-white'
                          : chosen
                            ? 'bg-[#BE185D] border-[#BE185D] text-white'
                            : 'bg-white border-[#3F3F46] text-[#3F3F46]'
                    }`}
                  >
                    {letter}
                  </span>

                  <span
                    className={`flex-1 min-w-0 text-sm text-[#18181B] leading-snug ${
                      isEliminated && !isRevealed ? 'line-through decoration-2' : ''
                    } ${showCorrect ? 'font-semibold text-[#15803D]' : ''} ${
                      showWrong ? 'text-[#B91C1C]' : ''
                    }`}
                  >
                    <ChatMarkdown text={option} compact />
                  </span>

                  {showCorrect && (
                    <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-1" />
                  )}
                  {showWrong && (
                    <XCircle className="w-4 h-4 text-[#B91C1C] shrink-0 mt-1" />
                  )}
                </button>

                {/* Cross-out / Eliminate button — matches ExamSessionView */}
                <button
                  type="button"
                  onClick={() => toggleEliminate(safeIndex, oi)}
                  disabled={isRevealed}
                  aria-pressed={isEliminated}
                  aria-label={
                    isEliminated
                      ? `Restore option ${letter}`
                      : `Cross out option ${letter}`
                  }
                  title={
                    isEliminated
                      ? 'Restore this option'
                      : 'Cross out this option'
                  }
                  className={`shrink-0 w-10 flex items-center justify-center border-l transition-colors ${
                    isRevealed
                      ? 'border-[#D4D4D8] text-[#A1A1AA] cursor-not-allowed'
                      : isEliminated
                        ? 'border-[#BE185D] text-[#BE185D] bg-[#FDF2F8] cursor-pointer'
                        : 'border-[#D4D4D8] text-[#71717A] hover:text-[#BE185D] hover:bg-white cursor-pointer'
                  }`}
                >
                  {isEliminated ? (
                    <Undo2 className="w-3.5 h-3.5" />
                  ) : (
                    <Strikethrough className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {/* Instant Verification Feedback — matches Practice Mode in ExamSessionView */}
        {isRevealed && (
          <div
            className={`p-3.5 border space-y-1.5 ${
              isCorrect
                ? 'bg-[#F0FDF4] border-[#15803D]'
                : 'bg-[#FEF2F2] border-[#B91C1C]'
            }`}
          >
            <div className="flex items-center gap-2">
              {isCorrect ? (
                <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />
              )}
              <span
                className={`font-mono-code text-xs font-bold ${
                  isCorrect ? 'text-[#15803D]' : 'text-[#B91C1C]'
                }`}
              >
                {isCorrect
                  ? 'Correct — verified'
                  : `Incorrect — correct choice is ${
                      OPTION_LETTERS[currentQ.correctIndex] ??
                      currentQ.correctIndex + 1
                    }`}
              </span>
            </div>
            {currentQ.explanation && (
              <div className="text-xs sm:text-sm text-[#18181B] leading-relaxed pl-6">
                <ChatMarkdown text={currentQ.explanation} compact />
              </div>
            )}
          </div>
        )}

        {/* Final Summary Banner when all questions are answered */}
        {allAnswered && (
          <div className="p-3 bg-[#F4F4F6] border border-[#18181B] flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-code text-xs font-bold text-[#18181B]">
              Score: {correctCount} / {questions.length} correct
              {correctCount === questions.length
                ? ' — ready to move on'
                : ' — worth reviewing'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={reset}
                className="px-2.5 py-1.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#FDF2F8] font-mono-code text-[11px] font-bold text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Try again
              </button>
              {onAnswered && correctCount < questions.length && (
                <button
                  type="button"
                  onClick={() =>
                    onAnswered({
                      correct: correctCount,
                      total: questions.length,
                      missed: questions
                        .filter((q, i) => selected[i] !== q.correctIndex)
                        .map((q) => q.prompt)
                    })
                  }
                  className="px-3 py-1.5 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-[11px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  Ask about the ones I missed <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Booklet Pagination Bar — matches ExamSessionView */}
      <div className="px-3.5 sm:px-5 py-3 bg-[#E4E4E7] border-t-2 border-[#18181B] flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={safeIndex === 0}
          onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
          className="px-3 py-2 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#FDF2F8] disabled:opacity-40 disabled:hover:bg-white disabled:cursor-not-allowed font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Previous</span>
        </button>

        <span className="font-mono-code text-xs font-semibold text-[#3F3F46] text-center">
          {answeredCount} of {questions.length} answered
        </span>

        <button
          type="button"
          disabled={safeIndex >= questions.length - 1}
          onClick={() =>
            setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))
          }
          className="px-3 py-2 bg-[#18181B] hover:bg-[#3F3F46] text-white border border-[#18181B] shadow-[2px_2px_0px_#BE185D] disabled:opacity-40 disabled:hover:bg-[#18181B] disabled:cursor-not-allowed font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
