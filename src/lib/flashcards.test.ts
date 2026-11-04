import { describe, expect, it } from 'vitest';
import { buildLocalFlashcards, flashcardsToAnkiTsv, groupByTopic } from './flashcards';
import type { QuestionRecord } from '../db/database';

const base = {
  bankId: 'b1',
  serialCode: 'Q1',
  type: 'mcq_single' as const,
  topic: 'Work-Energy',
  difficulty: 'exam_level' as const,
  options: ['a', 'b'],
  tolerance: 0.05,
  stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
  createdAt: 0
};

const withSteps = (over: Partial<QuestionRecord> = {}): QuestionRecord =>
  ({
    ...base,
    id: 'q1',
    questionText: 'A sled accelerates from 6 to 20 m/s. Find the net work.',
    correctAnswer: '1820',
    unit: 'J',
    steps: [{ title: 'Work-Energy Theorem', explanation: 'Net work equals change in KE.' }],
    ...over
  }) as QuestionRecord;

describe('buildLocalFlashcards', () => {
  it('creates an answer card and a concept card per question', () => {
    const cards = buildLocalFlashcards([withSteps()]);
    expect(cards).toHaveLength(2);
    expect(cards[0].kind).toBe('answer');
    expect(cards[0].back).toContain('1820');
    expect(cards[0].back).toContain('J');
    expect(cards[1].kind).toBe('concept');
    expect(cards[1].back).toContain('Work-Energy Theorem');
  });

  it('skips questions with no usable text or answer', () => {
    const cards = buildLocalFlashcards([
      withSteps({ id: 'a', questionText: '   ' }),
      withSteps({ id: 'b', correctAnswer: '' }),
      withSteps({ id: 'c' })
    ]);
    expect(cards.every((c) => c.id.startsWith('c'))).toBe(true);
  });

  it('skips reported questions', () => {
    const cards = buildLocalFlashcards([withSteps({ reported: true })]);
    expect(cards).toHaveLength(0);
  });

  it('omits the concept card when there are no steps', () => {
    const cards = buildLocalFlashcards([withSteps({ steps: [] })]);
    expect(cards).toHaveLength(1);
    expect(cards[0].kind).toBe('answer');
  });

  it('joins multi-select answers', () => {
    const cards = buildLocalFlashcards([
      withSteps({ type: 'mcq_multi', correctAnswer: ['A', 'C'], unit: undefined })
    ]);
    expect(cards[0].back).toBe('A; C');
  });

  it('respects the limit', () => {
    const many = Array.from({ length: 50 }, (_, i) => withSteps({ id: `q${i}` }));
    expect(buildLocalFlashcards(many, 10)).toHaveLength(10);
  });

  it('truncates very long prompts on the concept card only', () => {
    const long = 'x'.repeat(400);
    const cards = buildLocalFlashcards([withSteps({ questionText: long })]);
    expect(cards[1].front.length).toBeLessThan(300);
  });
});

describe('flashcardsToAnkiTsv', () => {
  it('emits the header Anki needs', () => {
    const tsv = flashcardsToAnkiTsv(buildLocalFlashcards([withSteps()]));
    expect(tsv).toContain('#separator:tab');
    expect(tsv).toContain('#html:true');
    expect(tsv).toContain('#deck column:3');
  });

  it('escapes HTML so inequalities do not swallow text', () => {
    const tsv = flashcardsToAnkiTsv([
      {
        id: '1',
        topic: 'T',
        front: 'x < 5',
        back: 'yes & no',
        kind: 'answer',
        difficulty: 'exam_level'
      }
    ]);
    expect(tsv).toContain('x &lt; 5');
    expect(tsv).toContain('yes &amp; no');
  });

  it('produces one line per card plus headers', () => {
    const cards = buildLocalFlashcards([withSteps()]);
    const rows = flashcardsToAnkiTsv(cards)
      .split('\n')
      .filter((l) => !l.startsWith('#'));
    expect(rows).toHaveLength(cards.length);
  });
});

describe('groupByTopic', () => {
  it('groups and sorts by card count', () => {
    const cards = [
      {
        id: '1',
        topic: 'B',
        front: 'f',
        back: 'b',
        kind: 'answer' as const,
        difficulty: 'exam_level'
      },
      {
        id: '2',
        topic: 'A',
        front: 'f',
        back: 'b',
        kind: 'answer' as const,
        difficulty: 'exam_level'
      },
      {
        id: '3',
        topic: 'A',
        front: 'f',
        back: 'b',
        kind: 'answer' as const,
        difficulty: 'exam_level'
      }
    ];
    const groups = groupByTopic(cards);
    expect(groups[0].topic).toBe('A');
    expect(groups[0].cards).toHaveLength(2);
  });
});
