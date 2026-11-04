import { describe, it, expect } from 'vitest';
import { buildRenderedTranslations, translationOptionsLookMisaligned } from './parametricEngine';
import type { QuestionRecord } from '../db/database';

describe('translationOptionsLookMisaligned', () => {
  const cases: Array<{
    name: string;
    questionOptions?: string[];
    translationOptions?: string[];
    expected: boolean;
  }> = [
    {
      name: 'aligned (shares option text with the original list) is not misaligned',
      questionOptions: ['Net force', 'Friction', 'Tension', 'Gravity'],
      translationOptions: ['Tension', 'Net force', 'Gravity', 'Friction'],
      expected: false
    },
    {
      name: 'disjoint (no shared option text) is misaligned',
      questionOptions: ['Net force', 'Friction', 'Tension', 'Gravity'],
      translationOptions: ['ဒင်းနမစ်', 'တွန်းကန်အား', 'ဖိအား', 'ဆွဲငင်အား'],
      expected: true
    },
    {
      name: 'short arrays (length <= 1) are not misaligned',
      questionOptions: ['Net force'],
      translationOptions: ['ဒင်းနမစ်'],
      expected: false
    },
    {
      name: 'length mismatch is not flagged as misaligned',
      questionOptions: ['Net force', 'Friction', 'Tension'],
      translationOptions: ['ဒင်းနမစ်', 'တွန်းကန်အား'],
      expected: false
    },
    {
      name: 'undefined question options are not misaligned',
      questionOptions: undefined,
      translationOptions: ['ဒင်းနမစ်', 'တွန်းကန်အား'],
      expected: false
    },
    {
      name: 'undefined translation options are not misaligned',
      questionOptions: ['Net force', 'Friction'],
      translationOptions: undefined,
      expected: false
    },
    {
      name: 'single-element equal-length arrays are not misaligned',
      questionOptions: ['Net force'],
      translationOptions: ['ဒင်းနမစ်'],
      expected: false
    }
  ];

  for (const c of cases) {
    it(c.name, () => {
      expect(translationOptionsLookMisaligned(c.questionOptions, c.translationOptions)).toBe(
        c.expected
      );
    });
  }
});

describe('buildRenderedTranslations option labels', () => {
  const baseQuestion: QuestionRecord = {
    id: 'q-test-1',
    bankId: 'bank-1',
    serialCode: 'Q-1',
    type: 'mcq_single',
    topic: 'Mechanics',
    difficulty: 'exam_level',
    questionText: 'Which force opposes motion?',
    options: ['Net force', 'Friction', 'Tension', 'Gravity'],
    correctAnswer: 'Friction',
    steps: [],
    stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
    createdAt: 0
  };

  it('skips option labels when the persisted translation looks misaligned', () => {
    const q: QuestionRecord = {
      ...baseQuestion,
      translations: {
        my: {
          questionText: 'မေးခွန်း',
          // Corrupted legacy payload: shuffled-order labels persisted wholesale.
          options: ['ဖိအား', 'ဒင်းနမစ်', 'ဆွဲငင်အား', 'တွန်းကန်အား']
        }
      }
    };

    const rendered = buildRenderedTranslations(q, []);
    expect(rendered?.my).toBeDefined();
    expect(rendered?.my?.questionText).toBe('မေးခွန်း');
    expect(rendered?.my?.optionLabels).toBeUndefined();
  });
});
