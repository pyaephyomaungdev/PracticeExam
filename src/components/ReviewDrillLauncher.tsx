import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Play, RefreshCw } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db,
  type ExamSessionRecord,
  type QuestionBankRecord,
  type QuestionRecord
} from '../db/database';
import {
  REVIEW_DRILL_DEFAULT_COUNT,
  buildDrillItems,
  dueReviewItems,
  playableDrillQuestions,
  groupDueByTopic
} from '../lib/reviewQueue';
import { scriptAttrs } from '../lib/lang';
import { Button, LogoLoader } from './ui';

interface ReviewDrillLauncherProps {
  bank: QuestionBankRecord;
  onBack: () => void;
  onStart: (sessionId: string) => void;
  /** Opens exam setup. The primary action when nothing is due yet. */
  onTakeExam?: () => void;
}

/**
 * Launch pad for a spaced-repetition review drill.
 *
 * Shows what is due and why, then creates a practice-mode session from the most overdue
 * questions and hands it to the standard exam runner — drills reuse the whole exam flow
 * (autosave, grading, review) instead of inventing a parallel one.
 */
export const ReviewDrillLauncher: React.FC<ReviewDrillLauncherProps> = ({
  bank,
  onBack,
  onStart,
  onTakeExam
}) => {
  const [questions, setQuestions] = useState<QuestionRecord[] | undefined>(undefined);
  const [count, setCount] = useState(REVIEW_DRILL_DEFAULT_COUNT);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const reviewItems = useLiveQuery(
    () => db.reviewItems.where('bankId').equals(bank.id).toArray(),
    [bank.id],
    []
  );

  useEffect(() => {
    let cancelled = false;
    db.questions
      .where('bankId')
      .equals(bank.id)
      .toArray()
      .then((rows) => {
        if (!cancelled) setQuestions(rows);
      })
      .catch(() => {
        // A failed read used to leave the loader up forever. Show the page with the reason.
        if (cancelled) return;
        setQuestions([]);
        setStartError("This bank's questions could not be read. Reload the page to try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [bank.id]);

  const due = useMemo(() => dueReviewItems(reviewItems, now, bank.id), [reviewItems, now, bank.id]);
  /** Due items that can actu be drilled. Reported or unhealthy questions are skipped by the builder. */
  const playable = useMemo(
    () => (questions ? playableDrillQuestions(questions, reviewItems, now) : []),
    [questions, reviewItems, now]
  );
  const dueTopics = useMemo(
    () => (questions ? groupDueByTopic(due, questions, now) : []),
    [due, questions, now]
  );

  const startDrill = async () => {
    if (!questions || playable.length === 0 || starting) return;
    setStarting(true);
    try {
      const items = buildDrillItems(questions, reviewItems, now, count);
      if (items.length === 0) {
        setStartError('None of these questions can be drilled right now.');
        return;
      }
      setStartError(null);
      const session: ExamSessionRecord = {
        id: `exam-${Date.now()}`,
        bankId: bank.id,
        bankTitle: bank.title,
        mode: 'practice',
        selectionStrategy: 'review',
        timeLimitSec: 0,
        elapsedSec: 0,
        startedAt: Date.now(),
        status: 'in_progress',
        score: 0,
        totalQuestions: items.length,
        items
      };
      await db.examSessions.put(session);
      onStart(session.id);
    } catch {
      // Storage full or blocked: the drill was never saved, so say so instead of doing nothing.
      setStartError(
        'The drill could not be saved. Your storage may be full or blocked. Try again, or free up space in this browser.'
      );
    } finally {
      setStarting(false);
    }
  };

  if (questions === undefined) {
    return <LogoLoader label="Preparing review drill" />;
  }

  const field = 'w-full px-3.5 py-2.5 bg-white border border-ink text-base sm:text-sm text-ink';
  const label = 'block mb-2 text-sm font-bold text-ink';
  const titleLine = (
    <p {...scriptAttrs(bank.title)} className="text-sm font-semibold text-pencil break-words">
      {bank.title}
    </p>
  );
  const errorBox = startError && (
    <div role="alert" className="p-3 bg-crimson-tint border border-crimson text-sm text-crimson">
      {startError}
    </div>
  );

  return (
    <div className="max-w-lg mx-auto space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="px-3 py-1.5 bg-white border border-ink shadow-tack press-tack font-mono-code text-xs font-bold text-ink hover:bg-magenta-tint inline-flex items-center gap-1.5 cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back
      </button>

      <div className="bg-white border-2 border-ink shadow-lift">
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-6 h-6 bg-magenta text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </span>
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">Review drill</h1>
          </div>
          <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-magenta text-white shrink-0">
            {bank.code}
          </span>
        </div>

        {due.length === 0 ? (
          <div className="p-5 space-y-3">
            {titleLine}
            {errorBox}
            <div className="p-3 bg-booklet border border-hairline">
              <p className="text-sm font-bold text-ink">Nothing due for review.</p>
              <p className="text-sm text-muted mt-1.5">
                Questions you get wrong in an exam come back here, so you can practise them again.
              </p>
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-5">
            {titleLine}

            {playable.length === 0 && (
              <div
                role="status"
                className="p-3 bg-amber-tint border border-amber text-sm text-amber-deep leading-relaxed"
              >
                Due questions are reported or broken — fix them in the bank first.
              </div>
            )}
            {errorBox}

            <div className="p-3 bg-magenta-tint border border-magenta/40 space-y-2">
              <p className="text-sm font-bold text-ink">
                {playable.length} question{playable.length === 1 ? '' : 's'} ready to drill
                {due.length > playable.length ? ` (${due.length - playable.length} skipped)` : ''}
              </p>
              {dueTopics.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {dueTopics.map(({ topic, count: topicCount }) => (
                    <span
                      key={topic}
                      className="inline-flex max-w-full min-w-0 items-center gap-1 text-xs px-2 py-0.5 bg-white border border-magenta text-ink font-bold"
                    >
                      <span {...scriptAttrs(topic)} className="min-w-0 break-words">
                        {topic}
                      </span>
                      <span className="font-mono-code text-magenta-deep shrink-0">
                        ×{topicCount}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="drill-count" className={label}>
                Questions
              </label>
              <input
                id="drill-count"
                type="number"
                min={1}
                max={Math.max(playable.length, 1)}
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                onBlur={() =>
                  setCount(Math.min(Math.max(1, count || 1), Math.max(playable.length, 1)))
                }
                aria-describedby="drill-count-help"
                className={field}
              />
              <p id="drill-count-help" className="mt-2 text-xs text-muted">
                Up to {Math.max(playable.length, 1)}. The most overdue questions come first.
              </p>
            </div>
          </div>
        )}

        <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          {due.length === 0 && onTakeExam ? (
            <Button
              size="lg"
              onClick={onTakeExam}
              leftIcon={<Play className="w-4 h-4" aria-hidden />}
              className="w-full sm:w-auto min-h-11 sm:min-h-0"
            >
              Take an exam
            </Button>
          ) : (
            <Button
              size="lg"
              onClick={startDrill}
              disabled={playable.length === 0}
              loading={starting}
              loadingText="Starting…"
              leftIcon={<RefreshCw className="w-4 h-4" aria-hidden />}
              className="w-full sm:w-auto min-h-11 sm:min-h-0"
            >
              {playable.length === 0 ? 'Nothing to drill' : 'Start drill'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
