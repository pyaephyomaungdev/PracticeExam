import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InstantiatedExamItem, QuestionRecord } from '../db/database';
import { instantiateQuestionItem } from './parametricEngine';
import { gradeExamItem } from './parametricEngine';

/**
 * CHARACTERIZATION tests (TESTS-01 remainder): these lock the CURRENT behavior of
 * `gradeExamItem` (src/lib/parametricEngine.ts → examScoring.gradeItemWithMarks →
 * answerMatching) and `instantiateQuestionItem`. Every graded attempt flows through
 * this pair, yet neither had direct coverage. If one of these tests breaks, the
 * grading contract changed — update the test deliberately, not reflexively.
 */

function makeItem(overrides: Partial<InstantiatedExamItem> = {}): InstantiatedExamItem {
  return {
    questionId: 'q1',
    serialCode: 'Q-1',
    type: 'mcq_single',
    topic: 'Algebra',
    difficulty: 'exam_level',
    renderedQuestionText: 'Pick one.',
    shuffledOptions: ['Red Apple', 'Green Tea', 'Blue Sky'],
    resolvedCorrectAnswer: 'Red Apple',
    renderedSteps: [],
    flagged: false,
    ...overrides
  };
}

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

describe('gradeExamItem — mcq_single', () => {
  it('passes the exact correct option and fails a different option', () => {
    expect(gradeExamItem(makeItem({ userAnswer: 'Red Apple' }))).toBe(true);
    expect(gradeExamItem(makeItem({ userAnswer: 'Green Tea' }))).toBe(false);
  });

  it('tolerates case and collapsed inner whitespace (normalizeOptionText)', () => {
    // answerMatching.normalizeOptionText lowercases, trims, collapses \s+ to one space,
    // and strips surrounding quotes — so all of these resolve onto 'Red Apple'.
    expect(gradeExamItem(makeItem({ userAnswer: '  RED   apple  ' }))).toBe(true);
    expect(gradeExamItem(makeItem({ userAnswer: 'red apple' }))).toBe(true);
    expect(gradeExamItem(makeItem({ userAnswer: 'red  apple!' }))).toBe(false);
  });

  it('strips surrounding straight and curly quotes from the response', () => {
    expect(gradeExamItem(makeItem({ userAnswer: '"Red Apple"' }))).toBe(true);
    expect(gradeExamItem(makeItem({ userAnswer: '“red apple”' }))).toBe(true);
  });

  it('resolves bare letter answers by their displayed (shuffled) position', () => {
    // 'A' resolves to shuffledOptions[0] = 'Red Apple' (correct), 'B' to 'Green Tea'.
    expect(gradeExamItem(makeItem({ userAnswer: 'A' }))).toBe(true);
    expect(gradeExamItem(makeItem({ userAnswer: 'B' }))).toBe(false);
  });

  it('accepts letter punctuation variants like "b." as the letter B', () => {
    const item = makeItem({
      shuffledOptions: ['3', '4', '5'],
      resolvedCorrectAnswer: '5',
      userAnswer: 'c.'
    });
    expect(gradeExamItem(item)).toBe(true);
  });

  it('matches a bare answer onto an option that carries a letter prefix ("A) 42.5")', () => {
    const item = makeItem({
      shuffledOptions: ['A) 42.5', 'B) 43.5'],
      resolvedCorrectAnswer: 'A) 42.5',
      userAnswer: '42.5'
    });
    expect(gradeExamItem(item)).toBe(true);
  });

  it('marks blank and missing responses wrong', () => {
    expect(gradeExamItem(makeItem({ userAnswer: '' }))).toBe(false);
    expect(gradeExamItem(makeItem({ userAnswer: undefined }))).toBe(false);
  });
});

describe('gradeExamItem — mcq_multi', () => {
  const multi = {
    type: 'mcq_multi' as const,
    shuffledOptions: ['Paris', 'London', 'Berlin', 'Madrid'],
    resolvedCorrectAnswer: ['Paris', 'Berlin']
  };

  it('requires the exact set but ignores selection order', () => {
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: ['Paris', 'Berlin'] }))).toBe(true);
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: ['Berlin', 'Paris'] }))).toBe(true);
  });

  it('compares normalized (case/whitespace-insensitive) option text', () => {
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: ['paris', 'BERLIN'] }))).toBe(true);
  });

  it('splits delimited strings and JSON arrays into selections', () => {
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: 'Paris; Berlin' }))).toBe(true);
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: 'Paris, Berlin' }))).toBe(true);
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: '["Paris","Berlin"]' }))).toBe(true);
  });

  it('rejects a partial selection', () => {
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: ['Paris'] }))).toBe(false);
  });

  it('rejects a superset selection', () => {
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: ['Paris', 'Berlin', 'London'] }))).toBe(
      false
    );
  });

  it('rejects duplicate picks even when the deduped set is correct', () => {
    // The length check runs before set-dedup, so ['Paris','Paris','Berlin'] (3 entries)
    // fails against a 2-answer target even though the distinct set matches.
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: ['Paris', 'Paris', 'Berlin'] }))).toBe(
      false
    );
  });

  it('marks an empty selection wrong', () => {
    expect(gradeExamItem(makeItem({ ...multi, userAnswer: [] }))).toBe(false);
  });
});

