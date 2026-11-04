import { describe, it, expect } from 'vitest';
import {
  normalizeQuestionRecord,
  validateQuestionRecord,
  isQuestionHealthy,
  UnknownQuestionTypeError,
  resolveQuestionType
} from './questionQuality';
import type { QuestionRecord } from '../db/database';

describe('questionQuality audit and normalization engine', () => {
  describe('normalizeQuestionRecord', () => {
    it('rejects an unknown type instead of silently rewriting it to mcq_single', () => {
      expect(() =>
        normalizeQuestionRecord({ type: 'essay', questionText: 'Discuss the experiment.' })
      ).toThrow(UnknownQuestionTypeError);
      expect(() => resolveQuestionType({ type: 'fill_in_the_blank' })).not.toThrow();
      expect(resolveQuestionType({ type: 'fill_in_the_blank' })).toBe('fill_blank');
      expect(() => resolveQuestionType({ type: 'made_up_kind' })).toThrow(/Unknown question type/);
    });

    it('preserves fill_blank, matching and short_answer types', () => {
      expect(
        normalizeQuestionRecord({
          type: 'fill_blank',
          questionText: 'The unit is [[blank]]',
          correctAnswer: 'newton'
        }).type
      ).toBe('fill_blank');
      expect(
        normalizeQuestionRecord({
          type: 'matching',
          questionText: 'Match',
          pairs: [
            { left: 'H2O', right: 'water' },
            { left: 'NaCl', right: 'salt' }
          ]
        }).type
      ).toBe('matching');
      expect(
        normalizeQuestionRecord({
          type: 'short_answer',
          questionText: 'Define force.',
          rubric: [{ keyword: 'mass', weight: 1 }]
        }).type
      ).toBe('short_answer');
    });

    it('cleans prompt text and removes "Question prompt missing" artifacts', () => {
      const raw: any = {
        questionText: 'Question prompt missing Solve for x in $2x + 6 = 10$.'
      };
      const normalized = normalizeQuestionRecord(raw);
      expect(normalized.questionText).toBe('Solve for x in $2x + 6 = 10$.');
    });

    it('deduplicates options case-insensitively and resolves MCQ single correct answer', () => {
      const raw: any = {
        type: 'mcq_single',
        options: ['Option A', 'option a', 'Option B', 'Option C'],
        correctAnswer: 'B'
      };
      const normalized = normalizeQuestionRecord(raw);
      expect(normalized.options).toEqual(['Option A', 'Option B', 'Option C']);
      expect(normalized.correctAnswer).toBe('Option B');
    });

    it('normalizes True/False questions ensuring standard options and boolean answer', () => {
      const raw: any = {
        type: 'true_false',
        correctAnswer: 'f'
      };
      const normalized = normalizeQuestionRecord(raw);
      expect(normalized.options).toEqual(['True', 'False']);
      expect(normalized.correctAnswer).toBe('False');
    });

    it('normalizes multi-select items from strings or arrays', () => {
      const raw: any = {
        type: 'mcq_multi',
        options: ['Newton', 'Einstein', 'Galileo', 'Curie'],
        correctAnswer: 'A, C'
      };
      const normalized = normalizeQuestionRecord(raw);
      expect(normalized.correctAnswer).toEqual(['Newton', 'Galileo']);
    });

    it('normalizes parametric spec formulas, stripping delimiters and fixing ranges', () => {
      const raw: any = {
        type: 'parametric',
        parametricSpec: {
          answerFormula: '$m * a + 10$',
          variables: {
            m: { min: 5, max: 2, step: 0.5 }, // inverted min/max
            a: { min: 9.8, max: 9.8, step: 0 } // min == max
          }
        }
      };
      const normalized = normalizeQuestionRecord(raw);
      expect(normalized.parametricSpec?.answerFormula).toBe('m * a + 10');
      // Inverted min/max should be swapped
      expect(normalized.parametricSpec?.variables.m.min).toBe(2);
      expect(normalized.parametricSpec?.variables.m.max).toBe(5);
      // Equal min/max should be expanded
      expect(normalized.parametricSpec?.variables.a.max).toBeGreaterThan(9.8);
    });

    it('normalizes solution steps into standard format', () => {
      const raw: any = {
        steps: ['State initial condition', { formula: 'F = m*a', desc: 'Apply Newton second law' }]
      };
      const normalized = normalizeQuestionRecord(raw);
      expect(normalized.steps).toHaveLength(2);
      expect(normalized.steps[0].title).toBe('Step 1');
      expect(normalized.steps[0].explanation).toBe('State initial condition');
      expect(normalized.steps[1].formula).toBe('F = m*a');
      expect(normalized.steps[1].explanation).toBe('Apply Newton second law');
    });

    it('repairs parametric questions with array variables, implicit multiplication, and template placeholders', () => {
      const raw: any = {
        type: 'parametric',
        questionText: 'Evaluate $f(x) = {{a}}x + {{b}}$ at $x = {{x}}$.',
        parametricSpec: {
          formula: 'y = {{a}}x + {{b}}',
          variables: [
            { name: 'a', min: 2, max: 8, step: 1 },
            { name: 'b', min: 1, max: 10, step: 1 }
          ]
        }
      };
      const normalized = normalizeQuestionRecord(raw);
      const report = validateQuestionRecord(normalized);
      expect(report.healthy).toBe(true);
      expect(normalized.parametricSpec?.variables.a).toBeDefined();
      expect(normalized.parametricSpec?.variables.b).toBeDefined();
      expect(normalized.parametricSpec?.variables.x).toBeDefined();
    });

    it('salvages numerical questions that include MCQ options and symbolic answers into mcq_single', () => {
      const raw: any = {
        type: 'numerical',
        questionText: 'Find the domain of $f(x) = \\frac{1}{x - 3}$.',
        options: [
          '$(-\\infty, 3) \\cup (3, \\infty)$',
          '$[3, \\infty)$',
          '$(-\\infty, 3]$',
          'All real numbers'
        ],
        correctAnswer: '$(-\\infty, 3) \\cup (3, \\infty)$'
      };
      const normalized = normalizeQuestionRecord(raw);
      const report = validateQuestionRecord(normalized);
      expect(normalized.type).toBe('mcq_single');
      expect(report.healthy).toBe(true);
    });

    it('extracts clean text from option objects instead of producing [object Object]', () => {
      const raw: any = {
        type: 'mcq_single',
        questionText: 'What is the domain of $f(x) = \\sqrt{x - 3}$?',
        options: [
          { id: 'A', text: '$[3, \\infty)$' },
          { id: 'B', text: '$(3, \\infty)$' },
          { id: 'C', text: '$(-\\infty, 3]$' },
          { id: 'D', text: '$(-\\infty, \\infty)$' }
        ],
        correctAnswer: { id: 'A', text: '$[3, \\infty)$' }
      };
      const normalized = normalizeQuestionRecord(raw);
      expect(normalized.options).toEqual([
        '$[3, \\infty)$',
        '$(3, \\infty)$',
        '$(-\\infty, 3]$',
        '$(-\\infty, \\infty)$'
      ]);
      expect(normalized.correctAnswer).toBe('$[3, \\infty)$');
      expect(validateQuestionRecord(normalized).healthy).toBe(true);
    });

    it('repairs previously corrupted [object Object] / Alternative Option domain questions', () => {
      const raw: any = {
        type: 'mcq_single',
        questionText: 'What is the domain of the function f(x) = sqrt(x - 3)?',
        options: ['Alternative Option', '[object Object]'],
        correctAnswer: '[object Object]'
      };
      const normalized = normalizeQuestionRecord(raw);
      expect(normalized.options).toHaveLength(4);
      expect(normalized.correctAnswer).toBe('$[3, \\infty)$');
      expect(normalized.steps.length).toBeGreaterThanOrEqual(3);
      expect(normalized.translations?.my?.questionText).toBeTruthy();
      expect(validateQuestionRecord(normalized).healthy).toBe(true);
    });
  });

  describe('validateQuestionRecord', () => {
    it('flags empty prompts as invalid and unhealthy', () => {
      const q: any = {
        questionText: '   ',
        type: 'numerical',
        correctAnswer: '42'
      };
      const result = validateQuestionRecord(q);
      expect(result.valid).toBe(false);
      expect(result.healthy).toBe(false);
      expect(result.issues).toContain('Question prompt is empty.');
    });

    it('validates MCQ single-select options and answer alignment', () => {
      const q: any = {
        questionText: 'What is the powerhouse of the cell?',
        type: 'mcq_single',
        options: ['Nucleus', 'Mitochondria'],
        correctAnswer: 'Ribosome' // Not in options
      };
      const result = validateQuestionRecord(q);
      expect(result.valid).toBe(false);
      expect(
        result.issues.some((i) => i.includes('does not match any of the provided options'))
      ).toBe(true);
    });

    it('detects syntax errors in parametric formulas', () => {
      const q: any = {
        questionText: 'Calculate force',
        type: 'parametric',
        parametricSpec: {
          answerFormula: 'm * * a +',
          variables: { m: { min: 1, max: 10, step: 1 }, a: { min: 1, max: 10, step: 1 } }
        }
      };
      const result = validateQuestionRecord(q);
      expect(result.healthy).toBe(false);
      expect(result.issues.some((i) => i.includes('invalid mathematical syntax'))).toBe(true);
    });

    it('detects undeclared variables in parametric formulas', () => {
      const q: any = {
        questionText: 'Calculate kinetic energy',
        type: 'parametric',
        parametricSpec: {
          answerFormula: '0.5 * m * v^2',
          variables: { m: { min: 1, max: 10, step: 1 } } // 'v' is missing!
        }
      };
      const result = validateQuestionRecord(q);
      expect(result.valid).toBe(false);
      expect(result.issues.some((i) => i.includes('undeclared variable(s): v'))).toBe(true);
    });

    it('passes completely valid questions', () => {
      const q: QuestionRecord = {
        id: 'q-test-1',
        bankId: 'bank-1',
        serialCode: 'PHY-M01',
        type: 'mcq_single',
        topic: 'Mechanics',
        difficulty: 'exam_level',
        questionText: 'What is Newton second law?',
        options: ['F = m*a', 'E = m*c^2', 'V = I*R', 'P = W/t'],
        correctAnswer: 'F = m*a',
        steps: [{ title: 'Step 1', formula: 'F = m*a', explanation: 'By definition' }],
        stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
        createdAt: Date.now()
      };
      const result = validateQuestionRecord(q);
      expect(result.valid).toBe(true);
      expect(result.healthy).toBe(true);
      expect(result.issues).toHaveLength(0);
    });
  });

  describe('isQuestionHealthy', () => {
    it('returns false if question is flagged as reported by instructor or student', () => {
      const q: any = {
        questionText: 'Valid question',
        type: 'numerical',
        correctAnswer: '10',
        reported: true
      };
      expect(isQuestionHealthy(q)).toBe(false);
    });

    it('returns true if question has no fatal issues and is not reported', () => {
      const q: any = {
        questionText: 'What is 5 + 5?',
        type: 'numerical',
        correctAnswer: '10',
        reported: false
      };
      expect(isQuestionHealthy(q)).toBe(true);
    });

    it('returns false when correctAnswer does not match any option (fatal)', () => {
      const q: any = {
        questionText: 'What is the powerhouse of the cell?',
        type: 'mcq_single',
        options: ['Nucleus', 'Mitochondria'],
        correctAnswer: 'Ribosome'
      };
      const result = validateQuestionRecord(q);
      expect(result.healthy).toBe(false);
      expect(
        result.issues.some((i) => i.includes('does not match any of the provided options'))
      ).toBe(true);
      expect(isQuestionHealthy(q)).toBe(false);
    });

    it('returns false when correctAnswer is an empty string (no silent option-A default)', () => {
      const q: any = {
        questionText: 'What is the powerhouse of the cell?',
        type: 'mcq_single',
        options: ['Nucleus', 'Mitochondria'],
        correctAnswer: ''
      };
      const result = validateQuestionRecord(q);
      expect(result.healthy).toBe(false);
      expect(
        result.issues.some((i) => i.includes('does not match any of the provided options'))
      ).toBe(true);
      expect(isQuestionHealthy(q)).toBe(false);
    });
  });
});

