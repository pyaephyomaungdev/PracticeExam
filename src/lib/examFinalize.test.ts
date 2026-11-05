import { describe, expect, it } from 'vitest';
import type { ExamSessionRecord, QuestionRecord } from '../db/database';
import { applyGradesToQuestions, buildCompletedRecord, canFinalize } from './examFinalize';

function makeQuestion(overrides: Partial<QuestionRecord> = {}): QuestionRecord {
  return {
    id: 'q1',
    bankId: 'bank1',
    serialCode: 'Q-1',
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

function makeSession(overrides: Partial<ExamSessionRecord> = {}): ExamSessionRecord {
  return {
    id: 's1',
    bankId: 'bank1',
    bankTitle: 'Sample Bank',
    mode: 'timed',
    selectionStrategy: 'random',
    timeLimitSec: 60,
    elapsedSec: 60,
    startedAt: 0,
    status: 'in_progress',
    score: 0,
    totalQuestions: 0,
    items: [],
    ...overrides
  };
}

describe('canFinalize', () => {
  it('allows an in-progress session that is not submitting', () => {
    expect(canFinalize({ status: 'in_progress' }, false)).toBe(true);
  });

  it('blocks while a submission is already in flight', () => {
    expect(canFinalize({ status: 'in_progress' }, true)).toBe(false);
  });

  it('blocks completed sessions so a revisit can never re-grade', () => {
    expect(canFinalize({ status: 'completed' }, false)).toBe(false);
    expect(canFinalize({ status: 'completed' }, true)).toBe(false);
  });
});

describe('applyGradesToQuestions', () => {
  it('increments stats exactly once per graded item', () => {
    const q = makeQuestion();
    const updated = applyGradesToQuestions(
      [q],
      [{ questionId: 'q1', isCorrect: false, flagged: true } as never]
    );
    expect(updated).toHaveLength(1);
    expect(updated[0].stats).toEqual({
      timesSeen: 2,
      timesCorrect: 0,
      timesWrong: 2,
      lastAttemptedAt: expect.any(Number),
      bookmarked: true
    });
  });

  it('skips null question lookups without dropping the rest', () => {
    const q = makeQuestion({ id: 'q2', serialCode: 'Q-2' });
    const updated = applyGradesToQuestions(
      [null, q],
      [
        { questionId: 'missing', isCorrect: true, flagged: false } as never,
        { questionId: 'q2', isCorrect: true, flagged: false } as never
      ]
    );
    expect(updated).toHaveLength(1);
    expect(updated[0].stats?.timesCorrect).toBe(1);
  });

  it('handles questions with no prior stats', () => {
    const q = makeQuestion({ stats: undefined });
    const updated = applyGradesToQuestions(
      [q],
      [{ questionId: 'q1', isCorrect: true, flagged: false } as never]
    );
    expect(updated[0].stats).toEqual({
      timesSeen: 1,
      timesCorrect: 1,
      timesWrong: 0,
      lastAttemptedAt: expect.any(Number),
      bookmarked: false
    });
  });
});

describe('buildCompletedRecord', () => {
  it('completes a manual submission with the live elapsed time and score', () => {
    const session = makeSession({ timeLimitSec: 600 });
    const record = buildCompletedRecord(
      session,
      [{ isCorrect: true } as never, { isCorrect: false } as never],
      { autoTriggered: false, elapsedSec: 240, now: 5_000 }
    );
    expect(record).toMatchObject({
      status: 'completed',
      autoSubmitted: false,
      score: 1,
      totalQuestions: 2,
      earnedMarks: 1,
      totalMarks: 2,
      elapsedSec: 240,
      completedAt: 5_000
    });
  });

  it('pins elapsed time to the limit when auto-submitted at 0:00', () => {
    const session = makeSession({ timeLimitSec: 90 });
    const record = buildCompletedRecord(session, [{ isCorrect: false } as never], {
      autoTriggered: true,
      elapsedSec: 999,
      now: 6_000
    });
    expect(record.autoSubmitted).toBe(true);
    expect(record.elapsedSec).toBe(90);
  });

  it('carries captured per-item dwell time onto the completed record', () => {
    const session = makeSession({ timeLimitSec: 600 });
    const record = buildCompletedRecord(session, [{ isCorrect: true } as never], {
      autoTriggered: false,
      elapsedSec: 120,
      itemDwellSec: { q1: 100, q2: 20 }
    });
    expect(record.itemDwellSec).toEqual({ q1: 100, q2: 20 });
  });

  it('omits the dwell field entirely when nothing was captured', () => {
    const session = makeSession({ timeLimitSec: 600 });
    const emptyMap = buildCompletedRecord(session, [{ isCorrect: true } as never], {
      autoTriggered: false,
      elapsedSec: 120,
      itemDwellSec: {}
    });
    expect('itemDwellSec' in emptyMap).toBe(false);
    const absent = buildCompletedRecord(session, [{ isCorrect: true } as never], {
      autoTriggered: false,
      elapsedSec: 120
    });
    expect('itemDwellSec' in absent).toBe(false);
  });
});
