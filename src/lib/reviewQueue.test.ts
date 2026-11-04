import { describe, expect, it } from 'vitest';
import type { QuestionRecord, ReviewItemRecord } from '../db/database';
import {
  DAY_MS,
  REVIEW_GRADUATION_INTERVAL_DAYS,
  SM2_EASE_BONUS,
  SM2_EASE_PENALTY,
  SM2_INITIAL_EASE,
  SM2_SHORT_TERM_INTERVAL_DAYS,
  applyReviewResult,
  buildDrillItems,
  dueReviewItems,
  groupDueByTopic,
  migrateLeitnerReviewItem,
  seedReviewItemsFromSessions
} from './reviewQueue';

const NOW = 1_700_000_000_000;
const DAY = DAY_MS;

function makeQuestion(overrides: Partial<QuestionRecord> = {}): QuestionRecord {
  return {
    id: 'q1',
    bankId: 'bank1',
    serialCode: 'Q1',
    type: 'mcq_single',
    topic: 'Algebra',
    difficulty: 'exam_level',
    questionText: 'What is 2+2?',
    options: ['3', '4', '5'],
    correctAnswer: '4',
    steps: [{ title: 'Add', explanation: '2 + 2 = 4' }],
    stats: { timesSeen: 1, timesCorrect: 0, timesWrong: 1, bookmarked: false },
    createdAt: 0,
    ...overrides
  };
}

function queued(overrides: Partial<ReviewItemRecord> = {}): ReviewItemRecord {
  return {
    id: 'bank1:q1',
    bankId: 'bank1',
    questionId: 'q1',
    ease: SM2_INITIAL_EASE,
    intervalDays: 1,
    repetitions: 0,
    dueAt: NOW + DAY,
    lastResult: 'wrong',
    createdAt: NOW - DAY,
    ...overrides
  };
}

function session(
  overrides: Partial<{
    bankId: string;
    status: string;
    completedAt?: number;
    items: Array<{ questionId: string; isCorrect?: boolean }>;
  }> = {}
): {
  bankId: string;
  status: string;
  completedAt?: number;
  items: Array<{ questionId: string; isCorrect?: boolean }>;
} {
  return {
    bankId: 'bank1',
    status: 'completed',
    completedAt: NOW,
    items: [],
    ...overrides
  };
}

