import React, { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarClock, Minus, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { db } from '../db/database';
import type { ExamSessionRecord, QuestionBankRecord, QuestionRecord } from '../db/database';
import {
  buildScoreHistory,
  computeReadiness,
  examCountdown,
  type ScorePoint
} from '../lib/progress';
import { summarizeMastery } from '../lib/mastery';
import { dueReviewItems } from '../lib/reviewQueue';
import { EmptyNote } from './ui';
import { LearnerMemoryCard } from './LearnerMemoryCard';

interface BankProgressPanelProps {
  bank: QuestionBankRecord;
  questions: QuestionRecord[];
  /** Completed sessions for this bank, newest first (BankView's state is already both). */
  sessions: ExamSessionRecord[];
  onDrillReview: () => void;
  onDrillTopic: (topic: string) => void;
}

const TrendIcon: React.FC<{ dir: 'up' | 'down' | 'flat' }> = ({ dir }) =>
  dir === 'up' ? (
    <TrendingUp className="w-3.5 h-3.5 text-emerald" aria-label="improving" />
  ) : dir === 'down' ? (
    <TrendingDown className="w-3.5 h-3.5 text-amber" aria-label="slipping" />
  ) : (
    <Minus className="w-3.5 h-3.5 text-muted" aria-label="steady" />
  );

/** Inline SVG sparkline of score history — no chart dependency, prints well, dark-mode safe. */
export function ScoreSparkline({ points }: { points: ScorePoint[] }) {
  const w = 320;
  const h = 56;
  if (points.length === 0) return null;
  const x = (i: number) => (points.length === 1 ? w / 2 : 4 + (i / (points.length - 1)) * (w - 8));
  const y = (p: number) => h - 6 - p * (h - 12);
  const line = points.map((p, i) => `${x(i).toFixed(1)},${y(p.pct).toFixed(1)}`).join(' ');

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full h-14"
      role="img"
      aria-label={`Score history across ${points.length} attempts`}
      preserveAspectRatio="none"
    >
      <line
        x1="0"
        y1={y(0.5)}
        x2={w}
        y2={y(0.5)}
        strokeWidth="1"
        strokeDasharray="4 4"
        className="stroke-hairline"
      />
      {points.length > 1 && (
        <polyline
          points={line}
          fill="none"
          strokeWidth="2"
          strokeLinejoin="round"
          className="stroke-magenta"
        />
      )}
      {points.map((p, i) => (
        <circle
          key={p.sessionId}
          cx={x(i)}
          cy={y(p.pct)}
          r="3"
          className={i === points.length - 1 ? 'fill-magenta' : 'fill-ink'}
        />
      ))}
    </svg>
  );
}

/**
 * Per-bank progress: readiness facts, the score sparkline, topic mastery and the due
 * review drill. Renders nothing while there is nothing factual to show yet (no attempts
 * and no exam date) so a fresh bank stays uncluttered.
 */
