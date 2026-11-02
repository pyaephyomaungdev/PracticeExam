import React, { useState } from 'react';
import { Check, ChevronRight, RotateCcw, X } from 'lucide-react';
import type { LessonQuizQuestion } from '../lib/chatVisuals';
import { MathText } from '../components/MathText';

/**
 * The interactive quiz embedded in lesson sections (pe:quiz blocks).
 *
 * One question at a time, immediate right/wrong feedback with the explanation, then a score
 * card. Persistence is the parent's job: this widget only reports answers, so the same
 * component works inside lessons (which write real question stats via serialCode) and
 * anywhere else lessons may surface.
 */

interface LessonQuizProps {
  title: string;
  questions: LessonQuizQuestion[];
  onAnswered?: (question: LessonQuizQuestion, correct: boolean) => void;
  onCompleted?: (result: { correct: number; total: number; missed: string[] }) => void;
}

export const LessonQuiz: React.FC<LessonQuizProps> = ({ title, questions, onAnswered, onCompleted }) => {
  const [index, setIndex] = useState(0);
  /** Question index -> chosen option index. */
  const [answers, setAnswers] = useState<Map<number, number>>(new Map());
  const [finished, setFinished] = useState(false);

  if (questions.length === 0) return null;

  const question = questions[index];
  const chosen = answers.get(index);
  const answered = chosen !== undefined;
  const correctCount = questions.reduce((sum, q, i) => {
    const pick = answers.get(i);
    return sum + (pick === q.correctIndex ? 1 : 0);
  }, 0);

  const choose = (optionIndex: number) => {
    if (answers.has(index)) return;
    const next = new Map(answers);
    next.set(index, optionIndex);
    setAnswers(next);
    onAnswered?.(question, optionIndex === question.correctIndex);
  };

  const advance = () => {
    if (index + 1 < questions.length) {
      setIndex(index + 1);
      return;
    }
    setFinished(true);
    const missed = questions
      .filter((q, i) => answers.get(i) !== q.correctIndex)
      .map((q) => q.prompt);
    onCompleted?.({ correct: correctCount, total: questions.length, missed });
  };

  const restart = () => {
    setIndex(0);
    setAnswers(new Map());
    setFinished(false);
  };

  return (
    <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white">
      <div className="px-3 py-2 bg-[#18181B] text-[#F4F4F6] flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono-code text-xs font-bold uppercase tracking-wide">
          {title}
        </span>
        <span className="font-mono-code text-[11px] font-bold px-1.5 py-0.5 bg-[#BE185D] text-white">
          {finished ? `${correctCount}/${questions.length}` : `${index + 1} / ${questions.length}`}
        </span>
      </div>

      {finished ? (
        <div className="p-4 space-y-3">
          <div className="font-serif-exam text-lg font-bold text-[#18181B]">
            {correctCount === questions.length
              ? 'All clear — that section is yours.'
              : `${correctCount} of ${questions.length} — worth another look at the notes above.`}
          </div>
          <button
            type="button"
            onClick={restart}
            className="px-3 py-1.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] font-mono-code text-xs font-bold text-[#18181B] hover:bg-[#FDF2F8] inline-flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Try again
          </button>
        </div>
      ) : (
        <div className="p-4 space-y-3">
          <div className="text-sm font-bold text-[#18181B] leading-snug">
            <MathText text={question.prompt} />
          </div>
          <div className="space-y-1.5">
            {question.options.map((option, i) => {
              const isChosen = chosen === i;
              const isCorrect = i === question.correctIndex;
              const showTruth = answered && (isChosen || isCorrect);
              return (
                <button
                  key={i}
                  type="button"
                  disabled={answered}
                  onClick={() => choose(i)}
                  className={`w-full text-left px-3 py-2 border text-xs leading-snug inline-flex items-start gap-2 transition-colors ${
                    showTruth
                      ? isCorrect
                        ? 'bg-[#F0FDF4] border-[#15803D] font-bold text-[#14532D]'
                        : 'bg-[#FEF2F2] border-[#B91C1C] text-[#7F1D1D]'
                      : 'bg-white border-[#D4D4D8] hover:border-[#18181B] text-[#18181B] cursor-pointer'
                  }`}
                >
                  <span className="font-mono-code font-bold shrink-0">
                    {String.fromCharCode(65 + i)}.
                  </span>
                  <span className="min-w-0 flex-1">
                    <MathText text={option} />
                  </span>
                  {showTruth &&
                    (isCorrect ? (
                      <Check className="w-3.5 h-3.5 shrink-0 text-[#15803D]" />
                    ) : (
                      <X className="w-3.5 h-3.5 shrink-0 text-[#B91C1C]" />
                    ))}
                </button>
              );
            })}
          </div>

          {answered && (
            <div className="space-y-2">
              {question.explanation && (
                <p className="text-xs text-[#3F3F46] leading-relaxed bg-[#F4F4F6] border border-[#D4D4D8] p-2.5">
                  <MathText text={question.explanation} />
                </p>
              )}
              <button
                type="button"
                onClick={advance}
                className="px-3 py-1.5 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-mono-code text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-all"
              >
                {index + 1 < questions.length ? 'Next question' : 'Finish'}{' '}
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