describe('applyReviewResult', () => {
  it('queues a first miss due tomorrow with a dented ease factor', () => {
    const next = applyReviewResult(undefined, false, NOW, {
      bankId: 'bank1',
      questionId: 'q1'
    });
    expect(next).toEqual({
      id: 'bank1:q1',
      bankId: 'bank1',
      questionId: 'q1',
      ease: SM2_INITIAL_EASE - SM2_EASE_PENALTY,
      intervalDays: 1,
      repetitions: 0,
      dueAt: NOW + DAY,
      lastResult: 'wrong',
      lastAttemptedAt: NOW,
      createdAt: NOW
    });
  });

  it('never queues a correct answer that was not queued before', () => {
    expect(
      applyReviewResult(undefined, true, NOW, { bankId: 'bank1', questionId: 'q1' })
    ).toBeNull();
  });

  it('walks the SM-2 ladder: 1 day, 6 days, then interval × ease', () => {
    let entry = queued(); // fresh queue entry (ease 2.5, interval 1, repetitions 0)

    entry = applyReviewResult(entry, true, NOW, { bankId: 'bank1', questionId: 'q1' })!;
    expect(entry.repetitions).toBe(1);
    expect(entry.intervalDays).toBe(SM2_SHORT_TERM_INTERVAL_DAYS[0]);
    expect(entry.ease).toBeCloseTo(SM2_INITIAL_EASE + SM2_EASE_BONUS, 5);
    expect(entry.dueAt).toBe(NOW + SM2_SHORT_TERM_INTERVAL_DAYS[0] * DAY);

    entry = applyReviewResult(entry, true, NOW, { bankId: 'bank1', questionId: 'q1' })!;
    expect(entry.repetitions).toBe(2);
    expect(entry.intervalDays).toBe(SM2_SHORT_TERM_INTERVAL_DAYS[1]);
    expect(entry.dueAt).toBe(NOW + SM2_SHORT_TERM_INTERVAL_DAYS[1] * DAY);

    entry = applyReviewResult(entry, true, NOW, { bankId: 'bank1', questionId: 'q1' })!;
    expect(entry.repetitions).toBe(3);
    // round(6 days × 2.7 ease) — the personal ease now drives the spacing
    expect(entry.intervalDays).toBe(17);
    expect(entry.ease).toBeCloseTo(2.8, 5);
    expect(entry.dueAt).toBe(NOW + 17 * DAY);

    entry = applyReviewResult(entry, true, NOW, { bankId: 'bank1', questionId: 'q1' })!;
    expect(entry.repetitions).toBe(4);
    // round(17 days × 2.9 ease)
    expect(entry.intervalDays).toBe(49);
    expect(entry.ease).toBeCloseTo(2.9, 5);
  });

  it('graduates once the next interval would exceed the graduation horizon', () => {
    const entry = queued({ ease: 2.7, intervalDays: 39, repetitions: 4 });
    expect(applyReviewResult(entry, true, NOW, { bankId: 'bank1', questionId: 'q1' })).toBeNull();
  });

  it('keeps a question whose next interval exactly meets the graduation horizon', () => {
    // 36 days × 2.5 ease = 90 — still worth one last drill at the horizon itself.
    const entry = queued({ ease: 2.4, intervalDays: 36, repetitions: 3 });
    const next = applyReviewResult(entry, true, NOW, { bankId: 'bank1', questionId: 'q1' });
    expect(next).not.toBeNull();
    expect(next!.intervalDays).toBe(REVIEW_GRADUATION_INTERVAL_DAYS);
    expect(next!.dueAt).toBe(NOW + REVIEW_GRADUATION_INTERVAL_DAYS * DAY);
  });

  it('resets a miss to a one-day interval and drops the ease, never below the floor', () => {
    const original = queued({
      ease: 1.35,
      intervalDays: 15,
      repetitions: 3,
      createdAt: NOW - 30 * DAY
    });
    const reset = applyReviewResult(original, false, NOW, {
      bankId: 'bank1',
      questionId: 'q1'
    });
    expect(reset).toMatchObject({
      ease: 1.3,
      intervalDays: 1,
      repetitions: 0,
      lastResult: 'wrong'
    });
    expect(reset!.dueAt).toBe(NOW + DAY);
    expect(reset!.createdAt).toBe(NOW - 30 * DAY);
  });

  it('tolerates legacy records missing SM-2 fields instead of producing NaN', () => {
    const legacy = {
      id: 'bank1:q1',
      bankId: 'bank1',
      questionId: 'q1',
      dueAt: NOW,
      createdAt: NOW
    } as unknown as ReviewItemRecord;
    const next = applyReviewResult(legacy, true, NOW, { bankId: 'bank1', questionId: 'q1' });
    expect(next).not.toBeNull();
    expect(next!.ease).toBeCloseTo(SM2_INITIAL_EASE + SM2_EASE_BONUS, 5);
    expect(next!.intervalDays).toBe(SM2_SHORT_TERM_INTERVAL_DAYS[0]);
    expect(Number.isFinite(next!.dueAt)).toBe(true);
  });
});

describe('migrateLeitnerReviewItem', () => {
  it('converts a Leitner box record to the SM-2 shape, preserving the due date', () => {
    const legacy = {
      id: 'bank1:q1',
      bankId: 'bank1',
      questionId: 'q1',
      box: 2,
      dueAt: NOW + 3 * DAY,
      lastResult: 'correct' as const,
      lastAttemptedAt: NOW,
      createdAt: NOW - DAY
    } satisfies import('./reviewQueue').LegacyLeitnerReviewItem;
    expect(migrateLeitnerReviewItem(legacy)).toEqual({
      id: 'bank1:q1',
      bankId: 'bank1',
      questionId: 'q1',
      ease: SM2_INITIAL_EASE,
      intervalDays: 3,
      repetitions: 1,
      dueAt: NOW + 3 * DAY,
      lastResult: 'correct',
      lastAttemptedAt: NOW,
      createdAt: NOW - DAY
    });
  });

  it('passes SM-2 shaped records through untouched', () => {
    const modern = queued({ ease: 2.2, intervalDays: 6, repetitions: 2 });
    expect(migrateLeitnerReviewItem(modern)).toBe(modern);
  });
});

