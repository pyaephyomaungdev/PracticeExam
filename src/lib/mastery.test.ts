import { describe, expect, it } from 'vitest';
import { formatMasteryForPrompt, summarizeMastery, unitOf } from './mastery';
import type { QuestionRecord } from '../db/database';

const q = (
  topic: string,
  stats: { seen?: number; correct?: number; wrong?: number } = {}
): QuestionRecord =>
  ({
    id: `${topic}-${Math.random()}`,
    bankId: 'b',
    serialCode: 'Q',
    type: 'mcq_single',
    topic,
    difficulty: 'exam_level',
    questionText: 'x',
    options: ['a', 'b'],
    correctAnswer: 'a',
    steps: [],
    stats: {
      timesSeen: stats.seen ?? 0,
      timesCorrect: stats.correct ?? 0,
      timesWrong: stats.wrong ?? 0,
      bookmarked: false
    },
    createdAt: 0
  }) as QuestionRecord;

describe('unitOf', () => {
  it('takes the leading phrase of a topic', () => {
    expect(unitOf('Functions — Domain and Range')).toBe('Functions');
    expect(unitOf('Functions: Composition')).toBe('Functions');
    expect(unitOf('Sequences and Series')).toBe('Sequences and Series');
  });

  it('falls back to General', () => {
    expect(unitOf('')).toBe('General');
    expect(unitOf('   ')).toBe('General');
  });
});

describe('summarizeMastery', () => {
  it('computes accuracy per topic', () => {
    const summary = summarizeMastery([
      q('Functions', { seen: 4, correct: 3, wrong: 1 }),
      q('Functions', { seen: 2, correct: 1, wrong: 1 })
    ]);
    const fn = summary.topics.find((t) => t.topic === 'Functions')!;
    expect(fn.seen).toBe(6);
    expect(fn.correct).toBe(4);
    expect(fn.accuracy).toBeCloseTo(4 / 6);
    expect(fn.total).toBe(2);
  });

  it('marks never-attempted topics as unseen with null accuracy', () => {
    const summary = summarizeMastery([q('Series'), q('Series')]);
    const series = summary.topics.find((t) => t.topic === 'Series')!;
    expect(series.accuracy).toBeNull();
    expect(series.unseen).toBe(2);
    expect(summary.untouchedTopics).toContain('Series');
  });

  it('orders weakest topics by accuracy', () => {
    const summary = summarizeMastery([
      q('Good', { seen: 5, correct: 5, wrong: 0 }),
      q('Bad', { seen: 5, correct: 1, wrong: 4 }),
      q('Mid', { seen: 5, correct: 3, wrong: 2 })
    ]);
    expect(summary.weakestTopics[0]).toBe('Bad');
  });

  it('surfaces untouched topics in needsWork', () => {
    const summary = summarizeMastery([
      q('Good', { seen: 5, correct: 5, wrong: 0 }),
      q('Untouched')
    ]);
    expect(summary.needsWorkTopics).toContain('Untouched');
  });

  it('aggregates totals', () => {
    const summary = summarizeMastery([
      q('A', { seen: 3, correct: 2, wrong: 1 }),
      q('B', { seen: 1, correct: 0, wrong: 1 }),
      q('C')
    ]);
    expect(summary.totals.questions).toBe(3);
    expect(summary.totals.seen).toBe(4);
    expect(summary.totals.correct).toBe(2);
    expect(summary.totals.wrong).toBe(2);
    expect(summary.totals.unseen).toBe(1);
    expect(summary.totals.accuracy).toBeCloseTo(0.5);
  });

  it('handles an empty bank', () => {
    const summary = summarizeMastery([]);
    expect(summary.topics).toEqual([]);
    expect(summary.totals.questions).toBe(0);
    expect(summary.totals.accuracy).toBeNull();
  });

  it('ignores negative or missing stats instead of producing nonsense', () => {
    const broken = { ...q('X'), stats: undefined } as unknown as QuestionRecord;
    const summary = summarizeMastery([broken]);
    expect(summary.totals.seen).toBe(0);
    expect(summary.totals.accuracy).toBeNull();
  });
});

describe('formatMasteryForPrompt', () => {
  it('returns an empty string when the bank has no questions', () => {
    expect(formatMasteryForPrompt(summarizeMastery([]))).toBe('');
  });

  it('states overall accuracy and total questions', () => {
    const text = formatMasteryForPrompt(
      summarizeMastery([q('A', { seen: 4, correct: 3, wrong: 1 }), q('B')])
    );
    expect(text).toContain('2 total');
    expect(text).toContain('1 never attempted');
    expect(text).toContain('75%');
  });

  it('lists topic accuracy weakest first', () => {
    const text = formatMasteryForPrompt(
      summarizeMastery([
        q('Strong', { seen: 4, correct: 4, wrong: 0 }),
        q('Weak', { seen: 4, correct: 1, wrong: 3 })
      ])
    );
    const weakIndex = text.indexOf('Weak');
    const strongIndex = text.indexOf('Strong');
    expect(weakIndex).toBeGreaterThan(-1);
    expect(weakIndex).toBeLessThan(strongIndex);
  });

  it('lists never-attempted topics', () => {
    const text = formatMasteryForPrompt(summarizeMastery([q('Untried')]));
    expect(text).toContain('Never attempted');
    expect(text).toContain('Untried');
  });

  it('keeps the block short enough for a prompt', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      q(`Topic ${i}`, { seen: 3, correct: 1 + (i % 2), wrong: 2 })
    );
    const text = formatMasteryForPrompt(summarizeMastery(many));
    // Only the weakest 8 topics are listed, so the prompt stays bounded.
    expect(text.length).toBeLessThan(1200);
  });
});
