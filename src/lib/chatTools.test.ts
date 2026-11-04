import { describe, expect, it } from 'vitest';
import type { QuestionRecord } from '../db/database';
import { executeChatTool, toolChipMeta } from './chatTools';

function makeQuestion(overrides: Partial<QuestionRecord> = {}): QuestionRecord {
  return {
    id: 'q1',
    bankId: 'bank1',
    serialCode: 'Q01',
    type: 'mcq_single',
    topic: 'Quadratics',
    difficulty: 'exam_level',
    questionText: 'Solve x² = 9.',
    options: ['±3 only', '3 only', '9'],
    correctAnswer: '±3 only',
    steps: [],
    stats: { timesSeen: 3, timesCorrect: 1, timesWrong: 2, bookmarked: false },
    createdAt: 0,
    ...overrides
  };
}

describe('executeChatTool — calculator', () => {
  it('evaluates arithmetic exactly and reports the summary', async () => {
    const outcome = await executeChatTool('calculator', '{"expression":"(3 * 7 + 12) / 2"}', {
      bankQuestions: [],
      openArtifact: () => {}
    });
    const result = JSON.parse(outcome.resultJson) as { value: number };
    expect(result.value).toBe(16.5);
    expect(outcome.summary).toContain('16.5');
  });

  it('reports non-finite and invalid expressions as readable errors', async () => {
    const bad = await executeChatTool('calculator', '{"expression":"1 /"}', {
      bankQuestions: [],
      openArtifact: () => {}
    });
    expect(JSON.parse(bad.resultJson)).toHaveProperty('error');

    const nan = await executeChatTool('calculator', '{"expression":"sqrt(nope)"}', {
      bankQuestions: [],
      openArtifact: () => {}
    });
    expect(JSON.parse(nan.resultJson)).toHaveProperty('error');
  });
});

describe('executeChatTool — lookup_bank', () => {
  const bank = [
    makeQuestion({
      id: 'q1',
      serialCode: 'Q01',
      topic: 'Quadratics',
      questionText: 'Solve x² = 9.'
    }),
    makeQuestion({
      id: 'q2',
      serialCode: 'Q02',
      topic: 'Vectors',
      questionText: 'Find the dot product.'
    }),
    makeQuestion({
      id: 'q3',
      serialCode: 'Q03',
      topic: 'Quadratics',
      questionText: 'Vertex form of a parabola.',
      stats: { timesSeen: 5, timesCorrect: 0, timesWrong: 5, bookmarked: false }
    })
  ];

  it('ranks multi-term matches first and includes stats', async () => {
    const outcome = await executeChatTool('lookup_bank', '{"query":"quadratics vertex"}', {
      bankQuestions: bank,
      openArtifact: () => {}
    });
    const result = JSON.parse(outcome.resultJson) as {
      results: Array<{ serialCode: string; stats: { wrong: number } }>;
    };
    expect(result.results[0].serialCode).toBe('Q03');
    expect(result.results[0].stats.wrong).toBe(5);
  });

  it('returns an empty list when nothing matches', async () => {
    const outcome = await executeChatTool('lookup_bank', '{"query":"thermodynamics"}', {
      bankQuestions: bank,
      openArtifact: () => {}
    });
    expect(JSON.parse(outcome.resultJson).results).toEqual([]);
  });
});

describe('executeChatTool — create_artifact', () => {
  it('builds a visual from the payload and opens the preview', async () => {
    let opened: { title: string } | null = null;
    const outcome = await executeChatTool(
      'create_artifact',
      JSON.stringify({
        title: 'Fraction lab',
        kind: 'html',
        payload: { html: '<p>hello</p>' }
      }),
      {
        bankQuestions: [],
        openArtifact: (visual, title) => {
          opened = { title };
          void visual;
        }
      }
    );
    expect(JSON.parse(outcome.resultJson)).toEqual({
      ok: true,
      opened: 'html',
      title: 'Fraction lab'
    });
    expect(opened!.title).toBe('Fraction lab');
  });

  it('reports an invalid payload instead of throwing', async () => {
    const outcome = await executeChatTool(
      'create_artifact',
      '{"title":"x","kind":"steps","payload":{}}',
      {
        bankQuestions: [],
        openArtifact: () => {}
      }
    );
    expect(JSON.parse(outcome.resultJson)).toHaveProperty('error');
  });
});

describe('executeChatTool — unknown tool', () => {
  it('returns an error result the model can read', async () => {
    const outcome = await executeChatTool('rm_rf', '{}', {
      bankQuestions: [],
      openArtifact: () => {}
    });
    expect(JSON.parse(outcome.resultJson).error).toContain('rm_rf');
  });
});

describe('toolChipMeta', () => {
  it('maps known tools and falls back for unknown ones', () => {
    expect(toolChipMeta('web_search').label).toBe('Web search');
    expect(toolChipMeta('mystery').label).toBe('mystery');
  });
});

describe('executeChatTool — formula_sheet', () => {
  const sheet = [
    {
      name: 'Quadratic Formula',
      latex: 'x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}',
      whenToUse: 'Find roots of $ax^2+bx+c=0$',
      variablesMeaning: 'a,b,c coefficients'
    },
    {
      name: 'Dot Product',
      latex: '\\vec{a} \\cdot \\vec{b} = |a||b|\\cos\\theta',
      whenToUse: 'Angle between vectors',
      variablesMeaning: 'vectors a, b'
    }
  ];

  it('matches by name/concept and returns the exact LaTeX', async () => {
    const outcome = await executeChatTool('formula_sheet', '{"query":"quadratic roots"}', {
      bankQuestions: [],
      openArtifact: () => {},
      formulaSheet: sheet
    });
    const result = JSON.parse(outcome.resultJson) as {
      results: Array<{ name: string; latex: string }>;
    };
    expect(result.results[0].name).toBe('Quadratic Formula');
    expect(result.results[0].latex).toContain('frac');
  });

  it('returns empty when the sheet is missing or nothing matches', async () => {
    const none = await executeChatTool('formula_sheet', '{"query":"anything"}', {
      bankQuestions: [],
      openArtifact: () => {}
    });
    expect(JSON.parse(none.resultJson).results).toEqual([]);
  });
});

describe('executeChatTool — read_webpage guards', () => {
  it('rejects non-HTTPS URLs without a network call', async () => {
    const outcome = await executeChatTool('read_webpage', '{"url":"http://insecure.example"}', {
      bankQuestions: [],
      openArtifact: () => {}
    });
    expect(JSON.parse(outcome.resultJson).error).toContain('https');
  });
});
