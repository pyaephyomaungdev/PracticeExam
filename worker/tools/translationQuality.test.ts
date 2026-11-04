import { describe, expect, it } from 'vitest';
import { mergeValidatedTranslations, validateTranslation } from './translationQuality';

const source = {
  questionText: 'A sled of mass 10 kg accelerates from 6 m/s to 20 m/s. Find the net work.',
  options: ['1820 J', '1560 J', '2000 J', '182 J'],
  steps: [
    { title: 'Work-Energy Theorem', explanation: 'Net work equals change in kinetic energy.' },
    {
      title: 'Substitute values',
      explanation: 'Plug m, u, v into half m (v squared minus u squared).'
    },
    { title: 'Evaluate', explanation: 'The difference gives 1820 J.' }
  ]
};

const goodPayload = {
  questionText: 'ဒြပ်ထု 10 kg ရှိသော စွတ်ဖားတစ်ခုသည် 6 m/s မှ 20 m/s သို့ အရှိန်မြှင့်သည်။',
  options: ['1820 J', '1560 J', '2000 J', '182 J'],
  steps: [
    {
      title: 'အလုပ်-စွမ်းအင် သီအိုရမ်',
      explanation: 'စုစုပေါင်းအလုပ်သည် အရွေ့စွမ်းအင် ပြောင်းလဲမှုနှင့် ညီသည်။'
    },
    { title: 'တန်ဖိုးများ အစားထိုးခြင်း', explanation: 'm, u, v ကို ဖော်မြူလာထဲ ထည့်ပါ။' },
    { title: 'တွက်ချက်ခြင်း', explanation: 'ခြားနားချက်မှ 1820 J ရသည်။' }
  ]
};

describe('validateTranslation', () => {
  it('accepts a well-formed translation', () => {
    const result = validateTranslation(source, goodPayload);
    expect(result.ok).toBe(true);
    expect(result.issues).toHaveLength(0);
    expect(result.sanitized.options).toHaveLength(4);
    expect(result.sanitized.steps).toHaveLength(3);
  });

  it('rejects a payload with the wrong number of options (the silent-misalignment bug)', () => {
    const result = validateTranslation(source, { ...goodPayload, options: ['1820 J', '1560 J'] });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === 'option_count_mismatch')).toBe(true);
    // Dropped rather than kept, so answers cannot shift onto the wrong option.
    expect(result.sanitized.options).toBeUndefined();
  });

  it('rejects a payload with the wrong number of steps', () => {
    const result = validateTranslation(source, {
      ...goodPayload,
      steps: [{ title: 'အလုပ်-စွမ်းအင်', explanation: 'အလုပ်နှင့် စွမ်းအင်' }]
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === 'step_count_mismatch')).toBe(true);
    expect(result.sanitized.steps).toBeUndefined();
  });

  it('rejects a missing question text', () => {
    const result = validateTranslation(source, { options: goodPayload.options });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === 'missing_question_text')).toBe(true);
  });

  it('rejects a non-object payload', () => {
    expect(validateTranslation(source, null).ok).toBe(false);
    expect(validateTranslation(source, 'text').ok).toBe(false);
    expect(validateTranslation(source, [1, 2, 3]).ok).toBe(false);
  });

  it('flags text that was never actually translated', () => {
    const result = validateTranslation(source, {
      questionText: source.questionText,
      options: source.options,
      steps: goodPayload.steps
    });
    expect(result.issues.some((i) => i.code === 'untranslated')).toBe(true);
  });

  it('does not flag language-neutral math as untranslated', () => {
    const mathSource = { questionText: '$f(x) = \\sqrt{x - 3}$' };
    const result = validateTranslation(mathSource, { questionText: mathSource.questionText });
    expect(result.issues.some((i) => i.code === 'untranslated')).toBe(false);
  });

  it('keeps options whose translation is pure notation', () => {
    const mathSource = { questionText: 'Domain?', options: ['$[3, \\infty)$', '$(-\\infty, 3]$'] };
    const result = validateTranslation(mathSource, {
      questionText: 'ဒိုမိန်း ဘယ်လဲ။',
      options: ['$[3, \\infty)$', '$(-\\infty, 3]$']
    });
    expect(result.ok).toBe(true);
    expect(result.sanitized.options).toEqual(['$[3, \\infty)$', '$(-\\infty, 3]$']);
  });

  it('tolerates items that legitimately have no options or steps', () => {
    const result = validateTranslation(
      { questionText: 'Explain entropy.' },
      {
        questionText: 'အင်ထရိုပီကို ရှင်းပြပါ။'
      }
    );
    expect(result.ok).toBe(true);
  });
});

describe('mergeValidatedTranslations', () => {
  const questions = [
    { questionText: source.questionText, options: source.options, steps: source.steps },
    { questionText: 'Second question.', options: [], steps: [] }
  ];

  it('attaches only structurally valid translations', () => {
    const byIndex = new Map<number, Record<string, unknown>>([[0, { my: goodPayload }]]);
    const { merged, problems } = mergeValidatedTranslations(questions, byIndex, ['my']);
    expect((merged[0] as any).translations.my.options).toHaveLength(4);
    expect(problems).toHaveLength(0);
  });

  it('drops a translation with mismatched options and records the reason', () => {
    const byIndex = new Map<number, Record<string, unknown>>([
      [0, { my: { ...goodPayload, options: ['only one'] } }]
    ]);
    const { merged, problems } = mergeValidatedTranslations(questions, byIndex, ['my']);
    // questionText survived, so the stem is still translated but options fall back to English.
    const tr = (merged[0] as any).translations?.my;
    expect(tr?.options).toBeUndefined();
    expect(problems[0].issues.some((i) => i.code === 'option_count_mismatch')).toBe(true);
  });

  it('leaves questions untouched when the sub-agent omitted them', () => {
    const { merged } = mergeValidatedTranslations(questions, new Map(), ['my']);
    expect((merged[1] as any).translations).toBeUndefined();
  });

  it('handles every requested language independently', () => {
    const byIndex = new Map<number, Record<string, unknown>>([
      [0, { my: goodPayload, th: { questionText: '' } }]
    ]);
    const { merged, problems } = mergeValidatedTranslations(questions, byIndex, ['my', 'th']);
    const tr = (merged[0] as any).translations;
    expect(tr.my).toBeTruthy();
    expect(tr.th).toBeUndefined();
    expect(problems.some((p) => p.issues.some((i) => i.code === 'missing_question_text'))).toBe(
      true
    );
  });
});