describe('seedReviewItemsFromSessions', () => {
  const item = (questionId: string, isCorrect?: boolean) => ({
    questionId,
    isCorrect
  });

  it('replays exam history so missed-and-remastered questions stay out of the queue', () => {
    const seeds = seedReviewItemsFromSessions(
      [
        session({ completedAt: NOW - 10 * DAY, items: [item('qa', false)] }),
        session({ completedAt: NOW - 9 * DAY, items: [item('qa', true)] }),
        session({ completedAt: NOW - 8 * DAY, items: [item('qa', true)] }),
        session({ completedAt: NOW - 2 * DAY, items: [item('qa', true)] }),
        session({ completedAt: NOW - DAY, items: [item('qa', true)] }),
        session({ completedAt: NOW, items: [item('qa', true)] })
      ],
      NOW
    );
    expect(seeds).toEqual([]);
  });

  it('keeps the latest miss at repetitions 0 due one day after the last miss', () => {
    const seeds = seedReviewItemsFromSessions(
      [
        session({ completedAt: NOW - 9 * DAY, items: [item('qb', false)] }),
        session({ completedAt: NOW - 2 * DAY, items: [item('qb', false)] })
      ],
      NOW
    );
    expect(seeds).toHaveLength(1);
    expect(seeds[0]).toMatchObject({
      id: 'bank1:qb',
      repetitions: 0,
      intervalDays: 1,
      ease: SM2_INITIAL_EASE - 2 * SM2_EASE_PENALTY,
      lastResult: 'wrong'
    });
    expect(seeds[0].dueAt).toBe(NOW - 2 * DAY + DAY);
  });

  it('graduates across history: a miss followed by five passes leaves the queue', () => {
    const seeds = seedReviewItemsFromSessions(
      [
        session({ completedAt: NOW - 20 * DAY, items: [item('qc', false)] }),
        session({ completedAt: NOW - 18 * DAY, items: [item('qc', true)] }),
        session({ completedAt: NOW - 16 * DAY, items: [item('qc', true)] }),
        session({ completedAt: NOW - 10 * DAY, items: [item('qc', true)] }),
        session({ completedAt: NOW - 2 * DAY, items: [item('qc', true)] }),
        session({ completedAt: NOW - DAY, items: [item('qc', true)] })
      ],
      NOW
    );
    expect(seeds).toEqual([]);
  });

  it('holds a question still inside the SM-2 ladder as due in the future', () => {
    const seeds = seedReviewItemsFromSessions(
      [
        session({ completedAt: NOW - 10 * DAY, items: [item('qz', false)] }),
        session({ completedAt: NOW - 9 * DAY, items: [item('qz', true)] }),
        session({ completedAt: NOW - 8 * DAY, items: [item('qz', true)] }),
        session({ completedAt: NOW - 7 * DAY, items: [item('qz', true)] })
      ],
      NOW
    );
    expect(seeds).toHaveLength(1);
    expect(seeds[0]).toMatchObject({ id: 'bank1:qz', repetitions: 3 });
  });

  it('ignores in-progress sessions and ungraded items', () => {
    const seeds = seedReviewItemsFromSessions(
      [
        session({ status: 'in_progress', completedAt: undefined, items: [item('qd', false)] }),
        session({ items: [item('qe', undefined)] })
      ],
      NOW
    );
    expect(seeds).toEqual([]);
  });

  it('does not add correct-only history to the queue', () => {
    const seeds = seedReviewItemsFromSessions([session({ items: [item('qf', true)] })], NOW);
    expect(seeds).toEqual([]);
  });
});

