import React, { useState } from 'react';
import { CheckCircle2, XCircle, HelpCircle, ArrowRight } from 'lucide-react';
import type { CheckpointQuestion } from '../lib/chatVisuals';
import { ChatMarkdown } from './ChatMarkdown';

/**
 * "Do you understand this?" checkpoint.
 *
 * Renders the tutor's multiple-choice comprehension check and grades it locally — no extra model
 * call, no waiting. After answering, the explanation is always shown, so a wrong pick still teaches
 * the point the tutor was checking.
 */
export const ChatCheckpoint: React.FC<{
  title: string;
  questions: CheckpointQuestion[];
  /** Optional: report the result back so the tutor can follow up. */
  onAnswered?: (result: { correct: number; total: number; missed: string[] }) => void;
}> = ({ title, questions, onAnswered }) => {
  const [selected, setSelected] = useState<Record<number, number>>({});
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});

  const answeredCount = Object.keys(selected).length;
  const correctCount = questions.reduce(
    (sum, q, i) => sum + (selected[i] === q.correctIndex ? 1 : 0),
    0
  );
  const allAnswered = answeredCount === questions.length;

  const choose = (questionIndex: number, optionIndex: number) => {
    if (revealed[questionIndex]) return; // locked once answered

    const nextSelected = { ...selected, [questionIndex]: optionIndex };
    const nextRevealed = { ...revealed, [questionIndex]: true };
    setSelected(nextSelected);
    setRevealed(nextRevealed);

    if (onAnswered && Object.keys(nextSelected).length === questions.length) {
      const correct = questions.reduce(
        (sum, q, i) => sum + (nextSelected[i] === q.correctIndex ? 1 : 0),
        0
      );
      onAnswered({
        correct,
        total: questions.length,
        missed: questions
          .filter((q, i) => nextSelected[i] !== q.correctIndex)
          .map((q) => q.prompt)
      });
    }
  };

  const reset = () => {
    setSelected({});
    setRevealed({});
  };

  return (
    <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white">
      <div className="px-2.5 py-1.5 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono-code text-[10px] font-bold">
          <span
            className="w-4 h-4 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <HelpCircle className="w-2.5 h-2.5" />
          </span>
          {title}
        </span>
        <span className="font-mono-code text-[10px] tabular-nums text-[#A1A1AA]">
          {answeredCount} / {questions.length}
        </span>
      </div>

      <div className="p-2.5 space-y-3">
        {questions.map((q, qi) => {
          const picked = selected[qi];
          const isRevealed = revealed[qi];
          const isCorrect = picked === q.correctIndex;

          return (
            <div key={qi} className="space-y-1.5">
              <div className="flex items-start gap-1.5">
                <span className="font-mono-code text-[10px] font-bold text-[#52525B] shrink-0 mt-0.5">
                  {qi + 1}.
                </span>
                <div className="text-[12px] text-[#18181B] leading-snug">
                  <ChatMarkdown text={q.prompt} compact />
                </div>
              </div>

              <div className="pl-4 space-y-1">
                {q.options.map((option, oi) => {
                  const chosen = picked === oi;
                  const showCorrect = isRevealed && oi === q.correctIndex;
                  const showWrong = isRevealed && chosen && !isCorrect;

                  return (
                    <button
                      key={oi}
                      type="button"
                      onClick={() => choose(qi, oi)}
                      disabled={isRevealed}
                      aria-pressed={chosen}
                      className={`w-full text-left px-2.5 py-1.5 border font-mono-code text-[11px] transition-all flex items-start gap-1.5 ${
                        showCorrect
                          ? 'bg-[#F0FDF4] border-[#15803D] shadow-[2px_2px_0px_#15803D] text-[#15803D] font-bold'
                          : showWrong
                            ? 'bg-[#FEF2F2] border-[#B91C1C] shadow-[2px_2px_0px_#B91C1C] text-[#B91C1C]'
                            : chosen
                              ? 'bg-[#FDF2F8] border-[#18181B] shadow-[2px_2px_0px_#18181B] text-[#9D174D]'
                              : isRevealed
                                ? 'bg-[#F4F4F6] border-[#D4D4D8] text-[#71717A]'
                                : 'bg-white border-[#18181B] shadow-[2px_2px_0px_#18181B] text-[#18181B] hover:bg-[#FDF2F8] cursor-pointer'
                      }`}
                    >
                      <span className="shrink-0 w-4">
                        {String.fromCharCode(65 + oi)}
                      </span>
                      <span className="min-w-0">
                        <ChatMarkdown text={option} compact />
                      </span>
                      {showCorrect && <CheckCircle2 className="w-3.5 h-3.5 ml-auto shrink-0" />}
                      {showWrong && <XCircle className="w-3.5 h-3.5 ml-auto shrink-0" />}
                    </button>
                  );
                })}
              </div>

              {isRevealed && (
                <div
                  className={`ml-4 p-2 border text-[11px] leading-relaxed ${
                    isCorrect
                      ? 'bg-[#F0FDF4] border-[#15803D]'
                      : 'bg-[#FEF2F2] border-[#B91C1C]'
                  }`}
                >
                  <div className="font-mono-code text-[10px] font-bold mb-0.5 text-[#52525B]">
                    {isCorrect ? 'CORRECT' : 'NOT QUITE'}
                  </div>
                  {q.explanation ? (
                    <ChatMarkdown text={q.explanation} compact />
                  ) : (
                    <span className="text-[#3F3F46]">
                      Correct choice: {String.fromCharCode(65 + q.correctIndex)}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {allAnswered && (
          <div className="pt-2 border-t border-[#D4D4D8] flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-code text-[11px] font-bold text-[#18181B]">
              {correctCount} of {questions.length} correct
              {correctCount === questions.length ? ' — ready to move on' : ' — worth reviewing'}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={reset}
                className="px-2.5 py-1 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#FDF2F8] font-mono-code text-[10px] font-bold text-[#18181B] cursor-pointer transition-colors"
              >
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
                  className="px-2.5 py-1 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-[10px] font-bold text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
                >
                  Ask about the ones I missed <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
