import { describe, expect, it } from 'vitest';
import {
  buildRequestedTypePolicy,
  enforceRequestedTypes,
  isPlainNumericAnswer
} from './typeEnforcement';

const mcq = (over: Record<string, any> = {}) => ({
  type: 'mcq_single',
  questionText: 'Which law applies?',
  options: ['Faraday', 'Ohm', 'Lenz', 'Gauss'],
  correctAnswer: 'Faraday',
  ...over
});

describe('isPlainNumericAnswer', () => {
  it('accepts plain numbers', () => {
    expect(isPlainNumericAnswer('42')).toBe(true);
    expect(isPlainNumericAnswer('-3.25')).toBe(true);
    expect(isPlainNumericAnswer('1.5e-3')).toBe(true);
    expect(isPlainNumericAnswer(1820)).toBe(true);
  });

  it('accepts a number with a trailing unit', () => {
    expect(isPlainNumericAnswer('1820 J')).toBe(true);
    expect(isPlainNumericAnswer('9.81 m/s^2')).toBe(true);
  });

  it('accepts a dollar-wrapped number', () => {
    expect(isPlainNumericAnswer('$42.5$')).toBe(true);
  });

  it('rejects intervals and sets (the fill-in-the-blank trap)', () => {
    expect(isPlainNumericAnswer('(-\\infty, 3]')).toBe(false);
    expect(isPlainNumericAnswer('[3, \\infty)')).toBe(false);
    expect(isPlainNumericAnswer('{1, 2, 3}')).toBe(false);
  });

  it('rejects algebraic expressions', () => {
    expect(isPlainNumericAnswer('2x + 1')).toBe(false);
    expect(isPlainNumericAnswer('x^2 - 4')).toBe(false);
    expect(isPlainNumericAnswer('x > 5')).toBe(false);
  });

  it('rejects prose and empties', () => {
    expect(isPlainNumericAnswer('none of the above')).toBe(false);
    expect(isPlainNumericAnswer('')).toBe(false);
    expect(isPlainNumericAnswer('   ')).toBe(false);
    expect(isPlainNumericAnswer(null)).toBe(false);
    expect(isPlainNumericAnswer(undefined)).toBe(false);
  });

  it('rejects ranges written with a dash between numbers', () => {
    expect(isPlainNumericAnswer('3 - 5')).toBe(false);
  });
});

describe('buildRequestedTypePolicy', () => {
  it('always accepts every explicitly requested type', () => {
    const policy = buildRequestedTypePolicy(['mcq_single', 'true_false']);
    expect(policy.accepted.has('mcq_single')).toBe(true);
    expect(policy.accepted.has('true_false')).toBe(true);
    expect(policy.accepted.has('numerical')).toBe(false);
  });

  it('offers a true_false → mcq_single coercion for MCQ-only requests', () => {
    const policy = buildRequestedTypePolicy(['mcq_single']);
    expect(policy.coercions.some((c) => c.from === 'true_false' && c.to === 'mcq_single')).toBe(
      true
    );
  });

  it('does not coerce true_false when it was requested', () => {
    const policy = buildRequestedTypePolicy(['mcq_single', 'true_false']);
    expect(policy.coercions.some((c) => c.from === 'true_false')).toBe(false);
  });
});

describe('enforceRequestedTypes — MCQ only', () => {
  const requested = ['mcq_single'];

  it('keeps a valid MCQ', () => {
    const r = enforceRequestedTypes([mcq()], requested);
    expect(r.kept).toHaveLength(1);
    expect(r.dropped).toHaveLength(0);
  });

  it('drops a numerical item the student never asked for (the reported bug)', () => {
    const r = enforceRequestedTypes(
      [mcq(), { type: 'numerical', questionText: 'Compute the force', correctAnswer: '42' }],
      requested
    );
    expect(r.kept).toHaveLength(1);
    expect(r.kept[0].type).toBe('mcq_single');
    expect(r.dropped).toHaveLength(1);
    expect(r.dropped[0].declaredType).toBe('numerical');
    expect(r.dropped[0].reason).toContain('not requested');
  });

  it('drops a fill_in_the_blank item', () => {
    const r = enforceRequestedTypes(
      [{ type: 'fill_in_the_blank', questionText: 'The unit is ___', correctAnswer: 'joule' }],
      requested
    );
    expect(r.kept).toHaveLength(0);
    expect(r.dropped[0].reason).toContain('fill_in_the_blank');
  });

  it('drops parametric when only MCQ was requested', () => {
    const r = enforceRequestedTypes(
      [
        {
          type: 'parametric',
          questionText: 'Compute $m a$ when $m={{m}}$',
          parametricSpec: { variables: { m: { min: 1, max: 5, step: 1 } }, answerFormula: 'm' }
        }
      ],
      requested
    );
    expect(r.kept).toHaveLength(0);
  });

  it('drops an MCQ with fewer than two options', () => {
    const r = enforceRequestedTypes([mcq({ options: ['only one'] })], requested);
    expect(r.kept).toHaveLength(0);
    expect(r.dropped[0].reason).toContain('at least two options');
  });

  it('drops a question with no type at all', () => {
    const r = enforceRequestedTypes([{ questionText: 'No type here' }], requested);
    expect(r.kept).toHaveLength(0);
    expect(r.dropped[0].reason).toContain('no "type" field');
  });

  it('coerces a two-option true/false item into an MCQ instead of dropping it', () => {
    const r = enforceRequestedTypes(
      [mcq({ type: 'true_false', options: ['True', 'False'], correctAnswer: 'True' })],
      requested
    );
    expect(r.kept).toHaveLength(1);
    expect(r.kept[0].type).toBe('mcq_single');
    expect(r.coerced[0]).toMatchObject({ from: 'true_false', to: 'mcq_single' });
  });

  it('does not mutate the original question objects', () => {
    const original = mcq({ type: 'true_false', options: ['True', 'False'], correctAnswer: 'True' });
    enforceRequestedTypes([original], requested);
    expect(original.type).toBe('true_false');
  });
});

