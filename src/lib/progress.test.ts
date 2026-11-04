import { describe, expect, it } from 'vitest';
import type { ExamSessionRecord, QuestionBankRecord, QuestionRecord } from '../db/database';
import { DAY_MS } from './reviewQueue';
import {
  READINESS_WINDOW,
  buildScoreHistory,
  computeReadiness,
  examCountdown,
  pickTodaySuggestion
} from './progress';

const NOW = 1_700_000_000_000;
const DAY = DAY_MS;

function makeSession(
  score: number,
  completedAt: number,
  overrides: Partial<ExamSessionRecord> = {}
): ExamSessionRecord {
  return {
    id: `exam-${completedAt}`,
    bankId: 'bank1',
    bankTitle: 'Physics Final',
    mode: 'timed',
    selectionStrategy: 'random',
    timeLimitSec: 1800,
    elapsedSec: 1200,
    startedAt: completedAt - 1200_000,
    completedAt,
    status: 'completed',
    score,
    totalQuestions: 10,
    items: [],
    ...overrides
  };
}

function makeQuestion(overrides: Partial<QuestionRecord> = {}): QuestionRecord {
  return {
    id: 'q1',
    bankId: 'bank1',
    serialCode: 'Q1',
    type: 'mcq_single',
    topic: 'Kinematics',
    difficulty: 'exam_level',
    questionText: 'What is the speed?',
    options: ['1', '2', '3'],
    correctAnswer: '2',
    steps: [],
    stats: { timesSeen: 2, timesCorrect: 0, timesWrong: 2, bookmarked: false },
    createdAt: 0,
    ...overrides
  };
}

function makeBank(overrides: Partial<QuestionBankRecord> = {}): QuestionBankRecord {
  return {
    id: 'bank1',
    code: 'PHY-101',
    title: 'Physics Final',
    subject: 'Physics',
    description: '',
    outputLanguage: 'en',
    sourceSummary: '',
    questionCount: 3,
    parametricCount: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  };
}

describe('buildScoreHistory', () => {
  it('reads a stored 7/10 legacy row as 70% even without earnedMarks/totalMarks', () => {
    const history = buildScoreHistory([makeSession(7, NOW)]);
    expect(history[0]).toMatchObject({ score: 7, total: 10, pct: 0.7 });
    expect(computeReadiness([makeSession(7, NOW)]).recentAvgPct).toBeCloseTo(0.7);
  });

  it('mixes a legacy 7/10 with a marks-based 80/100 without skewing the average', () => {
    const mixed = [
      makeSession(7, NOW - DAY),
      makeSession(80, NOW, { earnedMarks: 80, totalMarks: 100, maxMarks: 100, score: 80 })
    ];
    const history = buildScoreHistory(mixed);
    expect(history[0].pct).toBeCloseTo(0.7);
    expect(history[1].pct).toBeCloseTo(0.8);
    expect(computeReadiness(mixed).recentAvgPct).toBeCloseTo(0.75);
  });

  it('keeps only completed sessions, sorted oldest first with pct', () => {
    const history = buildScoreHistory([
      makeSession(8, NOW),
      makeSession(5, NOW - 2 * DAY, { status: 'in_progress', completedAt: undefined }),
      makeSession(6, NOW - DAY)
    ]);
    expect(history.map((p) => p.score)).toEqual([6, 8]);
    expect(history[0].pct).toBeCloseTo(0.6);
    expect(history[1].mode).toBe('timed');
  });
});

