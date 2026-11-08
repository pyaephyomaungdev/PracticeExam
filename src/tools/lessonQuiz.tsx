import React, { useState } from 'react';
import { Check, ChevronRight, RotateCcw, X } from 'lucide-react';
import type { LessonQuizQuestion } from '../lib/chatVisuals';
import { scriptAttrs } from '../lib/lang';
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

export const LessonQuiz: React.FC<LessonQuizProps> = ({
  title,
  questions,
  onAnswered,
  onCompleted
}) => {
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
    <div className="border-2 border-ink shadow-tack-3 bg-sheet">
      <div className="px-3 py-2 bg-ink text-booklet flex flex-wrap items-center justify-between gap-2">
        <span
          {...scriptAttrs(title)}
          className="min-w-0 break-words font-mono-code text-xs font-bold tracking-wide"
        >
          {title}
        </span>
        <span className="font-mono-code text-xs font-bold px-1.5 py-0.5 bg-magenta text-sheet tabular-nums">
          {finished ? `${correctCount}/${questions.length}` : `${index + 1} / ${questions.length}`}
        </span>
      </div>

      {finished ? (
        <div className="p-4 space-y-3">
          <div className="font-serif-exam text-lg font-bold text-ink">
            {correctCount === questions.length
              ? 'All clear — that section is yours.'
              : `${correctCount} of ${questions.length} — worth another look at the notes above.`}
          </div>
          <button
            type="button"
            onClick={restart}
            className="min-h-8 px-3 py-1.5 bg-sheet border border-ink shadow-tack press-tack font-mono-code text-xs font-bold text-ink hover:bg-magenta-tint inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden /> Try again
          </button>
        </div>
      ) : (
        <div className="p-4 space-y-3">
          <div className="text-sm font-bold text-ink break-words">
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
                  aria-pressed={isChosen}
                  className={`w-full min-h-9 text-left px-3 py-2 border text-xs inline-flex items-start gap-2 transition-colors break-words ${
                    showTruth
                      ? isCorrect
                        ? 'bg-emerald-tint border-emerald font-bold text-emerald'
                        : 'bg-crimson-tint border-crimson text-crimson-deep'
                      : 'bg-sheet border-hairline hover:border-ink text-ink cursor-pointer'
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
                      <Check className="w-3.5 h-3.5 shrink-0 text-emerald" />
                    ) : (
                      <X className="w-3.5 h-3.5 shrink-0 text-crimson" />
                    ))}
                </button>
              );
            })}
          </div>

          {answered && (
            <div className="space-y-2">
              {/* Announced: the options it grades just became disabled. */}
              <p
                role="status"
                className={`font-mono-code text-xs font-bold ${
                  chosen === question.correctIndex ? 'text-emerald' : 'text-crimson'
                }`}
              >
                {chosen === question.correctIndex
                  ? 'Correct'
                  : `Not quite — the answer is ${String.fromCharCode(65 + question.correctIndex)}`}
              </p>
              {question.explanation && (
                <p className="text-xs text-pencil leading-relaxed bg-booklet border border-hairline p-2.5 break-words">
                  <MathText text={question.explanation} />
                </p>
              )}
              <button
                type="button"
                onClick={advance}
                className="min-h-8 px-3 py-1.5 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack press-tack text-sheet font-mono-code text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {index + 1 < questions.length ? 'Next question' : 'Finish'}{' '}
                <ChevronRight className="w-3.5 h-3.5" aria-hidden />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
