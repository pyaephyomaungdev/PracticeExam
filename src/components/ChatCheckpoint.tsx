import React, { useState } from 'react';
import { Check, X, ArrowRight, RotateCcw } from 'lucide-react';
import type { CheckpointQuestion } from '../lib/chatVisuals';
import { ChatMarkdown } from './ChatMarkdown';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/**
 * "Do you understand this?" checkpoint shown inside the AI chat.
 * Same one-question-at-a-time flow as the lesson quiz, but borderless and button-free:
 * options are soft tinted rows, navigation is plain text + progress dots.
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

  if (questions.length === 0) return null;

  const total = questions.length;
  const safeIndex = Math.min(currentIndex, total - 1);
  const currentQ = questions[safeIndex];
  const picked = selected[safeIndex];
  const isRevealed = picked !== undefined;
  const isCorrect = picked === currentQ.correctIndex;

  const answeredCount = Object.keys(selected).length;
  const correctCount = questions.reduce(
    (sum, q, i) => sum + (selected[i] === q.correctIndex ? 1 : 0),
    0
  );
  const allAnswered = answeredCount === total;
  const isLast = safeIndex >= total - 1;

  const missedPrompts = () =>
    questions.filter((q, i) => selected[i] !== q.correctIndex).map((q) => q.prompt);

  const choose = (optionIndex: number) => {
    if (isRevealed) return;
    const nextSelected = { ...selected, [safeIndex]: optionIndex };
    setSelected(nextSelected);

    if (onComplete && Object.keys(nextSelected).length === total) {
      const finalCorrect = questions.reduce(
        (sum, q, i) => sum + (nextSelected[i] === q.correctIndex ? 1 : 0),
        0
      );
      const missed = questions
        .filter((q, i) => nextSelected[i] !== q.correctIndex)
        .map((q) => q.prompt);
      onComplete({ correct: finalCorrect, total, missed });
    }
  };

  const reset = () => {
    setSelected({});
    setCurrentIndex(0);
  };

  const progress = allAnswered ? 100 : (answeredCount / total) * 100;

  return (
    <div className="my-3 bg-booklet rounded-md overflow-hidden">
      {/* Header */}
      <div className="px-4 pt-3.5 pb-3 sm:px-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-mono-code text-caption font-bold tracking-wide text-magenta uppercase">
              Quick check
            </div>
            <div className="font-serif-exam text-sm sm:text-base font-bold text-ink truncate">
              {title}
            </div>
          </div>
          <div className="shrink-0 font-mono-code text-xs font-bold text-pencil tabular-nums whitespace-nowrap">
            {answeredCount}/{total} answered
            {savedResult && answeredCount === 0
              ? ` · last ${savedResult.correct}/${savedResult.total}`
              : ''}
          </div>
        </div>

        {/* Progress */}
        <div className="mt-2.5 h-0.5 w-full bg-hairline rounded-full overflow-hidden">
          <div
            className="h-full bg-magenta transition-[width] duration-300"
            style={{ width: `${progress}%` }}
            aria-hidden="true"
          />
        </div>
      </div>

      {allAnswered ? (
        /* Summary */
        <div className="px-4 pb-4 pt-1 sm:px-5 space-y-2.5">
          <div className="font-serif-exam text-base font-bold text-ink">
            {correctCount === total
              ? 'All correct — ready to move on.'
              : `${correctCount} of ${total} correct — worth a second look.`}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-mono-code font-bold">
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-1.5 text-pencil hover:text-magenta cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Try again
            </button>
            {onAnswered && correctCount < total && (
              <button
                type="button"
                onClick={() =>
                  onAnswered({ correct: correctCount, total, missed: missedPrompts() })
                }
                className="inline-flex items-center gap-1.5 text-magenta hover:text-magenta-deep cursor-pointer transition-colors"
              >
                Ask about the ones I missed <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="px-4 pb-4 pt-2 sm:px-5 space-y-3.5">
          {/* Prompt */}
          <div className="font-serif-exam text-[15px] sm:text-base leading-relaxed text-ink">
            <ChatMarkdown text={currentQ.prompt} compact />
          </div>

          {/* Options */}
          <div className="space-y-1.5">
            {currentQ.options.map((option, oi) => {
              const letter = OPTION_LETTERS[oi] ?? String(oi + 1);
              const chosen = picked === oi;
              const showCorrect = isRevealed && oi === currentQ.correctIndex;
              const showWrong = isRevealed && chosen && !isCorrect;

              return (
                <button
                  key={oi}
                  type="button"
                  onClick={() => choose(oi)}
                  disabled={isRevealed}
                  aria-pressed={chosen}
                  className={`w-full text-left px-3 py-2.5 rounded-md flex items-start gap-3 transition-colors ${
                    showCorrect
                      ? 'bg-emerald-tint'
                      : showWrong
                        ? 'bg-crimson-tint'
                        : isRevealed
                          ? 'bg-sheet opacity-60 cursor-default'
                          : 'bg-sheet hover:bg-magenta-tint cursor-pointer'
                  }`}
                >
                  <span
                    className={`font-mono-code text-xs font-bold mt-0.5 shrink-0 w-4 ${
                      showCorrect
                        ? 'text-emerald'
                        : showWrong
                          ? 'text-crimson'
                          : 'text-pencil'
                    }`}
                  >
                    {letter}
                  </span>
                  <span
                    className={`flex-1 min-w-0 text-sm leading-snug ${
                      showCorrect
                        ? 'font-semibold text-emerald'
                        : showWrong
                          ? 'text-crimson'
                          : 'text-ink'
                    }`}
                  >
                    <ChatMarkdown text={option} compact />
                  </span>
                  {showCorrect && <Check className="w-4 h-4 text-emerald shrink-0 mt-0.5" />}
                  {showWrong && <X className="w-4 h-4 text-crimson shrink-0 mt-0.5" />}
                </button>
              );
            })}
          </div>

          {/* Feedback */}
          {isRevealed && (
            <div className="space-y-1.5 pt-0.5">
              <div
                className={`text-xs font-mono-code font-bold ${
                  isCorrect ? 'text-emerald' : 'text-crimson'
                }`}
              >
                {isCorrect
                  ? 'Correct'
                  : `Incorrect — answer is ${
                      OPTION_LETTERS[currentQ.correctIndex] ?? currentQ.correctIndex + 1
                    }`}
              </div>
              {currentQ.explanation && (
                <div className="text-xs sm:text-sm text-pencil leading-relaxed">
                  <ChatMarkdown text={currentQ.explanation} compact />
                </div>
              )}
            </div>
          )}

          {/* Navigation (text only) */}
          <div className="flex items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5" role="tablist" aria-label="Questions">
              {questions.map((q, idx) => {
                const isCurr = idx === safeIndex;
                const ans = selected[idx] !== undefined;
                const right = selected[idx] === q.correctIndex;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setCurrentIndex(idx)}
                    aria-label={`Question ${idx + 1}`}
                    aria-current={isCurr ? 'step' : undefined}
                    className={`h-2 rounded-full transition-all cursor-pointer ${
                      isCurr ? 'w-5 bg-ink' : 'w-2'
                    } ${
                      isCurr
                        ? ''
                        : ans
                          ? right
                            ? 'bg-emerald'
                            : 'bg-crimson'
                          : 'bg-hairline hover:bg-pencil'
                    }`}
                  />
                );
              })}
            </div>

            {isRevealed && !isLast && (
              <button
                type="button"
                onClick={() => setCurrentIndex((i) => Math.min(total - 1, i + 1))}
                className="inline-flex items-center gap-1 font-mono-code text-xs font-bold text-magenta hover:text-magenta-deep cursor-pointer transition-colors"
              >
                Next <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
