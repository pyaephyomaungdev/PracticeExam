import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, RefreshCw } from 'lucide-react';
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
import { LogoLoader } from './ui';

interface ReviewDrillLauncherProps {
  bank: QuestionBankRecord;
  onBack: () => void;
  onStart: (sessionId: string) => void;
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
  onStart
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
    db.questions.where('bankId').equals(bank.id).toArray().then(setQuestions);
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
    } finally {
      setStarting(false);
    }
  };

  if (questions === undefined) {
    return <LogoLoader label="Preparing review drill" />;
  }

  const field = 'w-full px-3 py-2.5 bg-white border border-ink';
  const label = 'block text-sm font-bold mb-2';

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
            <p className="text-sm font-semibold text-pencil break-words">{bank.title}</p>
            <div className="p-3 bg-booklet border border-hairline">
              <p className="text-sm font-bold text-ink">Nothing due for review.</p>
              <p className="text-sm text-muted mt-1.5">
                Take an exam — anything you miss will be waiting here.
              </p>
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-5">
            <p className="text-sm font-semibold text-pencil break-words">{bank.title}</p>

            {playable.length === 0 && (
              <div
                role="status"
                className="p-3 bg-amber-tint border border-amber text-sm text-amber-deep leading-relaxed"
              >
                Due questions are reported or broken — fix them in the bank first.
              </div>
            )}
            {startError && (
              <div
                role="alert"
                className="p-3 bg-crimson-tint border border-crimson text-sm text-crimson"
              >
                {startError}
              </div>
            )}

            <div className="p-3 bg-magenta-tint border border-magenta/40 space-y-2">
              <div className="font-mono-code text-caption font-bold text-magenta-deep uppercase">
                {playable.length} question{playable.length === 1 ? '' : 's'} ready to drill
                {due.length > playable.length ? ` (${due.length - playable.length} skipped)` : ''}
              </div>
              {dueTopics.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {dueTopics.map(({ topic, count: topicCount }) => (
                    <span
                      key={topic}
                      className="inline-flex items-center gap-1 font-mono-code text-caption px-2 py-0.5 bg-white border border-magenta text-ink font-bold"
                    >
                      {topic}
                      <span className="text-magenta-deep">×{topicCount}</span>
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
                className={field}
              />
            </div>
          </div>
        )}

        <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={startDrill}
            disabled={playable.length === 0 || starting}
            className="px-5 py-2 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack active:shadow-press active:translate-x-[1px] active:translate-y-[1px] disabled:opacity-50 font-mono-code text-xs font-bold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {playable.length === 0 ? 'Nothing to drill' : 'Start drill'}
          </button>
        </div>
      </div>
    </div>
  );
};