describe('gradeExamItem — true_false', () => {
  const tf = (userAnswer: string, resolvedCorrectAnswer: 'True' | 'False' = 'True') =>
    makeItem({
      type: 'true_false',
      shuffledOptions: ['True', 'False'],
      resolvedCorrectAnswer,
      userAnswer
    });

  it('accepts the true variants (true/T/yes/1/correct)', () => {
    expect(gradeExamItem(tf('true'))).toBe(true);
    expect(gradeExamItem(tf('T'))).toBe(true);
    expect(gradeExamItem(tf('yes'))).toBe(true);
    expect(gradeExamItem(tf('1'))).toBe(true);
    expect(gradeExamItem(tf('correct'))).toBe(true);
  });

  it('accepts the false variants against a False target', () => {
    expect(gradeExamItem(tf('false', 'False'))).toBe(true);
    expect(gradeExamItem(tf('F', 'False'))).toBe(true);
    expect(gradeExamItem(tf('no', 'False'))).toBe(true);
    expect(gradeExamItem(tf('0', 'False'))).toBe(true);
  });

  it('rejects the opposite pole and unparseable strings', () => {
    expect(gradeExamItem(tf('false'))).toBe(false);
    expect(gradeExamItem(tf('True', 'False'))).toBe(false);
    expect(gradeExamItem(tf('maybe'))).toBe(false);
  });
});

describe('gradeExamItem — numerical', () => {
  const num = (userAnswer: string, over: Partial<InstantiatedExamItem> = {}) =>
    makeItem({
      type: 'numerical',
      shuffledOptions: [],
      resolvedCorrectAnswer: '100',
      userAnswer,
      ...over
    });

  it('grades the exact value and rejects one beyond a tight tolerance', () => {
    expect(gradeExamItem(num('144', { resolvedCorrectAnswer: '144', tolerance: 0.0001 }))).toBe(
      true
    );
    expect(gradeExamItem(num('144.1', { resolvedCorrectAnswer: '144', tolerance: 0.0001 }))).toBe(
      false
    );
  });

  it('strips trailing unit suffixes before comparing ("144 J" and "144J")', () => {
    // parseNumericAnswer extracts the leading numeric token, so unit text is ignored.
    expect(gradeExamItem(num('144 J', { resolvedCorrectAnswer: '144', tolerance: 0.0001 }))).toBe(
      true
    );
    expect(gradeExamItem(num('144J', { resolvedCorrectAnswer: '144', tolerance: 0.0001 }))).toBe(
      true
    );
    // A unit-suffixed but wrong value still fails.
    expect(gradeExamItem(num('145 J', { resolvedCorrectAnswer: '144', tolerance: 0.0001 }))).toBe(
      false
    );
  });

  it('treats the tolerance boundary as INCLUSIVE (<= allowed delta)', () => {
    // Relative tolerance: allowed delta = |expected| * 0.05 = 5 for an expected 100.
    expect(gradeExamItem(num('95', { tolerance: 0.05 }))).toBe(true);
    expect(gradeExamItem(num('94.9', { tolerance: 0.05 }))).toBe(false);
    expect(gradeExamItem(num('104.9', { tolerance: 0.05 }))).toBe(true);
    expect(gradeExamItem(num('106', { tolerance: 0.05 }))).toBe(false);
  });

  it('defaults to a 5% relative tolerance when the item carries none', () => {
    expect(gradeExamItem(num('104'))).toBe(true);
    expect(gradeExamItem(num('106'))).toBe(false);
  });

  it('adds rounding slack of half the last decimal place when decimals is set', () => {
    // decimals: 0 → slack 0.5; allowed = max(100*0.05, 0.5) = 5 for expected 100 —
    // but for expected 10 the slack dominates: max(0.5, 0.5) = 0.5.
    expect(gradeExamItem(num('10.4', { resolvedCorrectAnswer: '10', decimals: 0 }))).toBe(true);
    expect(gradeExamItem(num('10.6', { resolvedCorrectAnswer: '10', decimals: 0 }))).toBe(false);
  });

  it('lets rounding slack dwarf the relative tolerance for tiny expected values', () => {
    // Expected 0.001 with tolerance 0.05 → relative delta 0.00005, but decimals: 2
    // grants 0.005 slack — so an answer 4x the expected value still passes.
    expect(gradeExamItem(num('0.004', { resolvedCorrectAnswer: '0.001', decimals: 2 }))).toBe(true);
    expect(gradeExamItem(num('0.01', { resolvedCorrectAnswer: '0.001', decimals: 2 }))).toBe(false);
  });
});

