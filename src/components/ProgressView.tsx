import React, { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, CalendarClock, RefreshCw } from 'lucide-react';
import { db } from '../db/database';
import {
  buildScoreHistory,
  computeReadiness,
  examCountdown
} from '../lib/progress';
import { summarizeMastery } from '../lib/mastery';
import { dueReviewItems } from '../lib/reviewQueue';
import { LogoLoader } from './ui';
import { ScoreSparkline } from './BankProgressPanel';

interface ProgressViewProps {
  onBack: () => void;
  onOpenBank: (bankId: string) => void;
  onDrillReview: (bankId: string) => void;
  onDrillTopic: (bankId: string, topic: string) => void;
}

/**
 * The all-banks progress view: one readiness card per bank plus the weakest topics across
 * the whole library. Purely derived from locally stored attempts — no AI, no network.
 */
export const ProgressView: React.FC<ProgressViewProps> = ({
  onBack,
  onOpenBank,
  onDrillReview,
  onDrillTopic
}) => {
  const [now] = React.useState(() => Date.now());

  const data = useLiveQuery(async () => {
    const [banks, questions, sessions, reviewItems] = await Promise.all([
      db.questionBanks.toArray(),
      db.questions.toArray(),
      db.examSessions.filter((s) => s.status === 'completed').toArray(),
      db.reviewItems.toArray()
    ]);
    return { banks, questions, sessions, reviewItems };
  }, []);

  const perBank = useMemo(() => {
    if (!data) return [];
    return data.banks.map((bank) => {
      const bankQuestions = data.questions.filter((q) => q.bankId === bank.id);
      const bankSessions = data.sessions.filter((s) => s.bankId === bank.id);
      return {
        bank,
        scoreHistory: buildScoreHistory(bankSessions),
        readiness: computeReadiness(bankSessions),
        mastery: summarizeMastery(bankQuestions),
        dueCount: dueReviewItems(data.reviewItems, now, bank.id).length,
        countdown:
          bank.examDate !== undefined ? examCountdown(bank.examDate, now) : null
      };
    });
  }, [data, now]);

  const weakestAcrossBanks = useMemo(() => {
    if (!data) return [];
    return perBank
      .flatMap((entry) =>
        entry.mastery.topics
          .filter((t) => t.seen > 0 && t.accuracy !== null && t.accuracy < 1)
          .map((t) => ({ bank: entry.bank, topic: t.topic, accuracy: t.accuracy as number }))
      )
      .sort((a, b) => a.accuracy - b.accuracy)
      .slice(0, 6);
  }, [data, perBank]);

  if (!data) return <LogoLoader label="Loading progress" />;

  const totalAttempts = perBank.reduce((sum, e) => sum + e.readiness.attempts, 0);
  const totalDue = perBank.reduce((sum, e) => sum + e.dueCount, 0);

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="text-sm text-[#3F3F46] hover:text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> All banks
        </button>
      </div>

      <div>
        <h1 className="font-serif-exam text-xl sm:text-2xl font-bold">Progress &amp; readiness</h1>
        <p className="text-sm text-[#52525B] mt-1">
          {data.banks.length} bank{data.banks.length === 1 ? '' : 's'} · {totalAttempts} completed
          attempt{totalAttempts === 1 ? '' : 's'}
          {totalDue > 0 && ` · ${totalDue} question${totalDue === 1 ? '' : 's'} due for review`}
        </p>
      </div>

      {data.banks.length === 0 ? (
        <p className="text-sm text-[#52525B] bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] p-5">
          No question banks yet — create one and your progress will build up here.
        </p>
      ) : (
        <>
          {weakestAcrossBanks.length > 0 && (
            <section className="space-y-2" aria-label="Weakest topics across all banks">
              <h2 className="font-bold text-sm">Weakest topics across your banks</h2>
              <div className="flex flex-wrap gap-2">
                {weakestAcrossBanks.map(({ bank, topic, accuracy }) => (
                  <button
                    key={`${bank.id}:${topic}`}
                    type="button"
                    onClick={() => onDrillTopic(bank.id, topic)}
                    className="px-2.5 py-1 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-[11px] font-bold text-[#18181B] hover:bg-[#FDF2F8] cursor-pointer transition-all inline-flex items-center gap-1.5"
                  >
                    <span className="text-[#52525B]">[{bank.code}]</span>
                    {topic}
                    <span className="text-[#B45309]">{Math.round(accuracy * 100)}%</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <ul className="space-y-4">
            {perBank.map((entry) => (
              <li key={entry.bank.id}>
                <div className="bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B]">
                  <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#D4D4D8]">
                    <button
                      type="button"
                      onClick={() => onOpenBank(entry.bank.id)}
                      className="min-w-0 text-left cursor-pointer group"
                    >
                      <span className="font-mono-code text-xs font-bold text-[#52525B] mr-2">
                        [{entry.bank.code}]
                      </span>
                      <span className="font-serif-exam font-bold text-sm sm:text-base group-hover:underline">
                        {entry.bank.title}
                      </span>
                    </button>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {entry.countdown && entry.countdown.state !== 'past' && (
                        <span
                          className={`font-mono-code text-[11px] font-bold px-2 py-0.5 inline-flex items-center gap-1 ${
                            entry.countdown.state === 'today'
                              ? 'bg-[#BE185D] text-white'
                              : 'bg-[#F4F4F6] border border-[#18181B] text-[#18181B]'
                          }`}
                        >
                          <CalendarClock className="w-3 h-3" />
                          {entry.countdown.state === 'today'
                            ? 'Exam today'
                            : `${entry.countdown.daysLeft}d`}
                        </span>
                      )}
                      {entry.dueCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onDrillReview(entry.bank.id)}
                          title="Start a review drill"
                          className="font-mono-code text-[11px] font-bold px-2 py-0.5 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] inline-flex items-center gap-1 cursor-pointer hover:bg-white transition-colors"
                        >
                          <RefreshCw className="w-3 h-3" /> {entry.dueCount} due
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="p-4 space-y-3">
                    {entry.readiness.attempts > 0 ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono-code text-xs font-bold text-[#52525B]">
                          <span>
                            {entry.readiness.attempts} attempt{entry.readiness.attempts === 1 ? '' : 's'} ·
                            recent avg {Math.round((entry.readiness.recentAvgPct ?? 0) * 100)}%
                          </span>
                          <span>
                            {entry.readiness.trend === 'up'
                              ? 'Improving'
                              : entry.readiness.trend === 'down'
                                ? 'Slipping'
                                : 'Steady'}
                          </span>
                        </div>
                        <ScoreSparkline points={entry.scoreHistory} />
                      </>
                    ) : (
                      <p className="text-xs text-[#52525B]">
                        No attempts yet — take your first mock to start tracking.
                      </p>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
};
