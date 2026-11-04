/**
 * Progress & readiness aggregation.
 *
 * Everything here is derived from data the app already stores — completed exam sessions
 * (with per-item grades), per-question attempt stats and the review queue — so the whole
 * module is pure, offline, and free. "Readiness" is stated factually (attempts, recent
 * average, trend): no invented pseudo-scientific readiness percentage, per the product's
 * honest-stakes principle.
 */

import type {
  ExamSessionRecord,
  QuestionBankRecord,
  QuestionRecord,
  ReviewItemRecord
} from '../db/database';
import { DAY_MS, dueReviewItems } from './reviewQueue';
import { summarizeMastery } from './mastery';
import { sessionScoreParts } from './examScoring';

export interface ScorePoint {
  sessionId: string;
  completedAt: number;
  score: number;
  total: number;
  /** 0..1 */
  pct: number;
  mode: 'timed' | 'practice';
  strategy: string;
}

/**
 * Completed mock attempts, oldest first — the shape the sparkline and readiness math consume.
 *
 * Review drills are built only from questions the student already missed, so their scores are
 * structurally lower and would read as "Slipping" even while the student is improving. They are
 * excluded here; they still appear in the attempt list elsewhere.
 */
export function buildScoreHistory(sessions: ExamSessionRecord[]): ScorePoint[] {
  return sessions
    .filter((s) => s.status === 'completed' && s.selectionStrategy !== 'review')
    .sort((a, b) => (a.completedAt ?? a.startedAt) - (b.completedAt ?? b.startedAt))
    .map((s) => {
      const parts = sessionScoreParts(s);
      return {
        sessionId: s.id,
        completedAt: s.completedAt ?? s.startedAt,
        score: parts.earned,
        total: parts.max,
        pct: parts.pct,
        mode: s.mode,
        strategy: s.selectionStrategy
      };
    });
}

export type TrendDirection = 'up' | 'down' | 'flat';

export interface ReadinessSummary {
  attempts: number;
  /** Average score over the most recent window of attempts, 0..1, or null with no attempts. */
  recentAvgPct: number | null;
  /** recentAvg minus the average of the window before it, in percentage points (0..1 scale). */
  trendDeltaPct: number | null;
  trend: TrendDirection;
  lastAttemptAt: number | null;
}

/** Attempts per trend window. */
export const READINESS_WINDOW = 5;
/** Minimum change (in 0..1 scale) before a trend is called up or down rather than flat. */
export const TREND_THRESHOLD = 0.03;

export function computeReadiness(sessions: ExamSessionRecord[]): ReadinessSummary {
  const history = buildScoreHistory(sessions);
  if (history.length === 0) {
    return {
      attempts: 0,
      recentAvgPct: null,
      trendDeltaPct: null,
      trend: 'flat',
      lastAttemptAt: null
    };
  }

  const avg = (points: ScorePoint[]) =>
    points.reduce((sum, p) => sum + p.pct, 0) / Math.max(points.length, 1);

  const recent = history.slice(-READINESS_WINDOW);
  const previous = history.slice(0, -READINESS_WINDOW).slice(-READINESS_WINDOW);
  const recentAvgPct = avg(recent);
  const trendDeltaPct = previous.length > 0 ? recentAvgPct - avg(previous) : null;

  const trend: TrendDirection =
    trendDeltaPct === null || Math.abs(trendDeltaPct) < TREND_THRESHOLD
      ? 'flat'
      : trendDeltaPct > 0
        ? 'up'
        : 'down';

  return {
    attempts: history.length,
    recentAvgPct,
    trendDeltaPct,
    trend,
    lastAttemptAt: history[history.length - 1].completedAt
  };
}

export interface ExamCountdown {
  /** Whole days until the exam; 0 means today. */
  daysLeft: number;
  state: 'upcoming' | 'today' | 'past';
}

/** Date-only countdown: an exam stored at local midnight reads naturally all day. */
export function examCountdown(examDate: number, now: number): ExamCountdown {
  const daysLeft = Math.ceil((examDate - now) / DAY_MS);
  if (daysLeft > 0) return { daysLeft, state: 'upcoming' };
  if (daysLeft === 0) return { daysLeft: 0, state: 'today' };
  return { daysLeft, state: 'past' };
}

