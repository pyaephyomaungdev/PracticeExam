import React, { useMemo, useState } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import type { FlashcardRecord } from '../db/database';
import { dueFlashcards, saveFlashcardReview } from '../lib/flashcardSchedule';
import { countFillBlanks, splitFillBlankPrompt } from '../lib/answerMatching';
import { MathText } from './MathText';

/**
 * The spaced-repetition review flow for flashcards.
 *
 * Serves the SM-2 due queue oldest-first: flip the card, then Again (wrong — due tomorrow) or
 * Good (correct — interval expands). Mastered cards never leave the deck; their interval simply
 * caps near three months, so a fully-learned deck drifts to a light occasional touch-up.
 */

export const FlashcardReview: React.FC<{ records: FlashcardRecord[] }> = ({ records }) => {
  const [now] = useState(() => Date.now());
  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewed, setReviewed] = useState(0);

  const due = useMemo(() => dueFlashcards(records, now), [records, now]);
  const current = due[Math.min(position, Math.max(due.length - 1, 0))];

  const grade = async (correct: boolean) => {
    if (!current) return;
    await saveFlashcardReview(current, correct);
    setReviewed((n) => n + 1);
    setFlipped(false);
    setPosition((p) => p + 1);
  };

  const restart = () => {
    setPosition(0);
    setFlipped(false);
    setReviewed(0);
  };

  if (due.length === 0) {
    return (
      <div className="mx-3 sm:mx-5 mt-3 mb-1 p-4 bg-sheet border-2 border-ink shadow-tack-3 space-y-1.5">
        <p className="text-sm font-bold text-ink">
          {reviewed > 0 ? 'All caught up — nice work.' : 'Nothing due right now.'}
        </p>
        <p className="text-xs text-muted leading-relaxed">
          Cards you rate "Again" come back tomorrow; "Good" pushes them further out. Save cards from
          Tutor Q replies and they join this queue automatically.
        </p>
        {reviewed > 0 && (
          <button
            type="button"
            onClick={restart}
            className="px-2.5 py-1 bg-sheet border border-ink shadow-tack font-mono-code text-caption font-bold text-ink hover:bg-magenta-tint inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3 h-3" /> Review again
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-3 sm:mx-5 mt-3 mb-1">
      <div className="font-mono-code text-caption font-bold text-muted uppercase mb-1.5">
        {Math.min(position + 1, due.length)} / {due.length} due
        {reviewed > 0 ? ` · ${reviewed} reviewed` : ''}
      </div>

      {current && (
        <div className="border-2 border-ink shadow-tack-3 bg-sheet">
          <button
            type="button"
            onClick={() => setFlipped((v) => !v)}
            className="w-full text-left p-4 sm:p-5 cursor-pointer"
            aria-label={flipped ? 'Show question' : 'Reveal answer'}
          >
            {current.topic && (
              <span className="font-mono-code text-caption font-bold text-magenta uppercase">
                {current.topic}
              </span>
            )}
            <div className="text-sm font-semibold text-ink leading-snug mt-1">
              {/* Fill-blank fronts render real gaps (same splitter as the exam prompt) instead
                  of the raw authored [[blank]] markers, which read as a broken template. */}
              {countFillBlanks(current.front) > 0 ? (
                splitFillBlankPrompt(current.front).map((part, i) => (
                  <React.Fragment key={i}>
                    {i > 0 && (
                      <span
                        className="inline-block w-20 border-b-2 border-ink align-baseline mx-0.5"
                        aria-label="blank"
                      />
                    )}
                    {part ? (
                      <span className="whitespace-pre-line">
                        <MathText text={part} />
                      </span>
                    ) : null}
                  </React.Fragment>
                ))
              ) : (
                <MathText text={current.front} />
              )}
            </div>
            {flipped ? (
              <div className="mt-3 pt-3 border-t border-hairline text-sm text-emerald leading-relaxed">
                <MathText text={current.back} />
              </div>
            ) : (
              <p className="mt-3 font-mono-code text-caption text-muted">
                Tap to reveal the answer
              </p>
            )}
          </button>

          {flipped && (
            <div className="px-4 pb-4 flex gap-2">
              <button
                type="button"
                onClick={() => void grade(false)}
                className="flex-1 px-3 py-2 bg-crimson-tint hover:bg-crimson-tint border border-crimson text-crimson-deep font-mono-code text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5" /> Again — tomorrow
              </button>
              <button
                type="button"
                onClick={() => void grade(true)}
                className="flex-1 px-3 py-2 bg-emerald-tint hover:bg-emerald-tint border border-emerald text-emerald font-mono-code text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Check className="w-3.5 h-3.5" /> Good — push it out
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