describe('gradeExamItem — parametric (instantiate → grade pipeline)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function makeParametricQuestion(overrides: Partial<QuestionRecord> = {}): QuestionRecord {
    return makeQuestion({
      type: 'parametric',
      questionText: 'A {{m}} kg mass accelerates at {{a}} m/s^2. Find the force.',
      options: [],
      correctAnswer: '',
      unit: 'kg*m/s^2',
      steps: [
        { title: 'Solve', formula: 'F = {{m}} * {{a}}', explanation: 'Multiply {{m}} by {{a}}.' }
      ],
      parametricSpec: {
        variables: {
          m: { min: 2, max: 2, step: 1 },
          a: { min: 3, max: 3, step: 1 }
        },
        answerFormula: 'm * a',
        decimals: 0,
        unit: 'N'
      },
      ...overrides
    });
  }

  it('grades the formula-resolved answer correct and a wrong value incorrect', () => {
    // Math.random → 0 pins the sampler to each variable's min (normalization widens
    // min==max to [min, min+5*step], but step 0 of the sampler still lands on min).
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const item = instantiateQuestionItem(makeParametricQuestion());

    expect(item.mutatedVariables).toEqual({ m: 2, a: 3 });
    expect(item.resolvedCorrectAnswer).toBe('6'); // m * a = 2 * 3
    expect(item.shuffledOptions).toEqual([]); // parametric items carry no options

    expect(gradeExamItem({ ...item, userAnswer: '6' })).toBe(true);
    expect(gradeExamItem({ ...item, userAnswer: '8' })).toBe(false);
    // decimals: 0 grants a half-unit rounding slack (max(6*0.05, 0.5) = 0.5),
    // so 6.4 is still accepted — locked current behavior.
    expect(gradeExamItem({ ...item, userAnswer: '6.4' })).toBe(true);
  });

  it('interpolates mutated variables into the stem, steps, and appends a Given block for missing placeholders', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const q = makeParametricQuestion({
      questionText: 'Find the force for a mass of {{m}} kg.',
      answerRemark: 'F = {{m}} * {{a}} = {{ans}} N'
    });
    const item = instantiateQuestionItem(q);

    expect(item.renderedQuestionText).toBe('Find the force for a mass of 2 kg.\n\nGiven: $a = 3$');
    expect(item.renderedSteps[0].formula).toBe('F = 2 * 3');
    expect(item.renderedSteps[0].explanation).toBe('Multiply 2 by 3.');
    expect(item.answerRemark).toBe('F = 2 * 3 = 6 N');
  });

  it('serializes the parametric surface fields (unit from spec, decimals, default tolerance)', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const item = instantiateQuestionItem(makeParametricQuestion());

    expect(item.type).toBe('parametric');
    expect(item.unit).toBe('N'); // spec.unit wins over q.unit
    expect(item.decimals).toBe(0); // spec.decimals ?? q.decimals ?? 2
    expect(item.tolerance).toBe(0.05); // q.tolerance ?? 0.05 (unclamped here; re-clamped at grade time)
    expect(item.answerFormula).toBe('m * a');
    expect(item.questionId).toBe('q1');
    expect(item.flagged).toBe(false);
  });
});