describe('dueReviewItems', () => {
  it('returns only overdue entries, most overdue first', () => {
    const items = [
      queued({ id: 'bank1:q1', questionId: 'q1', dueAt: NOW + 1000 }),
      queued({ id: 'bank1:q2', questionId: 'q2', dueAt: NOW - 2 * DAY }),
      queued({ id: 'bank1:q3', questionId: 'q3', dueAt: NOW - DAY })
    ];
    const due = dueReviewItems(items, NOW);
    expect(due.map((r) => r.questionId)).toEqual(['q2', 'q3']);
  });

  it('scopes to one bank when bankId is given', () => {
    const items = [
      queued({ id: 'bank1:q1', questionId: 'q1', dueAt: NOW - DAY }),
      queued({ id: 'bank2:q2', questionId: 'q2', bankId: 'bank2', dueAt: NOW - DAY })
    ];
    expect(dueReviewItems(items, NOW, 'bank1').map((r) => r.questionId)).toEqual(['q1']);
  });
});

describe('groupDueByTopic', () => {
  it('counts due entries per topic, busiest topic first', () => {
    const reviewItems = [
      queued({ id: 'bank1:q1', questionId: 'q1', dueAt: NOW - DAY }),
      queued({ id: 'bank1:q2', questionId: 'q2', dueAt: NOW - DAY }),
      queued({ id: 'bank1:q3', questionId: 'q3', dueAt: NOW - 2 * DAY })
    ];
    const questions = [
      makeQuestion({ id: 'q1', topic: 'Algebra — Equations' }),
      makeQuestion({ id: 'q2', topic: 'Algebra — Equations' }),
      makeQuestion({ id: 'q3', topic: 'Geometry' })
    ];
    expect(groupDueByTopic(reviewItems, questions, NOW)).toEqual([
      { topic: 'Algebra — Equations', count: 2 },
      { topic: 'Geometry', count: 1 }
    ]);
  });

  it('falls back to General for questions that no longer exist', () => {
    const reviewItems = [queued({ dueAt: NOW - DAY })];
    expect(groupDueByTopic(reviewItems, [], NOW)).toEqual([{ topic: 'General', count: 1 }]);
  });
});

describe('buildDrillItems', () => {
  it('instantiates due questions, most overdue first, up to max', () => {
    const reviewItems = [
      queued({ id: 'bank1:q1', questionId: 'q1', dueAt: NOW - DAY }),
      queued({ id: 'bank1:q2', questionId: 'q2', dueAt: NOW - 2 * DAY }),
      queued({ id: 'bank1:q3', questionId: 'q3', dueAt: NOW + DAY })
    ];
    const questions = [
      makeQuestion({ id: 'q1' }),
      makeQuestion({
        id: 'q2',
        questionText: 'What is 3+3?',
        correctAnswer: '6',
        options: ['5', '6', '7']
      }),
      makeQuestion({ id: 'q3' })
    ];
    const items = buildDrillItems(questions, reviewItems, NOW, 1);
    expect(items).toHaveLength(1);
    expect(items[0].questionId).toBe('q2');
  });

  it('skips reported and unhealthy questions so a broken item never traps a drill', () => {
    const reviewItems = [
      queued({ id: 'bank1:q1', questionId: 'q1', dueAt: NOW - DAY }),
      queued({ id: 'bank1:q2', questionId: 'q2', dueAt: NOW - DAY })
    ];
    const questions = [
      makeQuestion({ id: 'q1', reported: true }),
      makeQuestion({ id: 'q2', questionText: '' })
    ];
    expect(buildDrillItems(questions, reviewItems, NOW)).toEqual([]);
  });

  it('instantiates numerical questions with their tolerance metadata', () => {
    const reviewItems = [queued({ id: 'bank1:q1', questionId: 'q1', dueAt: NOW - DAY })];
    const questions = [
      makeQuestion({
        id: 'q1',
        type: 'numerical',
        options: [],
        correctAnswer: '9.8',
        tolerance: 0.02,
        unit: 'm/s^2'
      })
    ];
    const items = buildDrillItems(questions, reviewItems, NOW);
    expect(items).toHaveLength(1);
    expect(items[0].type).toBe('numerical');
    expect(items[0].unit).toBe('m/s^2');
  });
});
