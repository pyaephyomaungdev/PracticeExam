import { describe, expect, it } from 'vitest';
import type { MisconceptionEntry, QuestionRecord } from '../db/database';
import {
  MAX_RAW_MISCONCEPTIONS,
  buildLearnerMemoryContext,
  mergeMisconceptions,
  noteForWrongAnswer,
  pendingMisconceptions
} from './learnerMemory';

const NOW = 1_700_000_000_000;

function makeQuestion(overrides: Partial<QuestionRecord> = {}): QuestionRecord {
  return {
    id: 'q1',
    bankId: 'bank1',
    serialCode: 'Q1',
    type: 'mcq_single',
    topic: 'Quadratics',
    difficulty: 'exam_level',
    questionText: 'Solve x^2 = 9.',
    options: ['±3 only', '3 only', '9'],
    correctAnswer: '±3 only',
    steps: [{ title: 'Root both sides', explanation: 'x = ±3' }],
    answerRemark: 'Remember the negative root when squaring hides the sign.',
    stats: { timesSeen: 2, timesCorrect: 0, timesWrong: 2, bookmarked: false },
    createdAt: 0,
    ...overrides
  };
}

describe('noteForWrongAnswer', () => {
  it('prefers the misconception of the distractor the student actually picked', () => {
    const q = makeQuestion({
      distractorAnalysis: [
        {
          option: '3 only',
          explanation: 'Squaring hides the sign.',
          misconception: 'Forgets the negative square root'
        }
      ]
    });
    expect(noteForWrongAnswer(q, '3 only')).toBe('Forgets the negative square root');
  });

  it('falls back to the distractor explanation when no misconception label exists', () => {
    const q = makeQuestion({
      distractorAnalysis: [{ option: '3 only', explanation: 'Squaring hides the sign.' }]
    });
    expect(noteForWrongAnswer(q, '3 only')).toBe('Squaring hides the sign.');
  });

  it('falls back to the answer remark when nothing matches the pick', () => {
    expect(noteForWrongAnswer(makeQuestion(), '9')).toBe(
      'Remember the negative root when squaring hides the sign.'
    );
    expect(noteForWrongAnswer(makeQuestion(), undefined)).toBe(
      'Remember the negative root when squaring hides the sign.'
    );
  });

  it('matches the picked option case-insensitively and across multi-select answers', () => {
    const q = makeQuestion({
      distractorAnalysis: [
        { option: '3 ONLY', explanation: 'Squaring hides the sign.' }
      ]
    });
    expect(noteForWrongAnswer(q, ['3 only', '9'])).toBe('Squaring hides the sign.');
  });

  it('returns null when the question carries no usable lesson', () => {
    expect(noteForWrongAnswer(makeQuestion({ answerRemark: undefined }), '9')).toBeNull();
  });
});

describe('mergeMisconceptions', () => {
  const entry = (over: Partial<MisconceptionEntry>): MisconceptionEntry => ({
    topic: 'Quadratics',
    note: 'Forgets the negative root',
    updatedAt: NOW,
    ...over
  });

  it('deduplicates on topic + note, keeping the newest timestamp', () => {
    const merged = mergeMisconceptions(
      [entry({ updatedAt: NOW - 5000 })],
      [entry({ updatedAt: NOW })]
    );
    expect(merged).toHaveLength(1);
    expect(merged[0].updatedAt).toBe(NOW);
  });

  it('sorts newest first and evicts the oldest beyond the cap', () => {
    const existing = Array.from({ length: MAX_RAW_MISCONCEPTIONS }, (_, i) =>
      entry({ note: `trap ${i}`, updatedAt: NOW - i * 1000 })
    );
    const merged = mergeMisconceptions(existing, [entry({ note: 'brand new', updatedAt: NOW + 1 })]);
    expect(merged).toHaveLength(MAX_RAW_MISCONCEPTIONS);
    expect(merged[0].note).toBe('brand new');
    expect(merged.map((e) => e.note)).not.toContain(`trap ${MAX_RAW_MISCONCEPTIONS - 1}`);
  });
});

describe('buildLearnerMemoryContext', () => {
  it('returns empty notes for a missing record', () => {
    expect(buildLearnerMemoryContext(undefined)).toEqual({ recentNotes: [] });
  });

  it('pairs the summary with the most recent notes, newest first', () => {
    const context = buildLearnerMemoryContext({
      bankId: 'bank1',
      summary: 'Struggles with sign errors in quadratics.',
      misconceptions: [
        { topic: 'Quadratics', note: 'newer', updatedAt: NOW },
        { topic: 'Quadratics', note: 'older', updatedAt: NOW - 1000 }
      ],
      condensedCount: 0,
      updatedAt: NOW
    });
    expect(context.summary).toBe('Struggles with sign errors in quadratics.');
    expect(context.recentNotes).toEqual(['Quadratics: newer', 'Quadratics: older']);
  });
});

describe('pendingMisconceptions', () => {
  it('returns the oldest uncondensed slice, oldest first', () => {
    const record = {
      bankId: 'bank1',
      misconceptions: [
        { topic: 'T', note: 'newest', updatedAt: NOW },
        { topic: 'T', note: 'middle', updatedAt: NOW - 1000 },
        { topic: 'T', note: 'oldest', updatedAt: NOW - 2000 }
      ],
      condensedCount: 1,
      updatedAt: NOW
    };
    expect(pendingMisconceptions(record).map((e) => e.note)).toEqual(['oldest', 'middle']);
  });
});
