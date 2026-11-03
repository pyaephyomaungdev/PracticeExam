import { describe, expect, it } from 'vitest';
import type { QuestionRecord } from '../db/database';
import { instantiateQuestionItem } from './parametricEngine';

function makeParametric(
  variables: Record<string, { min: number; max: number; step: number }>,
  answerFormula: string
): QuestionRecord {
  return {
    id: 'q-param',
    bankId: 'bank1',
    serialCode: 'Q-P1',
    type: 'parametric',
    topic: 'Circuits',
    difficulty: 'exam_level',
    questionText: 'Compute the value.',
    options: [],
    correctAnswer: '',
    steps: [{ title: 'Solve', explanation: 'Substitute.' }],
    stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
    createdAt: 0,
    parametricSpec: { variables, answerFormula } as QuestionRecord['parametricSpec']
  };
}

describe('parametric variable sampling stays inside the declared range (plan 014)', () => {
  it('never samples past max when the step count is non-integral', () => {
    const q = makeParametric({ x: { min: 0, max: 1, step: 0.4 } }, 'x');
    for (let i = 0; i < 2000; i++) {
      const item = instantiateQuestionItem(q);
      const value = item.mutatedVariables?.x ?? NaN;
      expect(value).toBeLessThanOrEqual(1);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });

  it('degenerate min==max ranges are widened by normalization and sampled within', () => {
    const q = makeParametric({ k: { min: 5, max: 5, step: 1 } }, 'k');
    for (let i = 0; i < 200; i++) {
      const item = instantiateQuestionItem(q);
      const value = item.mutatedVariables?.k ?? NaN;
      // normalizeQuestionRecord widens min==max to [min, min + 5*step]; the
      // sampler must stay inside that widened range.
      expect(value).toBeGreaterThanOrEqual(5);
      expect(value).toBeLessThanOrEqual(10);
    }
  });
});
