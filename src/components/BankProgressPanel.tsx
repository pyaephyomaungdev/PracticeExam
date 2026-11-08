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
import { scriptAttrs } from '../lib/lang';
import { Button, EmptyNote } from './ui';
import { LearnerMemoryCard } from './LearnerMemoryCard';

interface BankProgressPanelProps {
  bank: QuestionBankRecord;
  questions: QuestionRecord[];
  /** Completed sessions for this bank, newest first (BankView's state is already both). */
  sessions: ExamSessionRecord[];
  onDrillReview: () => void;
  onDrillTopic: (topic: string) => void;
}

// Ink, not emerald/amber: a trend is information, not a graded answer or a call to action. The
// word next to the icon carries the meaning.
const TrendIcon: React.FC<{ dir: 'up' | 'down' | 'flat' }> = ({ dir }) =>
  dir === 'up' ? (
    <TrendingUp className="w-3.5 h-3.5 text-ink" aria-hidden />
  ) : dir === 'down' ? (
    <TrendingDown className="w-3.5 h-3.5 text-ink" aria-hidden />
  ) : (
    <Minus className="w-3.5 h-3.5 text-muted" aria-hidden />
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
  // This bank's entries only (it used to read every bank's review queue to count one bank's).
  const dueCount = useLiveQuery(
    () =>
      db.reviewItems
        .where('bankId')
        .equals(bank.id)
        .filter((r) => r.dueAt <= now)
        .count()
        // A failed count hides the review row rather than taking the whole bank page down.
        .catch(() => 0),
    [bank.id, now],
    0
  );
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
        <h2 className="font-serif-exam text-base font-bold text-booklet">
          Progress &amp; readiness
        </h2>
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
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-pencil tabular-nums">
              <span>
                {readiness.attempts} attempt{readiness.attempts === 1 ? '' : 's'} · recent average{' '}
                {Math.round((readiness.recentAvgPct ?? 0) * 100)}%
              </span>
              <span className="inline-flex items-center gap-1">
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
          <div className="p-3 bg-booklet border border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm text-ink">
              Questions from your past exams come back here when they are due for another try.
            </p>
            {/* Secondary: "Take an exam" above is this page's one primary action. */}
            <Button
              variant="secondary"
              size="md"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={onDrillReview}
              className="w-full sm:w-auto min-h-11 sm:min-h-0 shrink-0 font-sans text-sm"
            >
              Review {dueCount} due question{dueCount === 1 ? '' : 's'}
            </Button>
          </div>
        )}

        {hasMemory && <LearnerMemoryCard bank={bank} />}

        {topTopics.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-ink">Topic mastery</h3>
            <div className="space-y-2.5 sm:space-y-1.5">
              {topTopics.map((t) => {
                const pct = t.accuracy === null ? null : Math.round(t.accuracy * 100);
                return (
                  // The whole topic is visible: on phones the name sits above its bar and
                  // wraps. A fixed-width truncated label cut Myanmar topics to a few letters
                  // and hid the rest in a hover-only title.
                  <div
                    key={t.topic}
                    className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2.5"
                  >
                    <span
                      {...scriptAttrs(t.topic)}
                      className="min-w-0 flex-1 break-words text-sm font-semibold text-ink"
                    >
                      {t.topic}
                    </span>
                    <div className="flex items-center gap-2.5 sm:w-72 sm:shrink-0">
                      <div
                        className="flex-1 h-2.5 bg-booklet border border-hairline relative overflow-hidden"
                        aria-hidden="true"
                      >
                        {pct !== null && (
                          <div
                            className={`absolute inset-y-0 left-0 ${pct < 50 ? 'bg-amber' : 'bg-emerald'}`}
                            style={{ width: `${pct}%` }}
                          />
                        )}
                      </div>
                      <span className="w-28 text-right font-mono-code text-xs text-muted tabular-nums shrink-0 whitespace-nowrap">
                        {pct === null ? 'Not tried yet' : `${pct}% · ${t.correct}/${t.seen}`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {drillableTopics.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-ink">Weak topics: tap one to practise it</h3>
            <div className="flex flex-wrap gap-2">
              {drillableTopics.map((t) => (
                <button
                  key={t.topic}
                  type="button"
                  onClick={() => onDrillTopic(t.topic)}
                  className="min-h-8 max-w-full px-2.5 py-1.5 bg-white border border-ink shadow-tack press-tack text-xs sm:text-sm font-bold text-ink text-left hover:bg-magenta-tint cursor-pointer inline-flex items-center gap-1.5"
                >
                  <span {...scriptAttrs(t.topic)} className="min-w-0 break-words">
                    {t.topic}
                  </span>
                  <span className="text-amber tabular-nums shrink-0">
                    {Math.round((t.accuracy ?? 0) * 100)}%
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
