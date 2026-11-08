import React, { useEffect, useRef } from 'react';
import { Check, X, ArrowRight, RotateCcw, Strikethrough, Undo2 } from 'lucide-react';
import type { CheckpointQuestion } from '../lib/chatVisuals';
import { checkpointKey, useCheckpointState } from '../lib/checkpointState';
import { scriptAttrs } from '../lib/lang';
import { ChatMarkdown } from './ChatMarkdown';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/**
 * "Do you understand this?" checkpoint shown inside the AI chat (and its preview modal).
 * One question at a time with immediate feedback. Answers, cross-outs and position live in a
 * shared store, so every instance of the same checkpoint stays in sync.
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
  /** Hide the title row when the surrounding UI (e.g. a modal header) already shows it. */
  hideTitle?: boolean;
}> = ({ title, questions, onAnswered, onComplete, savedResult, hideTitle = false }) => {
  const key = checkpointKey(
    title,
    questions.map((q) => q.prompt)
  );
  const { state, update } = useCheckpointState(key);

  // Completion is detected from the shared answer state, not inside `choose`: the artifact
  // preview renders this card without onComplete, so finishing there used to show the summary
  // but never record the result. The inline card stays mounted under the preview and reports
  // the transition from here, whichever surface the last answer came from.
  const answeredNow = Object.keys(state.selected).length;
  const doneNow = questions.length > 0 && answeredNow === questions.length;
  const wasDoneRef = useRef(doneNow);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;
  useEffect(() => {
    if (doneNow && !wasDoneRef.current && onCompleteRef.current) {
      const correct = questions.reduce(
        (sum, q, i) => sum + (state.selected[i] === q.correctIndex ? 1 : 0),
        0
      );
      const missed = questions
        .filter((q, i) => state.selected[i] !== q.correctIndex)
        .map((q) => q.prompt);
      onCompleteRef.current({ correct, total: questions.length, missed });
    }
    wasDoneRef.current = doneNow;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire on the done transition only; the answers are read from the same render
  }, [doneNow]);

  if (questions.length === 0) return null;

  const total = questions.length;
  const { selected, eliminated } = state;
  const safeIndex = Math.min(state.index, total - 1);
  const currentQ = questions[safeIndex];
  const picked = selected[safeIndex];
  const isRevealed = picked !== undefined;
  const isCorrect = picked === currentQ.correctIndex;
  const eliminatedForCurrent = eliminated[safeIndex] ?? [];

  const answeredCount = Object.keys(selected).length;
  const correctCount = questions.reduce(
    (sum, q, i) => sum + (selected[i] === q.correctIndex ? 1 : 0),
    0
  );
  const allAnswered = answeredCount === total;
  const isLast = safeIndex >= total - 1;

  const missedPrompts = () =>
    questions.filter((q, i) => selected[i] !== q.correctIndex).map((q) => q.prompt);

  const goTo = (index: number) => update((s) => ({ ...s, index }));

  const toggleEliminate = (optionIndex: number) => {
    if (isRevealed) return;
    update((s) => {
      const curr = s.eliminated[safeIndex] ?? [];
      const next = curr.includes(optionIndex)
        ? curr.filter((idx) => idx !== optionIndex)
        : [...curr, optionIndex];
      return { ...s, eliminated: { ...s.eliminated, [safeIndex]: next } };
    });
  };

  const choose = (optionIndex: number) => {
    if (isRevealed) return;
    const nextSelected = { ...selected, [safeIndex]: optionIndex };
    const nextEliminated = {
      ...eliminated,
      [safeIndex]: (eliminated[safeIndex] ?? []).filter((idx) => idx !== optionIndex)
    };
    update((s) => ({ ...s, selected: nextSelected, eliminated: nextEliminated }));
    // Completion is reported by the effect above.
  };

  const reset = () => update(() => ({ selected: {}, eliminated: {}, index: 0 }));

  return (
    <div className="my-3 bg-booklet overflow-hidden">
      {/* Header: title (optional) + answered count. Progress is shown by the dots below. */}
      <div className="px-4 pt-3.5 pb-1 sm:px-5 flex items-center justify-between gap-3">
        {hideTitle ? (
          <span className="font-mono-code text-xs font-bold tracking-wide text-magenta uppercase">
            Quick check
          </span>
        ) : (
          <div className="min-w-0">
            <div className="font-mono-code text-xs font-bold tracking-wide text-magenta uppercase">
              Quick check
            </div>
            {/* Titles are often Myanmar: wrap them instead of truncating. */}
            <div
              {...scriptAttrs(title)}
              className="font-serif-exam text-sm sm:text-base font-bold text-ink break-words"
            >
              {title}
            </div>
          </div>
        )}
        <div className="shrink-0 font-mono-code text-xs font-bold text-pencil tabular-nums whitespace-nowrap">
          {answeredCount}/{total} answered
          {savedResult && answeredCount === 0
            ? ` · last ${savedResult.correct}/${savedResult.total}`
            : ''}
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
            {/* 24px targets: the bare text links were about 16px tall. */}
            <button
              type="button"
              onClick={reset}
              className="min-h-6 inline-flex items-center gap-1.5 text-pencil hover:text-magenta cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" aria-hidden />
              Try again
            </button>
            {onAnswered && correctCount < total && (
              <button
                type="button"
                onClick={() =>
                  onAnswered({ correct: correctCount, total, missed: missedPrompts() })
                }
                className="min-h-6 inline-flex items-center gap-1.5 text-magenta hover:text-magenta-deep cursor-pointer transition-colors"
              >
                Ask about the ones I missed <ArrowRight className="w-3 h-3" aria-hidden />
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
              const isEliminated = eliminatedForCurrent.includes(oi);
              const showCorrect = isRevealed && oi === currentQ.correctIndex;
              const showWrong = isRevealed && chosen && !isCorrect;

              return (
                <div
                  key={oi}
                  className={`group w-full flex items-stretch transition-colors ${
                    showCorrect
                      ? 'bg-emerald-tint'
                      : showWrong
                        ? 'bg-crimson-tint'
                        : isRevealed
                          ? 'bg-sheet opacity-60'
                          : 'bg-sheet hover:bg-magenta-tint'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => choose(oi)}
                    disabled={isRevealed}
                    aria-pressed={chosen}
                    className={`flex-1 min-w-0 text-left px-3 py-2.5 flex items-start gap-3 ${
                      isRevealed ? 'cursor-default' : 'cursor-pointer'
                    } ${isEliminated && !isRevealed ? 'opacity-40' : ''}`}
                  >
                    <span
                      className={`font-mono-code text-xs font-bold mt-0.5 shrink-0 w-4 ${
                        showCorrect
                          ? 'text-emerald'
                          : showWrong
                            ? 'text-crimson'
                            : chosen
                              ? 'text-magenta'
                              : 'text-pencil'
                      }`}
                    >
                      {letter}
                    </span>
                    <span
                      className={`flex-1 min-w-0 text-sm leading-normal break-words ${
                        isEliminated && !isRevealed ? 'line-through decoration-2' : ''
                      } ${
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

                  {/* Cross-out toggle: hidden until hover with a mouse, always visible on touch.
                      Keyed on the pointer (pointer-fine), not the width: a tablet is wider than
                      md and has no hover, so the toggle used to be invisible there. */}
                  {!isRevealed && (
                    <button
                      type="button"
                      onClick={() => toggleEliminate(oi)}
                      aria-pressed={isEliminated}
                      aria-label={
                        isEliminated ? `Restore option ${letter}` : `Cross out option ${letter}`
                      }
                      title={isEliminated ? 'Restore this option' : 'Cross out this option'}
                      className={`shrink-0 w-9 min-h-6 flex items-center justify-center cursor-pointer transition-opacity motion-reduce:transition-none ${
                        isEliminated
                          ? 'text-magenta opacity-100'
                          : 'text-muted hover:text-magenta opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-visible:opacity-100'
                      }`}
                    >
                      {isEliminated ? (
                        <Undo2 className="w-3.5 h-3.5" />
                      ) : (
                        <Strikethrough className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Feedback — announced, since the options it grades are now disabled. */}
          {isRevealed && (
            <div className="space-y-1.5 pt-0.5">
              <div
                role="status"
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

          {/* Navigation */}
          <div className="flex items-center justify-between gap-3 pt-1">
            {/* A group of buttons, not a tablist (it had no tab children). Each dot sits in a
                24px hit area (the bare dots were 8px) and says whether it was right. */}
            <div className="flex items-center" role="group" aria-label="Questions">
              {questions.map((q, idx) => {
                const isCurr = idx === safeIndex;
                const ans = selected[idx] !== undefined;
                const right = selected[idx] === q.correctIndex;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => goTo(idx)}
                    aria-label={`Question ${idx + 1}${ans ? (right ? ', correct' : ', wrong') : ''}`}
                    aria-current={isCurr ? 'step' : undefined}
                    className="group/dot min-h-6 min-w-6 inline-flex items-center justify-center cursor-pointer"
                  >
                    <span
                      aria-hidden
                      className={`h-2 transition-[width,background-color] motion-reduce:transition-none ${
                        isCurr ? 'w-5 bg-ink' : 'w-2'
                      } ${
                        isCurr
                          ? ''
                          : ans
                            ? right
                              ? 'bg-emerald'
                              : 'bg-crimson'
                            : 'bg-hairline group-hover/dot:bg-pencil'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {isRevealed && !isLast && (
              <button
                type="button"
                onClick={() => goTo(Math.min(total - 1, safeIndex + 1))}
                className="min-h-6 px-1 inline-flex items-center gap-1 font-mono-code text-xs font-bold text-magenta hover:text-magenta-deep cursor-pointer transition-colors"
              >
                Next question <ArrowRight className="w-3 h-3" aria-hidden />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
