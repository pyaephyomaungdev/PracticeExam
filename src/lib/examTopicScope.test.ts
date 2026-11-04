import { describe, expect, it } from 'vitest';
import { selectQuestionsForExam } from './parametricEngine';
import type { QuestionRecord, SelectionStrategy } from '../db/database';

/**
 * The tutor's "practise this now" button scopes an exam to the topics just discussed.
 *
 * The danger is an empty exam: topic names are model-generated strings, and a single mismatch
 * between what the tutor said and what the bank stores would otherwise hand the student a
 * zero-question session with a Start button that does nothing.
 */
const makeQuestion = (
  id: string,
  topic: string,
  over: Partial<QuestionRecord> = {}
): QuestionRecord =>
  ({
    id,
    bankId: 'bank-1',
    serialCode: id.toUpperCase(),
    type: 'mcq_single',
    topic,
    difficulty: 'exam_level',
    questionText: `Question ${id} about ${topic}`,
    options: ['A', 'B', 'C', 'D'],
    correctAnswer: 'A',
    steps: [],
    sourceType: 'ai',
    createdAt: 0,
    updatedAt: 0,
    stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0 },
    ...over
  }) as QuestionRecord;

const bank = [
  makeQuestion('q1', 'Functions'),
  makeQuestion('q2', 'Functions'),
  makeQuestion('q3', 'Thermodynamics'),
  makeQuestion('q4', 'Graph Algorithms')
];

const select = (topics: string[] | undefined, strategy: SelectionStrategy = 'random') =>
  selectQuestionsForExam(bank, 10, strategy, undefined, topics ? { topics } : undefined);

describe('selectQuestionsForExam topic scoping', () => {
  it('returns only questions from the requested topic', () => {
    const items = select(['Functions']);
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.topic === 'Functions')).toBe(true);
  });

  it('accepts several topics at once', () => {
    const items = select(['Functions', 'Thermodynamics']);
    expect(items).toHaveLength(3);
  });

  it('ignores surrounding whitespace on topic names', () => {
    expect(select(['  Functions  '])).toHaveLength(2);
  });

  it('falls back to the whole bank when no topic matches', () => {
    // A drifted topic name must not produce a zero-question exam.
    const items = select(['Quantum Chromodynamics']);
    expect(items.length).toBeGreaterThan(0);
    expect(items).toHaveLength(4);
  });

  it('falls back when the topic list is only whitespace', () => {
    expect(select(['', '   '])).toHaveLength(4);
  });

  it('returns the whole bank when no topics are given', () => {
    expect(select(undefined)).toHaveLength(4);
    expect(select([])).toHaveLength(4);
  });

  it('still honours the requested count after scoping', () => {
    const items = selectQuestionsForExam(bank, 1, 'random', undefined, { topics: ['Functions'] });
    expect(items).toHaveLength(1);
  });

  it('never includes a reported question, even when its topic matches', () => {
    const withReported = [...bank, makeQuestion('q5', 'Functions', { reported: true })];
    const items = selectQuestionsForExam(withReported, 10, 'random', undefined, {
      topics: ['Functions']
    });
    expect(items.some((i) => i.questionId === 'q5')).toBe(false);
  });

  it('works with every selection strategy', () => {
    for (const strategy of [
      'random',
      'unseen_wrong',
      'weak_topics',
      'bookmarked'
    ] as SelectionStrategy[]) {
      const items = select(['Functions'], strategy);
      // `bookmarked` has no flagged questions here, so it falls back to the topic pool.
      expect(items.length, `strategy ${strategy}`).toBeGreaterThan(0);
      expect(items.every((i) => i.topic === 'Functions')).toBe(true);
    }
  });
});
