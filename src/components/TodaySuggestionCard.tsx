import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarClock, Play, RefreshCw, Sparkles, Target } from 'lucide-react';
import { db } from '../db/database';
import { pickTodaySuggestion, type TodaySuggestion } from '../lib/progress';

/**
 * "Suggested next step" for the home page — one honest recommendation derived from the
 * student's own data (upcoming exam, due retries, weakest topic, or an untried bank).
 * Renders nothing when there is nothing worth suggesting, so it never invents busywork.
 */
export const TodaySuggestionCard: React.FC = () => {
  const navigate = useNavigate();

  const suggestion = useLiveQuery<TodaySuggestion | null>(async () => {
    const banks = await db.questionBanks.toArray();
    if (banks.length === 0) return null;
    const [questions, sessions, reviewItems] = await Promise.all([
      db.questions.toArray(),
      db.examSessions.filter((s) => s.status === 'completed').toArray(),
      db.reviewItems.toArray()
    ]);
    const questionsByBank = new Map<string, typeof questions>();
    const sessionsByBank = new Map<string, typeof sessions>();
    for (const bank of banks) {
      questionsByBank.set(
        bank.id,
        questions.filter((q) => q.bankId === bank.id)
      );
      sessionsByBank.set(
        bank.id,
        sessions.filter((s) => s.bankId === bank.id)
      );
    }
    return pickTodaySuggestion({
      banks,
      questionsByBank,
      sessionsByBank,
      reviewItems,
      now: Date.now()
    });
  }, []);

  if (!suggestion || suggestion.kind === 'all_clear') return null;

  const headerLabel = 'Suggested next step';
  let body: React.ReactNode = null;
  let cta: { label: string; icon: React.ReactNode; onClick: () => void } | null = null;

  switch (suggestion.kind) {
    case 'exam_countdown':
      body = (
        <div className="min-w-0">
          <div className="font-serif-exam font-bold text-sm sm:text-base text-[#18181B] truncate">
            {suggestion.bankTitle}
          </div>
          <div className="font-mono-code text-xs text-[#52525B] mt-0.5">
            {suggestion.daysLeft === 0
              ? 'Your exam is today — a quick mock now is the best warm-up.'
              : `Your exam is in ${suggestion.daysLeft} day${suggestion.daysLeft === 1 ? '' : 's'} — sit a mock while there is still time to revise.`}
          </div>
        </div>
      );
      cta = {
        label: 'Open bank',
        icon: <CalendarClock className="w-4 h-4" />,
        onClick: () => navigate(`/banks/${suggestion.bankId}`)
      };
      break;
    case 'review_due':
      body = (
        <div className="min-w-0">
          <div className="font-serif-exam font-bold text-sm sm:text-base text-[#18181B] truncate">
            {suggestion.dueCount} question{suggestion.dueCount === 1 ? '' : 's'} ready for retry
          </div>
          <div className="font-mono-code text-xs text-[#52525B] mt-0.5 truncate">
            {suggestion.bankTitle}
          </div>
        </div>
      );
      cta = {
        label: 'Start review drill',
        icon: <RefreshCw className="w-4 h-4" />,
        onClick: () => navigate(`/banks/${suggestion.bankId}/review`)
      };
      break;
    case 'weak_topic':
      body = (
        <div className="min-w-0">
          <div className="font-serif-exam font-bold text-sm sm:text-base text-[#18181B] truncate">
            Weakest topic: {suggestion.topic}
          </div>
          <div className="font-mono-code text-xs text-[#52525B] mt-0.5">
            {Math.round(suggestion.accuracy * 100)}% correct so far — {suggestion.bankTitle}
          </div>
        </div>
      );
      cta = {
        label: 'Drill this topic',
        icon: <Target className="w-4 h-4" />,
        onClick: () =>
          navigate(
            `/banks/${suggestion.bankId}/setup?topics=${encodeURIComponent(suggestion.topic)}`
          )
      };
      break;
    case 'first_exam':
      body = (
        <div className="min-w-0">
          <div className="font-serif-exam font-bold text-sm sm:text-base text-[#18181B] truncate">
            {suggestion.bankTitle}
          </div>
          <div className="font-mono-code text-xs text-[#52525B] mt-0.5">
            You haven&apos;t sat a mock from this bank yet.
          </div>
        </div>
      );
      cta = {
        label: 'Take an exam',
        icon: <Play className="w-4 h-4" />,
        onClick: () => navigate(`/banks/${suggestion.bankId}/setup`)
      };
      break;
  }

  return (
    <section aria-label="Suggested next step" className="bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] text-left">
      <div className="px-4 py-2 bg-[#FDF2F8] border-b border-[#BE185D]/40 flex items-center justify-between gap-2">
        <span className="font-mono-code text-xs font-bold text-[#9D174D] uppercase tracking-wide inline-flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5" />
          {headerLabel}
        </span>
      </div>
      <div className="px-4 py-3.5 space-y-3">
        {body}
        {cta && (
          <button
            type="button"
            onClick={cta.onClick}
            className="px-4 py-2 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer transition-all w-full sm:w-auto justify-center"
          >
            {cta.icon}
            {cta.label}
          </button>
        )}
      </div>
    </section>
  );
};