describe('instantiateQuestionItem — surface basics', () => {
  it('shuffles MCQ options as a permutation and resolves correctAnswer onto a shuffled option', () => {
    const q = makeQuestion({
      questionText: 'Which option is the answer?',
      options: ['alpha', 'beta', 'gamma', 'delta'],
      correctAnswer: 'beta'
    });
    const item = instantiateQuestionItem(q);

    expect([...item.shuffledOptions].sort()).toEqual(['alpha', 'beta', 'delta', 'gamma']);
    expect(item.shuffledOptions).not.toEqual(['alpha', 'beta', 'gamma', 'delta']); // shuffled
    expect(item.shuffledOptions).toContain(item.resolvedCorrectAnswer);
    expect(item.resolvedCorrectAnswer).toBe('beta');

    // Round-trip: answering the resolved option grades correct; a distractor does not.
    expect(gradeExamItem({ ...item, userAnswer: item.resolvedCorrectAnswer as string })).toBe(true);
    expect(gradeExamItem({ ...item, userAnswer: 'alpha' })).toBe(false);
  });

  it('resolves a letter correctAnswer via the original option order before shuffling', () => {
    // normalizeQuestionRecord resolves 'B' → options[1] = 'beta' against the ORIGINAL
    // options; instantiate then finds that text wherever it landed after the shuffle.
    const q = makeQuestion({
      options: ['alpha', 'beta', 'gamma', 'delta'],
      correctAnswer: 'B'
    });
    const item = instantiateQuestionItem(q);
    expect(item.resolvedCorrectAnswer).toBe('beta');
    expect(item.shuffledOptions).toContain('beta');
  });

  it('serializes renderedQuestionText, renderedSteps, and grading metadata', () => {
    const q = makeQuestion({
      questionText: '  What is 2+2?  ',
      options: ['3', '4', '5'],
      correctAnswer: '4',
      steps: [{ title: 'Add', formula: '2 + 2', explanation: 'Sum the addends.' }],
      answerRemark: 'Basic addition.',
      marks: 3,
      negativeMarks: 1,
      decimals: 1,
      unit: 'units',
      stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: true }
    });
    const item = instantiateQuestionItem(q);

    expect(item.renderedQuestionText).toBe('What is 2+2?');
    expect(item.renderedSteps).toEqual([
      { title: 'Add', formula: '2 + 2', explanation: 'Sum the addends.' }
    ]);
    expect(item.resolvedCorrectAnswer).toBe('4');
    expect(item.tolerance).toBe(0.05); // clampTolerance(undefined, 0.05) default
    expect(item.decimals).toBe(1);
    expect(item.unit).toBe('units');
    expect(item.answerRemark).toBe('Basic addition.');
    expect(item.marks).toBe(3);
    expect(item.negativeMarks).toBe(1);
    expect(item.flagged).toBe(true); // mirrors stats.bookmarked
    expect(item.mutatedVariables).toBeUndefined(); // only parametric items mutate variables
  });

  it('strips a legacy "Question prompt missing" prefix from the stem', () => {
    const item = instantiateQuestionItem(
      makeQuestion({ questionText: 'Question prompt missing What is 2+2?' })
    );
    expect(item.renderedQuestionText).toBe('What is 2+2?');
  });

  it('pins true_false options to ["True","False"] and normalizes the correct pole', () => {
    const trueItem = instantiateQuestionItem(
      makeQuestion({ type: 'true_false', correctAnswer: 'T' })
    );
    expect(trueItem.shuffledOptions).toEqual(['True', 'False']); // fixed order, never shuffled
    expect(trueItem.resolvedCorrectAnswer).toBe('True');
    expect(gradeExamItem({ ...trueItem, userAnswer: 'yes' })).toBe(true);
    expect(gradeExamItem({ ...trueItem, userAnswer: 'no' })).toBe(false);

    const falseItem = instantiateQuestionItem(
      makeQuestion({ type: 'true_false', correctAnswer: 'false' })
    );
    expect(falseItem.resolvedCorrectAnswer).toBe('False');
    expect(gradeExamItem({ ...falseItem, userAnswer: '0' })).toBe(true);
  });

  it('grades letter answers against the SHUFFLED display order, not the bank order', () => {
    // With Math.random mocked to 0 the Fisher–Yates shuffle of
    // ['alpha','beta','gamma','delta'] deterministically yields
    // ['beta','gamma','delta','alpha'], so the letter the student picks resolves
    // through shuffledOptions: 'A' displays 'beta' (the correct text), 'B' displays
    // 'gamma' and grades wrong even though 'beta' was bank option B.
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const item = instantiateQuestionItem(
      makeQuestion({ options: ['alpha', 'beta', 'gamma', 'delta'], correctAnswer: 'beta' })
    );
    expect(item.shuffledOptions).toEqual(['beta', 'gamma', 'delta', 'alpha']);
    expect(item.resolvedCorrectAnswer).toBe('beta');
    expect(gradeExamItem({ ...item, userAnswer: 'A' })).toBe(true);
    expect(gradeExamItem({ ...item, userAnswer: 'B' })).toBe(false);
  });
});
