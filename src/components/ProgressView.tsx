import React, { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, CalendarClock, FolderOpen, Play, Plus, RefreshCw } from 'lucide-react';
import { db, type QuestionBankRecord } from '../db/database';
import {
  buildScoreHistory,
  computeReadiness,
  examCountdown,
  type ReadinessSummary,
  type ScorePoint
} from '../lib/progress';
import { summarizeMastery, type TopicMastery } from '../lib/mastery';
import { scriptAttrs } from '../lib/lang';
import { Button, EmptyNote, LogoLoader } from './ui';
import { ScoreSparkline } from './BankProgressPanel';
import { ErrorCard } from './ErrorBoundary';

interface ProgressViewProps {
  onBack: () => void;
  onCreate: () => void;
  onOpenBank: (bankId: string) => void;
  /** Opens exam setup for a bank (the "no attempts yet" cards). */
  onTakeExam: (bankId: string) => void;
  onDrillReview: (bankId: string) => void;
  onDrillTopic: (bankId: string, topic: string) => void;
}

/** One bank's card, computed inside the query so the raw rows are not kept in memory. */
interface BankProgress {
  bank: QuestionBankRecord;
  scoreHistory: ScorePoint[];
  readiness: ReadinessSummary;
  topics: TopicMastery[];
  dueCount: number;
}

type ProgressData = { banks: BankProgress[] } | { error: string };

/**
 * The all-banks progress view: one readiness card per bank plus the weakest topics across
 * the whole library. Purely derived from locally stored attempts — no AI, no network.
 */