/** A weakest topic only earns a suggestion when it is genuinely behind, not merely first alphabetically. */
export const WEAK_TOPIC_PCT = 0.75;
/** Exams within this many days count as "soon" and outrank every other suggestion. */
export const EXAM_SOON_DAYS = 14;

export type TodaySuggestion =
  | {
      kind: 'exam_countdown';
      bankId: string;
      bankTitle: string;
      examDate: number;
      daysLeft: number;
    }
  | { kind: 'review_due'; bankId: string; bankTitle: string; dueCount: number }
  | {
      kind: 'weak_topic';
      bankId: string;
      bankTitle: string;
      topic: string;
      /** 0..1 */
      accuracy: number;
    }
  | { kind: 'first_exam'; bankId: string; bankTitle: string }
  | { kind: 'all_clear' };

export interface TodaySuggestionInput {
  banks: QuestionBankRecord[];
  questionsByBank: Map<string, QuestionRecord[]>;
  sessionsByBank: Map<string, ExamSessionRecord[]>;
  reviewItems: ReviewItemRecord[];
  now: number;
}

/**
 * One honest, actionable suggestion for "what should I do today".
 *
 * Priority: a real exam deadline first, then due retries, then the weakest topic of the
 * most recently practised bank, then a bank never sat, then silence (all_clear hides the
 * card instead of inventing busywork).
 */
export function pickTodaySuggestion(input: TodaySuggestionInput): TodaySuggestion {
  const { banks, questionsByBank, sessionsByBank, reviewItems, now } = input;
  if (banks.length === 0) return { kind: 'all_clear' };

  const upcoming = banks
    .filter((b) => typeof b.examDate === 'number')
    .map((b) => ({ bank: b, countdown: examCountdown(b.examDate as number, now) }))
    .filter(({ countdown }) => countdown.state !== 'past' && countdown.daysLeft <= EXAM_SOON_DAYS)
    .sort((a, b) => a.countdown.daysLeft - b.countdown.daysLeft)[0];
  if (upcoming) {
    return {
      kind: 'exam_countdown',
      bankId: upcoming.bank.id,
      bankTitle: upcoming.bank.title,
      examDate: upcoming.bank.examDate as number,
      daysLeft: upcoming.countdown.daysLeft
    };
  }

  const dueByBank = new Map<string, number>();
  for (const entry of dueReviewItems(reviewItems, now)) {
    dueByBank.set(entry.bankId, (dueByBank.get(entry.bankId) ?? 0) + 1);
  }
  const topDue = [...dueByBank.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topDue && topDue[1] > 0) {
    const bank = banks.find((b) => b.id === topDue[0]);
    if (bank) {
      return {
        kind: 'review_due',
        bankId: bank.id,
        bankTitle: bank.title,
        dueCount: topDue[1]
      };
    }
  }

  const lastCompleted = (bankId: string) =>
    Math.max(
      0,
      ...(sessionsByBank.get(bankId) ?? [])
        .filter((s) => s.status === 'completed')
        .map((s) => s.completedAt ?? s.startedAt)
    );

  const practised = banks
    .filter((bank) => lastCompleted(bank.id) > 0)
    .sort((a, b) => lastCompleted(b.id) - lastCompleted(a.id));

  for (const bank of practised) {
    const mastery = summarizeMastery(questionsByBank.get(bank.id) ?? []);
    const weakest = mastery.topics
      .filter((t) => t.seen > 0 && t.accuracy !== null && t.accuracy < WEAK_TOPIC_PCT)
      .sort((a, b) => (a.accuracy ?? 1) - (b.accuracy ?? 1))[0];
    if (weakest) {
      return {
        kind: 'weak_topic',
        bankId: bank.id,
        bankTitle: bank.title,
        topic: weakest.topic,
        accuracy: weakest.accuracy as number
      };
    }
  }

  const fresh = banks.find(
    (bank) => !(sessionsByBank.get(bank.id) ?? []).some((s) => s.status === 'completed')
  );
  if (fresh) return { kind: 'first_exam', bankId: fresh.id, bankTitle: fresh.title };

  return { kind: 'all_clear' };
}