describe('computeReadiness', () => {
  it('reports honest zeros with no attempts', () => {
    const readiness = computeReadiness([]);
    expect(readiness).toEqual({
      attempts: 0,
      recentAvgPct: null,
      trendDeltaPct: null,
      trend: 'flat',
      lastAttemptAt: null
    });
  });

  it('summarizes attempts and recent average', () => {
    const sessions = [
      makeSession(4, NOW - 3 * DAY),
      makeSession(6, NOW - 2 * DAY),
      makeSession(8, NOW - DAY)
    ];
    const readiness = computeReadiness(sessions);
    expect(readiness.attempts).toBe(3);
    expect(readiness.recentAvgPct).toBeCloseTo(0.6);
    expect(readiness.trend).toBe('flat'); // no previous window to compare against
    expect(readiness.lastAttemptAt).toBe(NOW - DAY);
  });

  it('sees a rising trend once the previous window exists', () => {
    const sessions: ExamSessionRecord[] = [];
    // Older window: ~40%, recent window: ~80% — 2 * READINESS_WINDOW attempts.
    for (let i = 0; i < READINESS_WINDOW; i++) {
      sessions.push(makeSession(4, NOW - (11 - i) * DAY));
    }
    for (let i = 0; i < READINESS_WINDOW; i++) {
      sessions.push(makeSession(8, NOW - (5 - i) * DAY));
    }
    const readiness = computeReadiness(sessions);
    expect(readiness.attempts).toBe(10);
    expect(readiness.recentAvgPct).toBeCloseTo(0.8);
    expect(readiness.trendDeltaPct).toBeCloseTo(0.4);
    expect(readiness.trend).toBe('up');
  });

  it('sees a falling trend when recent scores drop', () => {
    const sessions: ExamSessionRecord[] = [];
    for (let i = 0; i < READINESS_WINDOW; i++) {
      sessions.push(makeSession(8, NOW - (11 - i) * DAY));
    }
    for (let i = 0; i < READINESS_WINDOW; i++) {
      sessions.push(makeSession(3, NOW - (5 - i) * DAY));
    }
    expect(computeReadiness(sessions).trend).toBe('down');
  });

  it('stays flat on small fluctuation', () => {
    const sessions: ExamSessionRecord[] = [];
    for (let i = 0; i < READINESS_WINDOW; i++) {
      sessions.push(makeSession(6, NOW - (11 - i) * DAY));
    }
    for (let i = 0; i < READINESS_WINDOW; i++) {
      sessions.push(makeSession(6, NOW - (5 - i) * DAY));
    }
    expect(computeReadiness(sessions).trend).toBe('flat');
  });
});

describe('examCountdown', () => {
  it('counts whole days until the exam and flags today and past', () => {
    expect(examCountdown(NOW + 3 * DAY + 3600_000, NOW)).toEqual({
      daysLeft: 4,
      state: 'upcoming'
    });
    expect(examCountdown(NOW + 3600_000, NOW)).toEqual({ daysLeft: 1, state: 'upcoming' });
    expect(examCountdown(NOW - 3600_000, NOW)).toEqual({ daysLeft: 0, state: 'today' });
    expect(examCountdown(NOW - 2 * DAY, NOW)).toEqual({ daysLeft: -2, state: 'past' });
  });
});

