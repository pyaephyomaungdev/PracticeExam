import { describe, expect, it } from 'vitest';
import { deriveUnits, pickEasiestQuestion, pickFollowUpQuestion } from './GuidedPrompts';
import type { QuestionRecord } from '../db/database';

const q = (over: Partial<QuestionRecord> & { id: string }): QuestionRecord =>
  ({
    bankId: 'b',
    serialCode: over.id.toUpperCase(),
    type: 'mcq_single',
    topic: 'Functions',
    difficulty: 'exam_level',
    questionText: 'prompt',
    options: ['a', 'b'],
    correctAnswer: 'a',
    steps: [],
    stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
    createdAt: 0,
    ...over
  }) as QuestionRecord;

describe('deriveUnits', () => {
  it('groups topics by their leading phrase', () => {
    const units = deriveUnits([
      q({ id: '1', topic: 'Functions — Domain and Range' }),
      q({ id: '2', topic: 'Functions: Composition' }),
      q({ id: '3', topic: 'Sequences and Series' })
    ]);
    const fn = units.find((u) => u.unit === 'Functions');
    expect(fn?.count).toBe(2);
    expect(fn?.topics).toHaveLength(2);
  });

  it('sorts by question count', () => {
    const units = deriveUnits([
      q({ id: '1', topic: 'A' }),
      q({ id: '2', topic: 'B' }),
      q({ id: '3', topic: 'B' })
    ]);
    expect(units[0].unit).toBe('B');
  });

  it('handles an empty bank', () => {
    expect(deriveUnits([])).toEqual([]);
  });

  it('falls back to General for a blank topic', () => {
    const units = deriveUnits([q({ id: '1', topic: '   ' })]);
    expect(units[0].unit).toBe('General');
  });
});

describe('pickEasiestQuestion', () => {
  it('prefers foundation over exam_level over challenging', () => {
    const easiest = pickEasiestQuestion([
      q({ id: 'c', difficulty: 'challenging' }),
      q({ id: 'e', difficulty: 'exam_level' }),
      q({ id: 'f', difficulty: 'foundation' })
    ]);
    expect(easiest?.id).toBe('f');
  });

  it('breaks ties by fewest attempts', () => {
    const easiest = pickEasiestQuestion([
      q({
        id: 'seen',
        difficulty: 'foundation',
        stats: { timesSeen: 5, timesCorrect: 1, timesWrong: 0, bookmarked: false }
      }),
      q({ id: 'fresh', difficulty: 'foundation' })
    ]);
    expect(easiest?.id).toBe('fresh');
  });

  it('returns null for an empty bank', () => {
    expect(pickEasiestQuestion([])).toBeNull();
  });
});

describe('pickFollowUpQuestion', () => {
  const current = q({ id: 'cur', topic: 'Functions', difficulty: 'foundation' });

  it('stays in the same topic when possible', () => {
    const next = pickFollowUpQuestion(
      [current, q({ id: 'same', topic: 'Functions' }), q({ id: 'other', topic: 'Series' })],
      current
    );
    expect(next?.id).toBe('same');
  });

  it('falls back to the same difficulty', () => {
    const next = pickFollowUpQuestion(
      [current, q({ id: 'diff', topic: 'Series', difficulty: 'foundation' })],
      current
    );
    expect(next?.id).toBe('diff');
  });

  it('returns null when there is no current question', () => {
    expect(pickFollowUpQuestion([q({ id: 'x' })], null)).toBeNull();
  });

  it('never returns the current question itself', () => {
    expect(pickFollowUpQuestion([current], current)).toBeNull();
  });
});