export const BankProgressPanel: React.FC<BankProgressPanelProps> = ({
  bank,
  questions,
  sessions,
  onDrillReview,
  onDrillTopic
}) => {
  const [now] = React.useState(() => Date.now());
  const reviewItems = useLiveQuery(() => db.reviewItems.toArray(), [], []);
  const dueCount = dueReviewItems(reviewItems, now, bank.id).length;
  const memoryRecord = useLiveQuery(() => db.learnerMemory.get(bank.id), [bank.id]);

  const history = useMemo(() => buildScoreHistory(sessions), [sessions]);
  const readiness = useMemo(() => computeReadiness(sessions), [sessions]);
  const mastery = useMemo(() => summarizeMastery(questions), [questions]);

  const countdown = bank.examDate !== undefined ? examCountdown(bank.examDate, now) : null;

  // Nothing factual to show yet — do not dress an empty state as a dashboard.
  const hasMemory =
    Boolean(memoryRecord?.summary) || (memoryRecord?.misconceptions.length ?? 0) > 0;
  if (history.length === 0 && countdown === null && dueCount === 0 && !hasMemory) return null;

  const topTopics = [...mastery.topics].sort((a, b) => b.total - a.total).slice(0, 6);

  const drillableTopics = mastery.topics
    .filter((t) => t.seen > 0 && t.accuracy !== null && t.accuracy < 1)
    .sort((a, b) => (a.accuracy ?? 1) - (b.accuracy ?? 1))
    .slice(0, 3);

  return (
    <section
      aria-label="Progress and readiness"
      className="bg-white border-2 border-ink shadow-lift"
    >
      <div className="px-5 py-3.5 bg-ink border-b border-ink flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono-code text-xs font-bold text-booklet uppercase tracking-wide">
          Progress &amp; readiness
        </span>
        {countdown && countdown.state !== 'past' && (
          <span
            className={`font-mono-code text-xs font-bold px-2 py-0.5 inline-flex items-center gap-1 ${
              countdown.state === 'today'
                ? 'bg-magenta text-white'
                : 'bg-white text-ink border border-ink'
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            {countdown.state === 'today'
              ? 'Exam today'
              : `Exam in ${countdown.daysLeft} day${countdown.daysLeft === 1 ? '' : 's'}`}
          </span>
        )}
      </div>

      <div className="p-4 sm:p-5 space-y-5">
        {history.length > 0 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono-code text-xs font-bold text-muted uppercase">
                {readiness.attempts} attempt{readiness.attempts === 1 ? '' : 's'} · recent avg{' '}
                {Math.round((readiness.recentAvgPct ?? 0) * 100)}%
              </span>
              <span className="font-mono-code text-xs font-bold text-muted inline-flex items-center gap-1">
                <TrendIcon dir={readiness.trend} />
                {readiness.trend === 'up'
                  ? 'Improving'
                  : readiness.trend === 'down'
                    ? 'Slipping'
                    : 'Steady'}
                {readiness.trendDeltaPct !== null &&
                  ` (${readiness.trendDeltaPct >= 0 ? '+' : ''}${Math.round(readiness.trendDeltaPct * 100)} pts)`}
              </span>
            </div>
            <ScoreSparkline points={history} />
          </div>
        ) : (
          <EmptyNote>No attempts yet.</EmptyNote>
        )}

        {dueCount > 0 && (
          <div className="p-3 bg-magenta-tint border border-magenta/40 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-mono-code font-bold text-magenta">
              {dueCount} due for review
            </span>
            <button
              type="button"
              onClick={onDrillReview}
              className="min-h-11 sm:min-h-0 px-3 py-1.5 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack press-tack text-white font-mono-code text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Start drill
            </button>
          </div>
        )}

        {hasMemory && <LearnerMemoryCard bank={bank} />}

        {topTopics.length > 0 && (
          <div className="space-y-2">
            <span className="font-mono-code text-xs font-bold text-muted uppercase">
              Topic mastery
            </span>
            <div className="space-y-1.5">
              {topTopics.map((t) => {
                const pct = t.accuracy === null ? null : Math.round(t.accuracy * 100);
                return (
                  <div key={t.topic} className="flex items-center gap-2.5 text-xs">
                    <span
                      className="w-40 sm:w-56 shrink-0 truncate font-semibold text-ink"
                      title={t.topic}
                    >
                      {t.topic}
                    </span>
                    <div className="flex-1 h-2.5 bg-booklet border border-hairline relative overflow-hidden">
                      {pct !== null && (
                        <div
                          className={`absolute inset-y-0 left-0 ${pct < 50 ? 'bg-amber' : 'bg-emerald'}`}
                          style={{ width: `${pct}%` }}
                        />
                      )}
                    </div>
                    <span className="w-20 text-right font-mono-code text-caption text-muted tabular-nums shrink-0">
                      {pct === null ? 'untried' : `${pct}% · ${t.correct}/${t.seen}`}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {drillableTopics.length > 0 && (
          <div className="space-y-2">
            <span className="font-mono-code text-xs font-bold text-muted uppercase">
              Weak topics
            </span>
            <div className="flex flex-wrap gap-2">
              {drillableTopics.map((t) => (
                <button
                  key={t.topic}
                  type="button"
                  onClick={() => onDrillTopic(t.topic)}
                  className="px-2.5 py-1 bg-white border border-ink shadow-tack press-tack font-mono-code text-caption font-bold text-ink hover:bg-magenta-tint cursor-pointer inline-flex items-center gap-1.5"
                >
                  {t.topic}
                  <span className="text-amber">{Math.round((t.accuracy ?? 0) * 100)}%</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
