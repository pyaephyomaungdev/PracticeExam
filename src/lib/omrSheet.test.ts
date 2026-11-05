import { describe, expect, it } from 'vitest';
import type { InstantiatedExamItem, QuestionBankRecord } from '../db/database';
import { buildOmrSheetHtml, isOmrBubbleItem } from './omrSheet';

const bank: QuestionBankRecord = {
  id: 'bank1',
  code: 'PHY-101',
  title: 'Physics <Final> Revision',
  subject: 'Physics',
  description: '',
  outputLanguage: 'en',
  sourceSummary: '',
  questionCount: 4,
  parametricCount: 0,
  createdAt: 0,
  updatedAt: 0
};

function item(over: Partial<InstantiatedExamItem> = {}): InstantiatedExamItem {
  return {
    questionId: 'q1',
    serialCode: 'Q1',
    type: 'mcq_single',
    topic: 'Kinematics',
    difficulty: 'exam_level',
    renderedQuestionText: 'Pick one.',
    shuffledOptions: ['A', 'B', 'C', 'D'],
    resolvedCorrectAnswer: 'A',
    renderedSteps: [],
    flagged: false,
    ...over
  };
}

describe('isOmrBubbleItem', () => {
  it('bubbles only MCQ and true/false', () => {
    expect(isOmrBubbleItem({ type: 'mcq_single' })).toBe(true);
    expect(isOmrBubbleItem({ type: 'mcq_multi' })).toBe(true);
    expect(isOmrBubbleItem({ type: 'true_false' })).toBe(true);
    expect(isOmrBubbleItem({ type: 'numerical' })).toBe(false);
    expect(isOmrBubbleItem({ type: 'parametric' })).toBe(false);
    expect(isOmrBubbleItem({ type: 'fill_blank' })).toBe(false);
    expect(isOmrBubbleItem({ type: 'matching' })).toBe(false);
    expect(isOmrBubbleItem({ type: 'short_answer' })).toBe(false);
  });
});

describe('buildOmrSheetHtml', () => {
  const mixed = [
    item({ serialCode: 'Q1', type: 'mcq_single' }),
    item({
      questionId: 'q2',
      serialCode: 'Q2',
      type: 'numerical',
      shuffledOptions: [],
      resolvedCorrectAnswer: '9.8'
    }),
    item({
      questionId: 'q3',
      serialCode: 'Q3',
      type: 'true_false',
      shuffledOptions: ['True', 'False'],
      resolvedCorrectAnswer: 'True'
    }),
    item({
      questionId: 'q4',
      serialCode: 'Q4',
      type: 'matching',
      shuffledOptions: ['water', 'salt'],
      pairs: [
        { left: 'H2O', right: 'water' },
        { left: 'NaCl', right: 'salt' }
      ]
    }),
    item({
      questionId: 'q5',
      serialCode: 'Q5',
      type: 'fill_blank',
      shuffledOptions: [],
      resolvedCorrectAnswer: 'newton'
    }),
    item({
      questionId: 'q6',
      serialCode: 'Q6',
      type: 'short_answer',
      shuffledOptions: [],
      resolvedCorrectAnswer: '',
      rubric: [{ keyword: 'force', weight: 1 }]
    })
  ];

  it('prints a full A4 document with timing marks and a name grid', () => {
    const html = buildOmrSheetHtml({ bank, items: mixed });
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('OMR ANSWER SHEET');
    expect(html).toContain('Physics &lt;Final&gt; Revision');
    expect(html).toContain('Candidate no');
    expect(html).toContain('class="timing"');
    expect(html).toContain('href="/fonts/fonts.css"');
  });

  it('gives bubbles to MCQ/T-F only and a written sheet to the rest', () => {
    const html = buildOmrSheetHtml({ bank, items: mixed });
    expect(html).toContain('omr-oval');
    expect(html).toContain('>01<');
    expect(html).toContain('>03<');
    expect(html).not.toContain('>02</span>');
    expect(html).toContain('WRITTEN ANSWERS — DO NOT BUBBLE');
    expect(html).toContain('[Q2]');
    expect(html).toContain('[Q4]');
    expect(html).toContain('[Q5]');
    expect(html).toContain('[Q6]');
  });

  it('uses T/F ovals for true/false, not A–D', () => {
    const html = buildOmrSheetHtml({
      bank,
      items: [item({ type: 'true_false', shuffledOptions: ['True', 'False'] })]
    });
    expect(html).toContain('>T<');
    expect(html).toContain('>F<');
    expect(html).not.toContain('>A<');
  });

  it('fills columns in column-major order', () => {
    const items = Array.from({ length: 6 }, (_, i) =>
      item({
        questionId: `q${i + 1}`,
        serialCode: `Q${i + 1}`
      })
    );
    const html = buildOmrSheetHtml({ bank, items, columns: 2 });
    const cols = [...html.matchAll(/<ol class="omr-col">([\s\S]*?)<\/ol>/g)].map((m) => m[1]);
    expect(cols).toHaveLength(2);
    expect(cols[0]).toContain('>01<');
    expect(cols[0]).toContain('>03<');
    expect(cols[0]).not.toContain('>04<');
    expect(cols[1]).toContain('>04<');
    expect(cols[1]).toContain('>06<');
  });

  it('returns a fragment when asked, without a second doctype', () => {
    const html = buildOmrSheetHtml({ bank, items: mixed, fragment: true });
    expect(html).not.toContain('<!doctype html>');
    expect(html).toContain('class="omr-root"');
    expect(html).toContain('OMR ANSWER SHEET');
  });

  it('omits the name grid when asked', () => {
    const html = buildOmrSheetHtml({ bank, items: mixed, includeNameGrid: false });
    expect(html).not.toContain('Candidate no');
  });
});
