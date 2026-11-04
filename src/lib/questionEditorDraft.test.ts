import { describe, expect, it } from 'vitest';
import {
  keptOptions,
  multiCorrectAnswers,
  percentToTolerance,
  singleCorrectAnswer
} from './questionEditorDraft';
import { clampTolerance, gradeNumericAnswer } from './answerMatching';

describe('MCQ correct answer with blank option rows', () => {
  it('resolves the correct option when a blank row sits above it', () => {
    const rows = ['', 'Paris', 'Rome', ''];
    expect(singleCorrectAnswer(rows, 2)).toBe('Rome');
    expect(singleCorrectAnswer(rows, 1)).toBe('Paris');
  });
  it('returns empty when the chosen row is blank', () => {
    expect(singleCorrectAnswer(['A', '', 'C'], 1)).toBe('');
  });
  it('keeps multi-select answers aligned to their own rows', () => {
    const rows = [' ', 'x', 'y', 'z'];
    expect(multiCorrectAnswers(rows, [1, 3])).toEqual(['x', 'z']);
    expect(multiCorrectAnswers(rows, [0])).toEqual([]);
  });
  it('trims and drops blank rows from the kept list', () => {
    expect(keptOptions([' a ', '', 'b']).map((o) => o.text)).toEqual(['a', 'b']);
  });
});

describe('numerical tolerance units', () => {
  it('stores a 1% form value as 0.01, not 1', () => {
    expect(percentToTolerance(1)).toBe(0.01);
    expect(percentToTolerance(2.5)).toBe(0.025);
  });
  it('a 1% tolerance is not widened to 50% by the grader', () => {
    expect(clampTolerance(percentToTolerance(1))).toBe(0.01);
  });
  it('a 1% tolerance grades 10.09 against 10 as wrong and 10.05 as right', () => {
    const tol = percentToTolerance(1);
    expect(gradeNumericAnswer('10.05', '10', tol)).toBe(true);
    expect(gradeNumericAnswer('10.2', '10', tol)).toBe(false);
  });
});
