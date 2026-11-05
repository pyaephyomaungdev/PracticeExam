import { describe, expect, it } from 'vitest';
import type {
  ExamBlueprint,
  InstantiatedExamItem,
  QuestionBankRecord,
  QuestionRecord
} from '../db/database';
import { selectQuestionsForExam } from './parametricEngine';
import { buildMockPaperHtml } from './paperExport';
import { withTotalMarks } from './examBlueprints';

const bank: QuestionBankRecord = {
  id: 'bank1',
  code: 'PHY-101',
  title: 'Physics <Final> Revision',
  subject: 'Physics',
  description: '',
  outputLanguage: 'en',
  sourceSummary: '',
  questionCount: 3,
  parametricCount: 0,
  createdAt: 0,
  updatedAt: 0
};

function makeQuestion(overrides: Partial<QuestionRecord> = {}): QuestionRecord {
  return {
    id: 'q1',
    bankId: bank.id,
    serialCode: 'Q1',
    type: 'mcq_single',
    topic: 'Kinematics',
    difficulty: 'exam_level',
    questionText: 'What is $\\frac{1}{2} + \\frac{1}{2}$?',
    options: ['1', '1/2', '2'],
    correctAnswer: '1',
    steps: [
      {
        title: 'Add the fractions',
        formula: '\\frac{1}{2}+\\frac{1}{2}=1',
        explanation: 'Substitute $u = 0$.'
      }
    ],
    stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
    createdAt: 0,
    ...overrides
  };
}

async function paper(
  questions: QuestionRecord[],
  options?: Parameters<typeof buildMockPaperHtml>[2]
) {
  const items: InstantiatedExamItem[] = selectQuestionsForExam(
    questions,
    questions.length,
    'random'
  );
  return { items, html: await buildMockPaperHtml(bank, items, options) };
}

describe('buildMockPaperHtml', () => {
  it('builds a booklet header, numbered items and a marking scheme', async () => {
    const { items, html } = await paper(
      [
        makeQuestion(),
        makeQuestion({
          id: 'q2',
          serialCode: 'Q2',
          questionText: 'Give the magnitude in newtons.',
          options: [],
          correctAnswer: '10',
          type: 'numerical',
          unit: 'N'
        })
      ],
      { includeMarkingScheme: true }
    );
    expect(html).toContain('PRACTICE EXAMINATION');
    expect(html).toContain('Physics &lt;Final&gt; Revision');
    expect(html).toContain('TOTAL MARKS: 2');
    expect(html).toContain(`ITEM 1`);
    expect(html).toContain(`ITEM 2`);
    expect(items).toHaveLength(2);
    expect(html).toContain('Marking Scheme');
    expect(html).toContain('10');
    expect(html).toContain('Add the fractions');
  });

  it('renders MCQ options and answer spaces for numerical items', async () => {
    const { html } = await paper([
      makeQuestion(),
      makeQuestion({
        id: 'q2',
        serialCode: 'Q2',
        type: 'numerical',
        options: [],
        correctAnswer: '9.8',
        unit: 'm/s^2',
        questionText: 'Give g.'
      })
    ]);
    expect(html).toContain('class="options"');
    expect(html).toContain('answer-line');
    expect(html).toContain('m/s^2');
  });

  it('renders LaTeX with KaTeX in the main window', async () => {
    const { html } = await paper([makeQuestion()]);
    expect(html).toContain('class="katex"');
    expect(html).toContain('katex.min.css');
  });

  it('escapes hostile markup in bank content', async () => {
    const { html } = await paper([
      makeQuestion({
        questionText: '<script>alert(1)</script> What is 2+2?',
        options: ['<b>2</b>', '3']
      })
    ]);
    expect(html).not.toContain('<script>alert(1)');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;b&gt;2&lt;/b&gt;');
  });

  it('keeps Myanmar question text intact for the printed page', async () => {
    const { html } = await paper([
      makeQuestion({ questionText: 'အမြန်နှုန်းကို ရှာပါ။ $v = u + at$', topic: 'အခြေခံ ရူပေဗိ' })
    ]);
    expect(html).toContain('အမြန်နှုန်းကို ရှာပါ။');
    expect(html).toContain('href="/fonts/fonts.css"');
  });

  it('omits the marking scheme when asked to', async () => {
    const { html } = await paper([makeQuestion()], { includeMarkingScheme: false });
    expect(html).not.toContain('Marking Scheme');
  });

  it('prints a blank time line when no limit is given, and the minutes when given', async () => {
    const { html } = await paper([makeQuestion()]);
    expect(html).toContain('blank-line');
    expect(html).not.toContain('30 min');

    const timed = await buildMockPaperHtml(
      bank,
      selectQuestionsForExam([makeQuestion()], 1, 'random'),
      {
        timeLimitMin: 45
      }
    );
    expect(timed).toContain('45 min');
  });
});