describe('pickTodaySuggestion', () => {
  const now = NOW;

  it('ranks an exam within two weeks above everything else', () => {
    const bank = makeBank({ id: 'b1', examDate: now + 3 * DAY });
    const suggestion = pickTodaySuggestion({
      banks: [bank],
      questionsByBank: new Map([[bank.id, [makeQuestion()]]]),
      sessionsByBank: new Map(),
      reviewItems: [
        {
          id: `${bank.id}:q1`,
          bankId: bank.id,
          questionId: 'q1',
          ease: 2.3,
          intervalDays: 1,
          repetitions: 0,
          dueAt: now - DAY,
          lastResult: 'wrong',
          createdAt: now
        }
      ],
      now
    });
    expect(suggestion).toMatchObject({ kind: 'exam_countdown', daysLeft: 3 });
  });

  it('suggests the review drill when retries are due and no exam looms', () => {
    const bank = makeBank({ id: 'b1' });
    const suggestion = pickTodaySuggestion({
      banks: [bank],
      questionsByBank: new Map(),
      sessionsByBank: new Map(),
      reviewItems: [
        {
          id: `${bank.id}:q1`,
          bankId: bank.id,
          questionId: 'q1',
          ease: 2.3,
          intervalDays: 1,
          repetitions: 0,
          dueAt: now - DAY,
          lastResult: 'wrong',
          createdAt: now
        }
      ],
      now
    });
    expect(suggestion).toMatchObject({ kind: 'review_due', dueCount: 1 });
  });

  it('points at the weakest topic of the most recently practised bank', () => {
    const bank = makeBank({ id: 'b1' });
    const questions = [
      makeQuestion({
        id: 'q1',
        topic: 'Kinematics',
        stats: { timesSeen: 4, timesCorrect: 1, timesWrong: 3, bookmarked: false }
      }),
      makeQuestion({
        id: 'q2',
        topic: 'Optics',
        stats: { timesSeen: 4, timesCorrect: 4, timesWrong: 0, bookmarked: false }
      })
    ];
    const suggestion = pickTodaySuggestion({
      banks: [bank],
      questionsByBank: new Map([[bank.id, questions]]),
      sessionsByBank: new Map([[bank.id, [makeSession(5, now - DAY)]]]),
      reviewItems: [],
      now
    });
    expect(suggestion).toMatchObject({ kind: 'weak_topic', topic: 'Kinematics' });
  });

  it('suggests a first mock for a bank never sat when nothing is weak', () => {
    const practised = makeBank({ id: 'b1' });
    const fresh = makeBank({ id: 'b2', title: 'Chemistry Final' });
    const questions = [
      makeQuestion({
        id: 'q1',
        topic: 'Kinematics',
        stats: { timesSeen: 4, timesCorrect: 4, timesWrong: 0, bookmarked: false }
      })
    ];
    const suggestion = pickTodaySuggestion({
      banks: [fresh, practised],
      questionsByBank: new Map([
        [practised.id, questions],
        [fresh.id, []]
      ]),
      sessionsByBank: new Map([[practised.id, [makeSession(10, now - DAY)]]]),
      reviewItems: [],
      now
    });
    expect(suggestion).toMatchObject({ kind: 'first_exam', bankTitle: 'Chemistry Final' });
  });

  it('stays silent (all_clear) when everything is healthy', () => {
    const bank = makeBank({ id: 'b1' });
    const questions = [
      makeQuestion({
        id: 'q1',
        stats: { timesSeen: 4, timesCorrect: 4, timesWrong: 0, bookmarked: false }
      })
    ];
    const suggestion = pickTodaySuggestion({
      banks: [bank],
      questionsByBank: new Map([[bank.id, questions]]),
      sessionsByBank: new Map([[bank.id, [makeSession(10, now - DAY)]]]),
      reviewItems: [],
      now
    });
    expect(suggestion).toEqual({ kind: 'all_clear' });
  });

  it('returns all_clear with no banks at all', () => {
    expect(
      pickTodaySuggestion({
        banks: [],
        questionsByBank: new Map(),
        sessionsByBank: new Map(),
        reviewItems: [],
        now
      })
    ).toEqual({ kind: 'all_clear' });
  });
});

describe('review drills do not distort readiness', () => {
  it('ignores drill sessions when computing attempts and trend', async () => {
    const { buildScoreHistory, computeReadiness } = await import('./progress');
    const mk = (id: string, strategy: string, score: number, at: number) =>
      ({
        id,
        status: 'completed',
        selectionStrategy: strategy,
        mode: 'practice',
        score,
        totalQuestions: 10,
        startedAt: at,
        completedAt: at
      }) as any;
    const sessions = [
      mk('m1', 'random', 8, 1),
      mk('d1', 'review', 1, 2),
      mk('d2', 'review', 0, 3),
      mk('m2', 'random', 9, 4)
    ];
    expect(buildScoreHistory(sessions).map((p) => p.sessionId)).toEqual(['m1', 'm2']);
    expect(computeReadiness(sessions).attempts).toBe(2);
  });
});
