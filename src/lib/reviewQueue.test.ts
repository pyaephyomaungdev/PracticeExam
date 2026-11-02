import { describe, expect, it } from 'vitest';
import type { QuestionRecord, ReviewItemRecord } from '../db/database';
import {
  DAY_MS,
  REVIEW_INTERVAL_DAYS,
  applyReviewResult,
  buildDrillItems,
  dueReviewItems,
  groupDueByTopic,
  reviewItemId,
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
    box: 1,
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
  it('queues a wrong answer at box 1 due tomorrow', () => {
    const next = applyReviewResult(undefined, false, NOW, {
      bankId: 'bank1',
      questionId: 'q1'
    });
    expect(next).toEqual({
      id: 'bank1:q1',
      bankId: 'bank1',
      questionId: 'q1',
      box: 1,
      dueAt: NOW + REVIEW_INTERVAL_DAYS[0] * DAY,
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

  it('advances a queued question one box per correct answer', () => {
    const box2 = applyReviewResult(queued(), true, NOW, {
      bankId: 'bank1',
      questionId: 'q1'
    });
    expect(box2).toMatchObject({ box: 2, lastResult: 'correct' });
    expect(box2!.dueAt).toBe(NOW + REVIEW_INTERVAL_DAYS[1] * DAY);

    const box3 = applyReviewResult(box2!, true, NOW, {
      bankId: 'bank1',
      questionId: 'q1'
    });
    expect(box3).toMatchObject({ box: 3 });
    expect(box3!.dueAt).toBe(NOW + REVIEW_INTERVAL_DAYS[2] * DAY);
  });

  it('graduates (removes) a question that passes the last box', () => {
    const graduated = applyReviewResult(queued({ box: 3 }), true, NOW, {
      bankId: 'bank1',
      questionId: 'q1'
    });
    expect(graduated).toBeNull();
  });

  it('resets a wrong answer back to box 1 and keeps the original createdAt', () => {
    const original = queued({ box: 3, createdAt: NOW - 30 * DAY });
    const reset = applyReviewResult(original, false, NOW, {
      bankId: 'bank1',
      questionId: 'q1'
    });
    expect(reset).toMatchObject({ box: 1, lastResult: 'wrong' });
    expect(reset!.dueAt).toBe(NOW + REVIEW_INTERVAL_DAYS[0] * DAY);
    expect(reset!.createdAt).toBe(NOW - 30 * DAY);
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
        session({ completedAt: NOW - 5 * DAY, items: [item('qa', true)] }),
        session({ completedAt: NOW - 3 * DAY, items: [item('qa', true)] }),
        session({ completedAt: NOW - DAY, items: [item('qa', true)] })
      ],
      NOW
    );
    expect(seeds).toEqual([]);
  });

  it('keeps the latest miss at box 1 due one day after the last miss', () => {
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
      box: 1,
      lastResult: 'wrong'
    });
    expect(seeds[0].dueAt).toBe(NOW - 2 * DAY + REVIEW_INTERVAL_DAYS[0] * DAY);
  });

  it('graduates across history: wrong then corrects in each later box', () => {
    const seeds = seedReviewItemsFromSessions(
      [
        session({ completedAt: NOW - 20 * DAY, items: [item('qc', false)] }),
        session({ completedAt: NOW - 10 * DAY, items: [item('qc', true)] }),
        session({ completedAt: NOW - 3 * DAY, items: [item('qc', true)] }),
        session({ completedAt: NOW - DAY, items: [item('qc', true)] })
      ],
      NOW
    );
    expect(seeds).toEqual([]);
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
    const seeds = seedReviewItemsFromSessions(
      [session({ items: [item('qf', true)] })],
      NOW
    );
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
      makeQuestion({ id: 'q2', questionText: 'What is 3+3?', correctAnswer: '6', options: ['5', '6', '7'] }),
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
