import React, { useMemo, useRef, useState } from 'react';
import { Check, RotateCcw, Rotate3d, X } from 'lucide-react';
import type { FlashcardRecord } from '../db/database';
import { dueFlashcards, saveFlashcardReview } from '../lib/flashcardSchedule';
import { countFillBlanks, splitFillBlankPrompt } from '../lib/answerMatching';
import { scriptAttrs } from '../lib/lang';
import { Button } from './ui';
import { MathText } from './MathText';

/**
 * The spaced-repetition review flow for flashcards.
 *
 * Serves the SM-2 due queue oldest-first: show the answer, then "Not yet" (SM-2 Again — due
 * tomorrow) or "I knew this" (SM-2 Good — interval expands). The grade buttons only appear once
 * the answer is visible. Mastered cards never leave the deck; their interval simply caps near
 * three months, so a fully-learned deck drifts to a light occasional touch-up.
 */

export const FlashcardReview: React.FC<{ records: FlashcardRecord[] }> = ({ records }) => {
  const [now] = useState(() => Date.now());
  const [flipped, setFlipped] = useState(false);
  // The pressed button is replaced each time (Show answer → grades → next card), so focus is
  // handed on explicitly instead of dropping to the page: to the card (which now holds the
  // answer), then back to "Show answer" on the next card.
  const cardRef = useRef<HTMLButtonElement>(null);
  const showAnswerRef = useRef<HTMLButtonElement>(null);
  const focusSoon = (target: React.RefObject<HTMLButtonElement | null>) => {
    window.requestAnimationFrame(() => target.current?.focus({ preventScroll: true }));
  };
  const [reviewed, setReviewed] = useState(0);
  const [busy, setBusy] = useState(false);
  // Cards graded in this session. `records` is a live query, so a graded card also leaves the
  // due list once its new due date lands — the old position counter advanced as well, which
  // skipped every other card (A, C, E, D, B) and made the counter run backwards.
  const [doneIds, setDoneIds] = useState<Set<string>>(() => new Set());
  // Practice pass over every card after the queue is empty; it never rewrites the schedule.
  const [practiceAll, setPracticeAll] = useState(false);

  const due = useMemo(
    () => (practiceAll ? records : dueFlashcards(records, now)),
    [practiceAll, records, now]
  );
  const queue = useMemo(() => due.filter((card) => !doneIds.has(card.id)), [due, doneIds]);
  const current = queue[0];

  const grade = async (correct: boolean) => {
    if (!current || busy) return;
    setBusy(true);
    try {
      if (!practiceAll) await saveFlashcardReview(current, correct);
      setDoneIds((prev) => new Set(prev).add(current.id));
      setReviewed((n) => n + 1);
      setFlipped(false);
      focusSoon(showAnswerRef);
    } finally {
      setBusy(false);
    }
  };

  const startPracticeAll = () => {
    setPracticeAll(true);
    setDoneIds(new Set());
    setFlipped(false);
    setReviewed(0);
  };

  if (queue.length === 0) {
    return (
      <div className="mx-3 sm:mx-5 mt-3 mb-1 p-4 bg-sheet border-2 border-ink shadow-tack-3 space-y-1.5">
        <p className="text-sm font-bold text-ink">
          {reviewed > 0 ? 'All caught up — nice work.' : 'Nothing due right now.'}
        </p>
        <p className="text-xs text-muted leading-relaxed">
          Cards you mark "Not yet" come back tomorrow; "I knew this" pushes them further out. Save
          cards from Tutor Q replies and they join this queue automatically.
        </p>
        {/* "Review again" used to reset to the same (now empty) due queue, so it did nothing.
            This pass goes through every card without touching the schedule. */}
        {records.length > 0 && (
          <button
            type="button"
            onClick={startPracticeAll}
            className="min-h-11 sm:min-h-6 px-2.5 py-1 bg-sheet border border-ink shadow-tack font-mono-code text-xs font-bold text-ink hover:bg-magenta-tint inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3 h-3" aria-hidden /> Practise all {records.length} cards
            (schedule unchanged)
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-3 sm:mx-5 mt-3 mb-1">
      <div className="font-mono-code text-xs font-bold text-muted mb-1.5 tabular-nums">
        {reviewed + 1} / {reviewed + queue.length} {practiceAll ? 'practice' : 'due'}
        {reviewed > 0 ? ` · ${reviewed} reviewed` : ''}
      </div>

      {current && (
        <div className="border-2 border-ink shadow-tack-3 bg-sheet">
          {/* No aria-label here: it replaced the card text as the button's name, so screen
              readers only ever heard "Reveal answer", never the prompt or the answer. */}
          <button
            ref={cardRef}
            type="button"
            onClick={() => setFlipped((v) => !v)}
            className="w-full text-left p-4 sm:p-5 cursor-pointer"
            aria-expanded={flipped}
          >
            {current.topic && (
              <span
                {...scriptAttrs(current.topic)}
                className="block font-mono-code text-xs font-bold text-magenta break-words"
              >
                {current.topic}
              </span>
            )}
            <div className="text-sm font-semibold text-ink mt-1 break-words">
              {/* Fill-blank fronts render real gaps (same splitter as the exam prompt) instead
                  of the raw authored [[blank]] markers, which read as a broken template. */}
              {countFillBlanks(current.front) > 0 ? (
                splitFillBlankPrompt(current.front).map((part, i) => (
                  <React.Fragment key={i}>
                    {i > 0 && (
                      <span className="inline-block w-20 border-b-2 border-ink align-baseline mx-0.5">
                        <span className="sr-only">blank</span>
                      </span>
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
              <div className="mt-3 pt-3 border-t border-hairline text-sm text-emerald leading-relaxed break-words">
                <MathText text={current.back} />
              </div>
            ) : (
              <p className="mt-3 text-xs text-muted">
                <span className="pointer-coarse:hidden">Click the card to see the answer</span>
                <span className="hidden pointer-coarse:inline">Tap the card to see the answer</span>
              </p>
            )}
            <span className="sr-only">{flipped ? ' (hide answer)' : ' (show answer)'}</span>
          </button>

          {/* Same order as the Flashcards deck: show the answer first, then grade it. The two
              grades map onto the SM-2 schedule (Again = tomorrow, Good = further out). */}
          {flipped ? (
            <div className="px-4 pb-4 space-y-1.5">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void grade(false)}
                  disabled={busy}
                  className="flex-1 min-h-11 sm:min-h-9 px-3 py-2 bg-crimson-tint hover:bg-sheet border border-crimson text-crimson-deep font-mono-code text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-wait"
                >
                  <X className="w-3.5 h-3.5" aria-hidden /> Not yet
                </button>
                <button
                  type="button"
                  onClick={() => void grade(true)}
                  disabled={busy}
                  className="flex-1 min-h-11 sm:min-h-9 px-3 py-2 bg-emerald-tint hover:bg-sheet border border-emerald text-emerald font-mono-code text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-wait"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden /> I knew this
                </button>
              </div>
              <p className="text-xs text-muted">
                {practiceAll
                  ? 'Practice only — your review schedule does not change.'
                  : '"Not yet" brings the card back tomorrow; "I knew this" shows it again later.'}
              </p>
            </div>
          ) : (
            <div className="px-4 pb-4">
              <Button
                ref={showAnswerRef}
                variant="primary"
                size="lg"
                fullWidth
                onClick={() => {
                  setFlipped(true);
                  focusSoon(cardRef);
                }}
                leftIcon={<Rotate3d className="w-4 h-4" aria-hidden />}
                className="min-h-11"
              >
                Show answer
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
