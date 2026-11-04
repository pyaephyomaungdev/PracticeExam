import { describe, expect, it } from 'vitest';
import type { InstantiatedExamItem, QuestionBankRecord, QuestionRecord } from '../db/database';
import { selectQuestionsForExam } from './parametricEngine';
import { buildMockPaperHtml } from './paperExport';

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
    expect(html).toContain('Noto+Sans+Myanmar');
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