describe('grading integrity (improve round 2, plan 014)', () => {
  describe('mcq_multi correct answers', () => {
    it('flags a stale option label as fatal', () => {
      const q: any = {
        questionText: 'Select all prime numbers.',
        type: 'mcq_multi',
        options: ['2', '3', '4', '5'],
        correctAnswer: ['2', '7'] // 7 is not among the options
      };
      const result = validateQuestionRecord(q);
      expect(result.healthy).toBe(false);
      expect(
        result.issues.some(
          (i) =>
            i.includes('Multi-select correct answer') &&
            i.includes('does not match any of the provided options')
        )
      ).toBe(true);
      expect(isQuestionHealthy(q)).toBe(false);
    });

    it('accepts a fully matched multi-select answer', () => {
      const q: any = {
        questionText: 'Select all prime numbers.',
        type: 'mcq_multi',
        options: ['2', '3', '4', '5'],
        correctAnswer: ['2', '5']
      };
      const result = validateQuestionRecord(q);
      expect(result.issues.filter((i) => i.includes('Multi-select correct answer'))).toEqual([]);
      expect(result.healthy).toBe(true);
    });
  });

  describe('parametric formula sample evaluation', () => {
    const baseSpec = {
      variables: {
        m: { min: 1, max: 10, step: 1 },
        n: { min: 1, max: 10, step: 1 }
      }
    };

    it('flags a syntactically valid formula whose sample evaluation is NaN', () => {
      const q: any = {
        questionText: 'Compute sqrt(m - n - 1).',
        type: 'parametric',
        parametricSpec: { ...baseSpec, answerFormula: 'sqrt(m - n - 1)' }
      };
      const result = validateQuestionRecord(q);
      expect(result.healthy).toBe(false);
      expect(
        result.issues.some((i) => i.includes('evaluates to NaN at sample variable values'))
      ).toBe(true);
      expect(isQuestionHealthy(q)).toBe(false);
    });

    it('accepts a formula that evaluates finitely at sample values', () => {
      const q: any = {
        questionText: 'Compute m * n.',
        type: 'parametric',
        parametricSpec: { ...baseSpec, answerFormula: 'm * n' }
      };
      const result = validateQuestionRecord(q);
      expect(result.issues.filter((i) => i.includes('NaN'))).toEqual([]);
      expect(result.healthy).toBe(true);
    });
  });
});
