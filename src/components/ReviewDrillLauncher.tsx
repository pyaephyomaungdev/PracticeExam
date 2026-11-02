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
  REVIEW_GRADUATION_INTERVAL_DAYS,
  buildDrillItems,
  dueReviewItems,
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
  const [now] = useState(() => Date.now());

  const reviewItems = useLiveQuery(
    () => db.reviewItems.where('bankId').equals(bank.id).toArray(),
    [bank.id],
    []
  );

  useEffect(() => {
    db.questions.where('bankId').equals(bank.id).toArray().then(setQuestions);
  }, [bank.id]);

  const due = useMemo(
    () => dueReviewItems(reviewItems, now, bank.id),
    [reviewItems, now, bank.id]
  );
  const dueTopics = useMemo(
    () => (questions ? groupDueByTopic(due, questions, now) : []),
    [due, questions, now]
  );

  const startDrill = async () => {
    if (!questions || due.length === 0 || starting) return;
    setStarting(true);
    try {
      const items = buildDrillItems(questions, reviewItems, now, count);
      if (items.length === 0) return;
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

  const field = 'w-full px-3 py-2.5 bg-white border border-[#18181B]';
  const label = 'block text-sm font-bold mb-2';

  return (
    <div className="max-w-lg mx-auto space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="px-3 py-1.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold text-[#18181B] hover:bg-[#FDF2F8] inline-flex items-center gap-1.5 cursor-pointer transition-all"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back
      </button>

      <div className="bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B]">
        <div className="px-5 py-3.5 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </span>
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">Review drill</h1>
          </div>
          <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-[#BE185D] text-white shrink-0">
            {bank.code}
          </span>
        </div>

        {due.length === 0 ? (
          <div className="p-5 space-y-3">
            <p className="text-sm font-semibold text-[#3F3F46] break-words">{bank.title}</p>
            <div className="p-3 bg-[#F4F4F6] border border-[#D4D4D8]">
              <p className="text-sm font-bold text-[#18181B]">Nothing due for review.</p>
              <p className="text-sm text-[#52525B] mt-1.5 leading-relaxed">
                Questions you miss come back tomorrow, then at expanding intervals tuned to how
                well you know them (SM-2 spacing). Take an exam and anything you miss will be
                waiting here.
              </p>
            </div>
          </div>
        ) : (
          <div className="p-5 space-y-5">
            <p className="text-sm font-semibold text-[#3F3F46] break-words">{bank.title}</p>

            <div className="p-3 bg-[#FDF2F8] border border-[#BE185D]/40 space-y-2">
              <div className="font-mono-code text-[11px] font-bold text-[#9D174D] uppercase">
                {due.length} question{due.length === 1 ? '' : 's'} due for retry
              </div>
              {dueTopics.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {dueTopics.map(({ topic, count: topicCount }) => (
                    <span
                      key={topic}
                      className="inline-flex items-center gap-1 font-mono-code text-[11px] px-2 py-0.5 bg-white border border-[#BE185D] text-[#18181B] font-bold"
                    >
                      {topic}
                      <span className="text-[#9D174D]">×{topicCount}</span>
                    </span>
                  ))}
                </div>
              )}
              <p className="font-mono-code text-[11px] text-[#52525B]">
                Most overdue first. Each correct answer pushes the next retry further out;
                miss it and it comes back tomorrow. Once the spacing passes{' '}
                {REVIEW_GRADUATION_INTERVAL_DAYS} days it graduates out of the queue.
              </p>
            </div>

            <div>
              <label htmlFor="drill-count" className={label}>
                Questions in this drill
              </label>
              <input
                id="drill-count"
                type="number"
                min={1}
                max={due.length}
                value={Math.min(count, due.length)}
                onChange={(e) =>
                  setCount(Math.min(Math.max(1, Number(e.target.value)), due.length))
                }
                className={field}
              />
              <p className="font-mono-code text-xs text-[#52525B] mt-1.5">
                Practice mode — no timer, worked solutions shown as you go.
              </p>
            </div>
          </div>
        )}

        <div className="px-5 py-3.5 bg-[#E4E4E7] border-t border-[#D4D4D8] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={startDrill}
            disabled={due.length === 0 || starting}
            className="px-5 py-2 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] disabled:opacity-50 font-mono-code text-xs font-bold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition-all"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            {due.length === 0 ? 'Nothing to drill' : 'Start drill'}
          </button>
        </div>
      </div>
    </div>
  );
};