export const ProgressView: React.FC<ProgressViewProps> = ({
  onBack,
  onCreate,
  onOpenBank,
  onTakeExam,
  onDrillReview,
  onDrillTopic
}) => {
  const [now] = React.useState(() => Date.now());
  /** Bumped by "Try again" so the query runs again after a failed read. */
  const [attempt, setAttempt] = useState(0);

  // Read per bank, and keep only the summaries: this used to load every question, paper and
  // review entry of every bank into memory and then filter them once per bank.
  const data = useLiveQuery<ProgressData>(async () => {
    try {
      const [banks, dueEntries] = await Promise.all([
        db.questionBanks.toArray(),
        db.reviewItems.where('dueAt').belowOrEqual(now).toArray()
      ]);
      const dueByBank = new Map<string, number>();
      for (const entry of dueEntries) {
        dueByBank.set(entry.bankId, (dueByBank.get(entry.bankId) ?? 0) + 1);
      }
      const perBank = await Promise.all(
        banks.map(async (bank): Promise<BankProgress> => {
          const [questions, sessions] = await Promise.all([
            db.questions.where('bankId').equals(bank.id).toArray(),
            db.examSessions
              .where('bankId')
              .equals(bank.id)
              .filter((s) => s.status === 'completed')
              .toArray()
          ]);
          return {
            bank,
            scoreHistory: buildScoreHistory(sessions),
            readiness: computeReadiness(sessions),
            topics: summarizeMastery(questions).topics,
            dueCount: dueByBank.get(bank.id) ?? 0
          };
        })
      );
      return { banks: perBank };
    } catch (err) {
      // A failed read used to leave the loader up forever.
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [now, attempt]);

  const perBank = useMemo(() => (data && 'banks' in data ? data.banks : []), [data]);

  const weakestAcrossBanks = useMemo(
    () =>
      perBank
        .flatMap((entry) =>
          entry.topics
            .filter((t) => t.seen > 0 && t.accuracy !== null && t.accuracy < 1)
            .map((t) => ({ bank: entry.bank, topic: t.topic, accuracy: t.accuracy as number }))
        )
        .sort((a, b) => a.accuracy - b.accuracy)
        .slice(0, 6),
    [perBank]
  );

  if (data && 'error' in data) {
    return (
      <ErrorCard
        title="Your progress could not be loaded"
        description="Nothing has been deleted. Try again, or go back to your banks."
        detail={data.error}
        retryLabel="Try again"
        onRetry={() => setAttempt((n) => n + 1)}
        onBack={onBack}
      />
    );
  }
  if (!data) return <LogoLoader label="Loading progress" />;

  const totalAttempts = perBank.reduce((sum, e) => sum + e.readiness.attempts, 0);
  const totalDue = perBank.reduce((sum, e) => sum + e.dueCount, 0);

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-11 text-sm text-pencil hover:text-ink inline-flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> All banks
        </button>
      </div>

      <div>
        <h1 className="font-serif-exam text-xl sm:text-2xl font-bold">Progress &amp; readiness</h1>
        <p className="text-sm text-muted mt-1">
          {perBank.length} bank{perBank.length === 1 ? '' : 's'} · {totalAttempts} completed attempt
          {totalAttempts === 1 ? '' : 's'}
          {totalDue > 0 && ` · ${totalDue} question${totalDue === 1 ? '' : 's'} due for review`}
        </p>
      </div>

      {perBank.length === 0 ? (
        <div className="bg-sheet border-2 border-ink shadow-lift p-5 space-y-3">
          <EmptyNote>No question banks yet.</EmptyNote>
          <Button
            variant="primary"
            size="lg"
            leftIcon={<Plus className="w-4 h-4" />}
            onClick={onCreate}
            className="w-full sm:w-auto min-h-11 font-sans"
          >
            Create question bank
          </Button>
        </div>
      ) : (
        <>
          {weakestAcrossBanks.length > 0 && (
            <section className="space-y-2" aria-label="Weakest topics across all banks">
              <h2 className="font-bold text-sm">Weakest topics: tap one to practise it</h2>
              <div className="flex flex-wrap gap-2">
                {weakestAcrossBanks.map(({ bank, topic, accuracy }) => (
                  <button
                    key={`${bank.id}:${topic}`}
                    type="button"
                    onClick={() => onDrillTopic(bank.id, topic)}
                    className="min-h-8 max-w-full px-2.5 py-1.5 bg-sheet border border-ink shadow-tack press-tack text-xs sm:text-sm font-bold text-ink text-left hover:bg-magenta-tint cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {/* Which bank the topic is from, as plain muted text. */}
                    <span className="font-mono-code text-xs font-normal text-muted shrink-0">
                      {bank.code}
                    </span>
                    <span {...scriptAttrs(topic)} className="min-w-0 break-words">
                      {topic}
                    </span>
                    <span className="text-amber tabular-nums shrink-0">
                      {Math.round(accuracy * 100)}%
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <ul className="space-y-4">
            {perBank.map((entry) => {
              const countdown =
                entry.bank.examDate !== undefined ? examCountdown(entry.bank.examDate, now) : null;
              return (
                <li key={entry.bank.id}>
                  <div className="bg-sheet border-2 border-ink shadow-lift">
                    <div className="px-4 py-3 flex flex-wrap items-start justify-between gap-2 border-b border-hairline">
                      <h2 className="min-w-0 flex-1 break-words">
                        <span className="font-mono-code text-xs font-bold text-muted mr-2">
                          {entry.bank.code}
                        </span>
                        <span
                          {...scriptAttrs(entry.bank.title)}
                          className="font-serif-exam font-bold text-sm sm:text-base"
                        >
                          {entry.bank.title}
                        </span>
                      </h2>
                      {countdown && countdown.state !== 'past' && (
                        <span
                          className={`font-mono-code text-xs font-bold px-2 py-0.5 inline-flex items-center gap-1 shrink-0 ${
                            countdown.state === 'today'
                              ? 'bg-magenta text-sheet'
                              : 'bg-booklet border border-ink text-ink'
                          }`}
                        >
                          <CalendarClock className="w-3.5 h-3.5" aria-hidden />
                          {countdown.state === 'today'
                            ? 'Exam today'
                            : `Exam in ${countdown.daysLeft} day${countdown.daysLeft === 1 ? '' : 's'}`}
                        </span>
                      )}
                    </div>
                    <div className="p-4 space-y-3">
                      {entry.readiness.attempts > 0 ? (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-pencil tabular-nums">
                            <span>
                              {entry.readiness.attempts} attempt
                              {entry.readiness.attempts === 1 ? '' : 's'} · recent average{' '}
                              {Math.round((entry.readiness.recentAvgPct ?? 0) * 100)}%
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
                        <EmptyNote>No attempts yet.</EmptyNote>
                      )}
                      {/* Visible actions: on a phone the title's hover underline was the only
                          sign the card could be opened. All secondary: this page has no single
                          main action, and a magenta button per bank would compete. */}
                      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 pt-1">
                        {entry.readiness.attempts === 0 && (
                          <Button
                            variant="secondary"
                            size="md"
                            leftIcon={<Play className="w-3.5 h-3.5" />}
                            onClick={() => onTakeExam(entry.bank.id)}
                            className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                          >
                            Take an exam
                          </Button>
                        )}
                        {entry.dueCount > 0 && (
                          <Button
                            variant="secondary"
                            size="md"
                            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                            onClick={() => onDrillReview(entry.bank.id)}
                            className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                          >
                            Review {entry.dueCount} due question{entry.dueCount === 1 ? '' : 's'}
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="md"
                          leftIcon={<FolderOpen className="w-3.5 h-3.5" />}
                          onClick={() => onOpenBank(entry.bank.id)}
                          className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                        >
                          Open bank
                        </Button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
};