describe('marking scheme default', () => {
  it('omits the answers unless explicitly requested', async () => {
    const withAnswers = (await paper([makeQuestion()], { includeMarkingScheme: true })).html;
    const studentCopy = (await paper([makeQuestion()])).html;
    expect(withAnswers).toContain('Marking Scheme');
    expect(studentCopy).not.toContain('Marking Scheme');
  });
});

const sectionedBlueprint: ExamBlueprint = withTotalMarks({
  id: 'test_paper',
  name: 'Test paper',
  negativeMarking: false,
  sections: [
    {
      id: 'A',
      label: 'Section A',
      title: 'Multiple Choice',
      questionTypes: ['mcq_single'],
      questionCount: 1,
      marksPerQuestion: 1,
      timeLimitMin: 20
    },
    {
      id: 'B',
      label: 'Section B',
      title: 'Short response',
      questionTypes: ['fill_blank', 'matching', 'short_answer'],
      questionCount: 3,
      marksPerQuestion: 2
    }
  ]
});

describe('sectioned booklet and new types', () => {
  it('prints section covers, a marks table, and real totals instead of one-mark copy', async () => {
    const questions = [
      makeQuestion(),
      makeQuestion({
        id: 'q2',
        serialCode: 'Q2',
        type: 'fill_blank',
        questionText: 'The SI unit of force is [[blank]].',
        options: [],
        correctAnswer: 'newton'
      }),
      makeQuestion({
        id: 'q3',
        serialCode: 'Q3',
        type: 'matching',
        questionText: 'Match each compound.',
        options: [],
        pairs: [
          { left: 'H2O', right: 'water' },
          { left: 'NaCl', right: 'salt' }
        ]
      }),
      makeQuestion({
        id: 'q4',
        serialCode: 'Q4',
        type: 'short_answer',
        questionText: 'Define force.',
        options: [],
        wordLimit: 40,
        rubric: [{ keyword: 'mass', weight: 1 }]
      })
    ];
    const items = selectQuestionsForExam(questions, questions.length, 'random', undefined, {
      blueprint: sectionedBlueprint
    });
    const html = await buildMockPaperHtml(bank, items, {
      blueprint: sectionedBlueprint,
      timeLimitMin: 90,
      includeMarkingScheme: true
    });
    expect(html).toContain('class="section-meta"');
    expect(html).toContain('justify-content: space-between');
    expect(html).toContain('<span>1 items · 20 minutes</span><span>1 marks</span>');
    expect(html).toContain('Section A — Multiple Choice');
    expect(html).toContain('20 minutes');
    expect(html).toContain('Section B — Short response');
    expect(html).toContain('Section A · Multiple Choice');
    expect(html).toContain('TOTAL 7 marks');
    expect(html).not.toContain('Each item carries one mark');
    expect(html).toContain('90 min');
    expect(html).toContain('Section A subtotal');
    expect(html).toContain('class="print-blank"');
    expect(html).toContain('class="matching"');
    expect(html).toContain('H2O → water');
    expect(html).toContain('about 40 words');
  });

  it('embeds an OMR fragment when asked and applies a two-column class', async () => {
    const { html } = await paper([makeQuestion(), makeQuestion({ id: 'q2', serialCode: 'Q2' })], {
      includeOmr: true,
      columns: 2
    });
    expect(html).toContain('OMR ANSWER SHEET');
    expect(html).toContain('class="omr-root"');
    expect(html).not.toMatch(/<section class="omr-embed">[\s\S]*<!doctype html>/);
    expect(html).toContain('papers-2col');
  });

  it('hides item metadata by default without middle dot clutter', async () => {
    const { html } = await paper([makeQuestion({ serialCode: 'MATH-101', topic: 'Calculus' })]);
    expect(html).toContain('<span class="item-num">ITEM 1</span>');
    expect(html).toContain('<span class="item-mark">[1 mark]</span>');
    expect(html).not.toContain('[MATH-101]');
    expect(html).not.toContain('Calculus');
    expect(html).not.toContain('· [MATH-101]');
  });

  it('shows item metadata without middle dots when includeMetadata is true', async () => {
    const { html } = await paper([makeQuestion({ serialCode: 'MATH-101', topic: 'Calculus' })], {
      includeMetadata: true
    });
    expect(html).toContain('<span class="item-num">ITEM 1</span>');
    expect(html).toContain('<span class="item-code">[MATH-101]</span>');
    expect(html).toContain('<span class="item-topic">Calculus</span>');
    expect(html).toContain('<span class="item-type">MCQ (single)</span>');
    expect(html).toContain('<span class="item-mark">[1 mark]</span>');
    expect(html).not.toContain('· [MATH-101]');
    expect(html).not.toContain('· Calculus');
  });
});
