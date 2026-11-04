import { describe, it, expect } from 'vitest';
import {
  parseNumericAnswer,
  clampTolerance,
  gradeNumericAnswer,
  resolveCorrectAnswerToOption,
  gradeMcqAnswer,
  gradeTrueFalseAnswer,
  gradeMultiSelectAnswer,
  gradeFillBlankAnswer,
  gradeFillBlanksDetail,
  gradeMatchingPairs,
  countFillBlanks
} from './answerMatching';

describe('answerMatching engine', () => {
  describe('parseNumericAnswer', () => {
    it('parses basic integers and floating-point numbers', () => {
      expect(parseNumericAnswer(42)).toBe(42);
      expect(parseNumericAnswer('42')).toBe(42);
      expect(parseNumericAnswer('3.14159')).toBe(3.14159);
      expect(parseNumericAnswer('-12.5')).toBe(-12.5);
    });

    it('handles unicode minus signs', () => {
      expect(parseNumericAnswer('−15.2')).toBe(-15.2);
      expect(parseNumericAnswer('−0.05')).toBe(-0.05);
    });

    it('distinguishes comma thousands vs decimal commas', () => {
      // US format (comma thousands, dot decimal)
      expect(parseNumericAnswer('1,234.50')).toBe(1234.5);
      // European format (dot thousands, comma decimal)
      expect(parseNumericAnswer('1.234,50')).toBe(1234.5);
      // Decimal comma alone
      expect(parseNumericAnswer('1,5')).toBe(1.5);
      expect(parseNumericAnswer('0,25')).toBe(0.25);
      // Thousands comma alone
      expect(parseNumericAnswer('1,000')).toBe(1000);
      expect(parseNumericAnswer('10,000,000')).toBe(10000000);
    });

    it('parses simple fractions', () => {
      expect(parseNumericAnswer('3/4')).toBe(0.75);
      expect(parseNumericAnswer('-7/8')).toBe(-0.875);
      expect(parseNumericAnswer('12 / 5')).toBe(2.4);
      expect(parseNumericAnswer('1/3')).toBeCloseTo(0.333333, 5);
      expect(parseNumericAnswer('3/4 kg')).toBe(0.75);
    });

    it('parses LaTeX math delimiters, equation prefixes, and LaTeX fractions', () => {
      expect(parseNumericAnswer('$42.5$')).toBe(42.5);
      expect(parseNumericAnswer('$$-12$$')).toBe(-12);
      expect(parseNumericAnswer('x = 15')).toBe(15);
      expect(parseNumericAnswer('f(2) = -4.5')).toBe(-4.5);
      expect(parseNumericAnswer('\\frac{3}{4}')).toBe(0.75);
      expect(parseNumericAnswer('$-\\frac{7}{2}$')).toBe(-3.5);
      expect(parseNumericAnswer('\\sqrt{16}')).toBe(4);
    });

    it('parses scientific notation in various standard and superscript formats', () => {
      expect(parseNumericAnswer('1.5e-3')).toBe(0.0015);
      expect(parseNumericAnswer('2.4E4')).toBe(24000);
      expect(parseNumericAnswer('1.5 * 10^-3')).toBe(0.0015);
      expect(parseNumericAnswer('2.5 x 10^4')).toBe(25000);
      expect(parseNumericAnswer('3.2 * 10³')).toBe(3200);
      expect(parseNumericAnswer('4.5 × 10⁻²')).toBe(0.045);
    });

    it('extracts leading numbers with trailing physical units', () => {
      expect(parseNumericAnswer('42.5 N')).toBe(42.5);
      expect(parseNumericAnswer('12.8 m/s')).toBe(12.8);
      expect(parseNumericAnswer('9.81 m/s^2')).toBe(9.81);
      expect(parseNumericAnswer('85%')).toBe(85);
      expect(parseNumericAnswer('360 degrees')).toBe(360);
    });

    it('returns null on invalid or non-numeric input', () => {
      expect(parseNumericAnswer('')).toBeNull();
      expect(parseNumericAnswer('   ')).toBeNull();
      expect(parseNumericAnswer(null)).toBeNull();
      expect(parseNumericAnswer(undefined)).toBeNull();
      expect(parseNumericAnswer('unknown text')).toBeNull();
      expect(parseNumericAnswer('N/A')).toBeNull();
    });
  });

  describe('clampTolerance', () => {
    it('returns default tolerance when empty or missing', () => {
      expect(clampTolerance(undefined)).toBe(0.05);
      expect(clampTolerance(null)).toBe(0.05);
      expect(clampTolerance('')).toBe(0.05);
    });

    it('converts whole percentages to fractional decimals', () => {
      expect(clampTolerance(5)).toBe(0.05);
      expect(clampTolerance(10)).toBe(0.1);
      expect(clampTolerance('5%')).toBe(0.05);
      expect(clampTolerance('2')).toBe(0.02);
    });

    it('preserves valid fractional tolerances', () => {
      expect(clampTolerance(0.02)).toBe(0.02);
      expect(clampTolerance(0.001)).toBe(0.001);
    });

    it('parses %-suffixed strings at their true value (0.5% -> 0.005)', () => {
      expect(clampTolerance('0.5%')).toBe(0.005);
      expect(clampTolerance('5%')).toBe(0.05);
      expect(clampTolerance('0.1%')).toBe(0.001);
    });

    it('keeps non-% tolerances and floor/clamp boundaries unchanged', () => {
      expect(clampTolerance('5')).toBe(0.05);
      expect(clampTolerance(5)).toBe(0.05);
      expect(clampTolerance('0.0001%')).toBe(0.0001); // floor applies after % scaling
      expect(clampTolerance('80%')).toBe(0.5); // clamp applies after % scaling
    });

    it('clamps values to safe bounds [0.0001, 0.5]', () => {
      expect(clampTolerance(0.000001)).toBe(0.0001);
      expect(clampTolerance(80)).toBe(0.5); // 80 -> 0.8 clamped to 0.5
    });
  });

  describe('gradeNumericAnswer', () => {
    it('grades answers within relative tolerance', () => {
      // 100 with 5% tol allows [95, 105]
      expect(gradeNumericAnswer(103, 100, 0.05)).toBe(true);
      expect(gradeNumericAnswer(96, 100, 0.05)).toBe(true);
      expect(gradeNumericAnswer(106, 100, 0.05)).toBe(false);
      expect(gradeNumericAnswer(94, 100, 0.05)).toBe(false);
    });

    it('allows rounding slack when decimals are specified', () => {
      // 3.14 with 2 decimals has rounding slack of 0.5 * 10^-2 = 0.005
      expect(gradeNumericAnswer('3.14', 3.14159, 0.0001, 2)).toBe(true);
      expect(gradeNumericAnswer('3.142', 3.14159, 0.0001, 3)).toBe(true);
    });

    it('handles student inputs with units and fractions', () => {
      expect(gradeNumericAnswer('1/2', 0.5)).toBe(true);
      expect(gradeNumericAnswer('42.5 N', 42.5)).toBe(true);
      expect(gradeNumericAnswer('1.5e-3', 0.0015)).toBe(true);
    });

    it('returns false when student input is unparseable', () => {
      expect(gradeNumericAnswer('not a number', 42)).toBe(false);
    });
  });

  describe('resolveCorrectAnswerToOption', () => {
    const sampleOptions = [
      'Option A: Linear equation',
      'Option B: Quadratic equation',
      'Option C: Exponential decay',
      'Option D: Sinusoidal wave'
    ];

    it('matches exact option string', () => {
      expect(resolveCorrectAnswerToOption('Option A: Linear equation', sampleOptions)).toBe(
        'Option A: Linear equation'
      );
    });

    it('matches case-insensitively with normalized spaces', () => {
      expect(resolveCorrectAnswerToOption('option b: quadratic equation', sampleOptions)).toBe(
        'Option B: Quadratic equation'
      );
    });

    it('resolves letter-only answers', () => {
      expect(resolveCorrectAnswerToOption('A', sampleOptions)).toBe(sampleOptions[0]);
      expect(resolveCorrectAnswerToOption('B', sampleOptions)).toBe(sampleOptions[1]);
      expect(resolveCorrectAnswerToOption('(C)', sampleOptions)).toBe(sampleOptions[2]);
      expect(resolveCorrectAnswerToOption('Option D', sampleOptions)).toBe(sampleOptions[3]);
      expect(resolveCorrectAnswerToOption('B.', sampleOptions)).toBe(sampleOptions[1]);
    });

    it('matches unprefixed target against prefixed options', () => {
      const prefixed = ['A) Helium', 'B) Hydrogen', 'C) Oxygen'];
      expect(resolveCorrectAnswerToOption('Hydrogen', prefixed)).toBe('B) Hydrogen');
    });

    it('returns the raw empty string for empty answer keys instead of defaulting to option A', () => {
      expect(resolveCorrectAnswerToOption('', sampleOptions)).toBe('');
      expect(resolveCorrectAnswerToOption('   ', sampleOptions)).toBe('');
    });
  });

  describe('gradeMcqAnswer', () => {
    const options = ['Mercury', 'Venus', 'Earth', 'Mars'];

    it('grades correctly when student selects matching letter or full text', () => {
      expect(gradeMcqAnswer('Earth', 'Earth', options)).toBe(true);
      expect(gradeMcqAnswer('C', 'Earth', options)).toBe(true);
      expect(gradeMcqAnswer('(C)', 'Earth', options)).toBe(true);
      expect(gradeMcqAnswer('Mars', 'Earth', options)).toBe(false);
      expect(gradeMcqAnswer('A', 'Earth', options)).toBe(false);
    });

    it('is whitespace and case insensitive', () => {
      expect(gradeMcqAnswer('  earth  ', 'Earth', options)).toBe(true);
      expect(gradeMcqAnswer('"Earth"', 'Earth', options)).toBe(true);
    });
  });

  describe('gradeTrueFalseAnswer', () => {
    it('accepts variations of True and False', () => {
      expect(gradeTrueFalseAnswer('True', 'True')).toBe(true);
      expect(gradeTrueFalseAnswer('true', 'True')).toBe(true);
      expect(gradeTrueFalseAnswer('T', 'True')).toBe(true);
      expect(gradeTrueFalseAnswer('yes', 'True')).toBe(true);
      expect(gradeTrueFalseAnswer('1', 'True')).toBe(true);

      expect(gradeTrueFalseAnswer('False', 'False')).toBe(true);
      expect(gradeTrueFalseAnswer('false', 'False')).toBe(true);
      expect(gradeTrueFalseAnswer('F', 'False')).toBe(true);
      expect(gradeTrueFalseAnswer('no', 'False')).toBe(true);
      expect(gradeTrueFalseAnswer('0', 'False')).toBe(true);

      expect(gradeTrueFalseAnswer('False', 'True')).toBe(false);
      expect(gradeTrueFalseAnswer('True', 'False')).toBe(false);
    });
  });

  describe('gradeMultiSelectAnswer', () => {
    const options = ['Red', 'Green', 'Blue', 'Yellow'];

    it('grades multi-select answers requiring all correct options', () => {
      const correct = ['Red', 'Blue'];
      expect(gradeMultiSelectAnswer(['Red', 'Blue'], correct, options)).toBe(true);
      expect(gradeMultiSelectAnswer(['Blue', 'Red'], correct, options)).toBe(true);
      expect(gradeMultiSelectAnswer(['A', 'C'], correct, options)).toBe(true);

      expect(gradeMultiSelectAnswer(['Red'], correct, options)).toBe(false);
      expect(gradeMultiSelectAnswer(['Red', 'Blue', 'Yellow'], correct, options)).toBe(false);
    });

    it('handles comma-separated and JSON string formats', () => {
      const correct = ['Red', 'Blue'];
      expect(gradeMultiSelectAnswer('Red, Blue', correct, options)).toBe(true);
      expect(gradeMultiSelectAnswer('["Red", "Blue"]', correct, options)).toBe(true);
      expect(gradeMultiSelectAnswer('A, C', correct, options)).toBe(true);
      expect(gradeMultiSelectAnswer('Red, Green', correct, options)).toBe(false);
    });
  });

  describe('gradeFillBlankAnswer', () => {
    it('accepts any listed variant, case-insensitively, without fuzzy spelling', () => {
      expect(gradeFillBlankAnswer('Newton', ['newton', 'N'])).toBe(true);
      expect(gradeFillBlankAnswer('  N  ', ['newton', 'N'])).toBe(true);
      expect(gradeFillBlankAnswer('neuton', ['newton', 'N'])).toBe(false);
    });

    it('counts [[blank]] markers and grades several blanks positionally', () => {
      expect(countFillBlanks('The [[blank]] of [[blank]]')).toBe(2);
      const detail = gradeFillBlanksDetail(['red', 'blue'], ['red', 'blue'], 2);
      expect(detail).toEqual({ correctCount: 2, total: 2 });
      expect(gradeFillBlankAnswer(['red', 'green'], ['red', 'blue'], 2)).toBe(false);
    });

    it('grades a numeric blank with tolerance', () => {
      expect(gradeFillBlankAnswer('9.81', '9.8', 1, 0.05)).toBe(true);
    });
  });

  describe('gradeMatchingPairs', () => {
    it('scores each left against the expected right', () => {
      const pairs = [
        { left: 'H2O', right: 'water' },
        { left: 'CO2', right: 'carbon dioxide' }
      ];
      expect(gradeMatchingPairs(['water', 'carbon dioxide'], pairs)).toEqual({
        correct: 2,
        total: 2
      });
      expect(gradeMatchingPairs(['water', 'oxygen'], pairs).correct).toBe(1);
    });
  });
});