describe('enforceRequestedTypes — numerical only', () => {
  const requested = ['numerical'];

  it('keeps a plain numeric answer', () => {
    const r = enforceRequestedTypes(
      [{ type: 'numerical', questionText: 'Compute', correctAnswer: '42.5' }],
      requested
    );
    expect(r.kept).toHaveLength(1);
  });

  it('drops an interval answer mislabelled as numerical', () => {
    const r = enforceRequestedTypes(
      [{ type: 'numerical', questionText: 'Find the domain', correctAnswer: '(-\\infty, 3]' }],
      requested
    );
    expect(r.kept).toHaveLength(0);
    expect(r.dropped[0].reason).toContain('not a plain number');
  });

  it('drops an MCQ when only numerical was requested', () => {
    const r = enforceRequestedTypes([mcq()], requested);
    expect(r.kept).toHaveLength(0);
  });
});

describe('enforceRequestedTypes — parametric', () => {
  const requested = ['parametric'];

  it('keeps a parametric item with a template', () => {
    const r = enforceRequestedTypes(
      [
        {
          type: 'parametric',
          questionText: 'Compute $m a$ when $m={{m}}$ and $a={{a}}$',
          parametricSpec: {
            variables: {
              m: { min: 1, max: 5, step: 1 },
              a: { min: 1, max: 9, step: 1 }
            },
            answerFormula: 'm * a'
          }
        }
      ],
      requested
    );
    expect(r.kept).toHaveLength(1);
  });

  it('drops a parametric item with no formula', () => {
    const r = enforceRequestedTypes(
      [
        {
          type: 'parametric',
          questionText: 'Compute',
          parametricSpec: { variables: { m: { min: 1, max: 5, step: 1 } } }
        }
      ],
      requested
    );
    expect(r.kept).toHaveLength(0);
    expect(r.dropped[0].reason).toContain('no usable template');
  });

  it('drops a parametric item with no variables', () => {
    const r = enforceRequestedTypes(
      [{ type: 'parametric', questionText: 'x', parametricSpec: { answerFormula: '10' } }],
      requested
    );
    expect(r.kept).toHaveLength(0);
  });
});

describe('enforceRequestedTypes — mixed and edge cases', () => {
  it('keeps every requested type in a mixed request', () => {
    const r = enforceRequestedTypes(
      [
        mcq(),
        { type: 'numerical', questionText: 'n', correctAnswer: '3' },
        {
          type: 'parametric',
          questionText: 'p ${{x}}$',
          parametricSpec: { variables: { x: { min: 1, max: 2, step: 1 } }, answerFormula: 'x' }
        }
      ],
      ['mcq_single', 'numerical', 'parametric']
    );
    expect(r.kept).toHaveLength(3);
  });

  it('passes everything through when nothing was requested', () => {
    const input = [mcq(), { type: 'weird', questionText: 'x' }];
    const r = enforceRequestedTypes(input, []);
    expect(r.kept).toHaveLength(2);
    expect(r.dropped).toHaveLength(0);
  });

  it('reports every dropped question so the caller can replenish', () => {
    const r = enforceRequestedTypes(
      [
        { type: 'fill_in_the_blank', questionText: 'a' },
        { type: 'numerical', questionText: 'b', correctAnswer: '1' },
        mcq()
      ],
      ['mcq_single']
    );
    expect(r.dropped).toHaveLength(2);
    expect(r.kept).toHaveLength(1);
  });

  it('never throws on malformed entries', () => {
    const r = enforceRequestedTypes([null as any, undefined as any, {}, mcq()], ['mcq_single']);
    expect(() => r).not.toThrow();
    expect(r.kept).toHaveLength(1);
  });

  it('does not rewrite fill_blank or short_answer into numerical', () => {
    const r = enforceRequestedTypes(
      [
        { type: 'fill_blank', questionText: 'The unit is [[blank]]', correctAnswer: 'joule' },
        {
          type: 'short_answer',
          questionText: 'Define force.',
          rubric: [{ keyword: 'mass', weight: 1 }]
        }
      ],
      ['numerical']
    );
    expect(r.kept).toHaveLength(0);
    expect(r.dropped.every((d) => d.reason.includes('not requested'))).toBe(true);
    expect(r.coerced).toHaveLength(0);
  });

  it('keeps fill_blank when it was requested, including fill_in_the_blank aliases', () => {
    const r = enforceRequestedTypes(
      [
        {
          type: 'fill_in_the_blank',
          questionText: 'The unit is [[blank]]',
          correctAnswer: 'joule'
        },
        { type: 'fill_blank', questionText: 'g is [[blank]]', correctAnswer: '9.8' }
      ],
      ['fill_blank']
    );
    expect(r.kept).toHaveLength(2);
    expect(r.kept.every((q) => q.type === 'fill_blank')).toBe(true);
    expect(r.kept.some((q) => q.type === 'numerical')).toBe(false);
  });

  it('rejects a made-up type with an explicit unknown-type reason', () => {
    const r = enforceRequestedTypes([{ type: 'essay', questionText: 'Discuss.' }], ['mcq_single']);
    expect(r.kept).toHaveLength(0);
    expect(r.dropped[0].reason).toMatch(/Unknown type/i);
  });
});
