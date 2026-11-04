import { describe, expect, it } from 'vitest';
import {
  parseChatVisuals,
  repairLatexEscapes,
  repairLooseJson,
  splitByVisualMarkers
} from './chatVisuals';

const fence = (type: string, json: unknown) =>
  '```pe:' + type + '\n' + JSON.stringify(json) + '\n```';

describe('parseChatVisuals — playground', () => {
  const playground = {
    title: 'Effect of a',
    description: 'Drag a to change the parabola',
    sliders: [{ key: 'a', label: 'Coefficient a', min: 1, max: 5, step: 0.5, defaultValue: 2 }],
    outputFormula: 'a * x',
    outputLabel: 'f(2)',
    visualMode: 'function_curve',
    graphExpression: 'a * x * x'
  };

  it('extracts a playground block', () => {
    const { text, visuals } = parseChatVisuals(
      `Try this:\n\n${fence('playground', playground)}\n\nThen ask me.`
    );
    expect(visuals).toHaveLength(1);
    expect(visuals[0].kind).toBe('playground');
    if (visuals[0].kind === 'playground') {
      expect(visuals[0].spec.title).toBe('Effect of a');
      expect(visuals[0].spec.sliders[0].key).toBe('a');
      expect(visuals[0].spec.outputFormula).toBe('a * x');
    }
    // Prose survives and the block is replaced by a marker.
    expect(text).toContain('Try this:');
    expect(text).toContain('Then ask me.');
    expect(text).toContain('[[VISUAL:0]]');
    expect(text).not.toContain('```pe:playground');
  });

  it('keeps valid xDomain/yDomain and drops malformed ones', () => {
    const ok = parseChatVisuals(
      fence('playground', { ...playground, xDomain: [-5, 5], yDomain: [-2, 25] })
    );
    const bad = parseChatVisuals(
      fence('playground', { ...playground, xDomain: [5, -5], yDomain: ['a', 3] })
    );
    if (ok.visuals[0].kind === 'playground' && bad.visuals[0].kind === 'playground') {
      expect(ok.visuals[0].spec.xDomain).toEqual([-5, 5]);
      expect(ok.visuals[0].spec.yDomain).toEqual([-2, 25]);
      expect(bad.visuals[0].spec.xDomain).toBeUndefined();
      expect(bad.visuals[0].spec.yDomain).toBeUndefined();
    } else {
      throw new Error('expected playground visuals');
    }
  });

  it('rejects a playground with no sliders', () => {
    const { text, visuals } = parseChatVisuals(fence('playground', { ...playground, sliders: [] }));
    expect(visuals).toHaveLength(0);
    expect(text).toContain('```pe:playground');
  });

  it('rejects a playground with no formula', () => {
    const { visuals } = parseChatVisuals(fence('playground', { ...playground, outputFormula: '' }));
    expect(visuals).toHaveLength(0);
  });

  it('clamps slider ranges that are inverted', () => {
    const { visuals } = parseChatVisuals(
      fence('playground', {
        ...playground,
        sliders: [{ key: 'b', min: 10, max: 2, step: 1, defaultValue: 5 }]
      })
    );
    const spec = visuals[0].kind === 'playground' ? visuals[0].spec : null;
    expect(spec!.sliders[0].min).toBe(10);
    expect(spec!.sliders[0].max).toBeGreaterThan(spec!.sliders[0].min);
  });

  it('defaults the visual mode to function_curve', () => {
    const { visuals } = parseChatVisuals(
      fence('playground', { ...playground, visualMode: 'nonsense' })
    );
    const spec = visuals[0].kind === 'playground' ? visuals[0].spec : null;
    expect(spec!.visualMode).toBe('function_curve');
  });
});

describe('parseChatVisuals — diagram', () => {
  it('extracts a function plot', () => {
    const { visuals } = parseChatVisuals(
      fence('diagram', {
        kind: 'function_plot',
        title: 'f(x) = x^2',
        fnExpression: 'x * x',
        xDomain: [-3, 3],
        yDomain: [0, 9]
      })
    );
    expect(visuals).toHaveLength(1);
    if (visuals[0].kind === 'diagram') {
      expect(visuals[0].spec.kind).toBe('function_plot');
      expect(visuals[0].spec.fnExpression).toBe('x * x');
      expect(visuals[0].spec.xDomain).toEqual([-3, 3]);
    }
  });

  it('rejects a function plot with no expression', () => {
    const { visuals } = parseChatVisuals(fence('diagram', { kind: 'function_plot' }));
    expect(visuals).toHaveLength(0);
  });

  it('falls back to function_plot for an unknown kind', () => {
    const { visuals } = parseChatVisuals(
      fence('diagram', { kind: 'spaceship', fnExpression: 'x' })
    );
    const spec = visuals[0].kind === 'diagram' ? visuals[0].spec : null;
    expect(spec!.kind).toBe('function_plot');
  });

  it('flips an inverted domain instead of rendering nothing', () => {
    const { visuals } = parseChatVisuals(
      fence('diagram', { kind: 'function_plot', fnExpression: 'x', xDomain: [5, -5] })
    );
    const spec = visuals[0].kind === 'diagram' ? visuals[0].spec : null;
    expect(spec!.xDomain).toEqual([-5, 5]);
  });
});

describe('parseChatVisuals — flashcards', () => {
  it('extracts cards', () => {
    const { visuals } = parseChatVisuals(
      fence('flashcards', {
        cards: [
          { front: 'What is EMF?', back: 'Induced voltage', topic: 'Induction' },
          { front: 'State Lenz law', back: 'Opposes change' }
        ]
      })
    );
    expect(visuals).toHaveLength(1);
    if (visuals[0].kind === 'flashcards') {
      expect(visuals[0].cards).toHaveLength(2);
      expect(visuals[0].cards[0].front).toBe('What is EMF?');
    }
  });

  it('drops cards missing a side', () => {
    const { visuals } = parseChatVisuals(
      fence('flashcards', {
        cards: [
          { front: 'Q', back: '' },
          { front: 'Q2', back: 'A2' }
        ]
      })
    );
    const cards = visuals[0].kind === 'flashcards' ? visuals[0].cards : [];
    expect(cards).toHaveLength(1);
  });

  it('rejects an empty card list', () => {
    const { visuals } = parseChatVisuals(fence('flashcards', { cards: [] }));
    expect(visuals).toHaveLength(0);
  });
});

describe('parseChatVisuals — robustness', () => {
  it('leaves malformed JSON as text', () => {
    const source = '```pe:playground\n{not json\n```';
    const { text, visuals } = parseChatVisuals(source);
    expect(visuals).toHaveLength(0);
    expect(text).toContain('{not json');
  });

  it('handles a reply with no visuals', () => {
    const { text, visuals } = parseChatVisuals('Just an explanation.');
    expect(visuals).toHaveLength(0);
    expect(text).toBe('Just an explanation.');
  });

  it('handles multiple visuals in order', () => {
    const { text, visuals } = parseChatVisuals(
      [
        'First:',
        fence('flashcards', { cards: [{ front: 'Q1', back: 'A1' }] }),
        'Second:',
        fence('diagram', { kind: 'function_plot', fnExpression: 'x' })
      ].join('\n\n')
    );
    expect(visuals.map((v) => v.kind)).toEqual(['flashcards', 'diagram']);
    expect(text.indexOf('[[VISUAL:0]]')).toBeLessThan(text.indexOf('[[VISUAL:1]]'));
  });

  it('never throws on hostile input', () => {
    expect(() => parseChatVisuals('')).not.toThrow();
    expect(() => parseChatVisuals('```pe:playground\n```')).not.toThrow();
    expect(() => parseChatVisuals('```pe:flashcards\nnull\n```')).not.toThrow();
  });

  it('ignores ordinary code fences', () => {
    const { text, visuals } = parseChatVisuals('```js\nconsole.log(1)\n```');
    expect(visuals).toHaveLength(0);
    expect(text).toContain('```js');
  });
});

describe('splitByVisualMarkers', () => {
  it('splits text around visual markers', () => {
    const parts = splitByVisualMarkers('Before [[VISUAL:0]] after [[VISUAL:1]] end');
    expect(parts).toEqual([
      { type: 'text', value: 'Before ' },
      { type: 'visual', index: 0 },
      { type: 'text', value: ' after ' },
      { type: 'visual', index: 1 },
      { type: 'text', value: ' end' }
    ]);
  });

  it('returns a single text part when there are no markers', () => {
    expect(splitByVisualMarkers('plain')).toEqual([{ type: 'text', value: 'plain' }]);
  });

  it('skips empty text segments', () => {
    const parts = splitByVisualMarkers('[[VISUAL:0]]\n\n[[VISUAL:1]]');
    expect(parts.every((p) => p.type === 'visual')).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Checkpoints                                                                */
/* -------------------------------------------------------------------------- */

describe('parseChatVisuals — checkpoint', () => {
  const checkpoint = {
    title: 'Quick check',
    questions: [
      {
        prompt: 'What is $(f-g)(x)$?',
        options: ['$-2x+2$', '$4x+2$', '$2x-2$'],
        correctIndex: 0,
        explanation: 'Subtract term by term.'
      }
    ]
  };

  it('extracts a checkpoint', () => {
    const { visuals } = parseChatVisuals(fence('checkpoint', checkpoint));
    expect(visuals).toHaveLength(1);
    if (visuals[0].kind === 'checkpoint') {
      expect(visuals[0].title).toBe('Quick check');
      expect(visuals[0].questions).toHaveLength(1);
      expect(visuals[0].questions[0].correctIndex).toBe(0);
      expect(visuals[0].questions[0].options).toHaveLength(3);
    }
  });

  it('drops a question with an out-of-range correctIndex', () => {
    const { visuals } = parseChatVisuals(
      fence('checkpoint', {
        questions: [{ prompt: 'Q', options: ['a', 'b'], correctIndex: 5 }]
      })
    );
    expect(visuals).toHaveLength(0);
  });

  it('drops a question with fewer than two options', () => {
    const { visuals } = parseChatVisuals(
      fence('checkpoint', { questions: [{ prompt: 'Q', options: ['only'], correctIndex: 0 }] })
    );
    expect(visuals).toHaveLength(0);
  });

  it('drops a question with no prompt', () => {
    const { visuals } = parseChatVisuals(
      fence('checkpoint', { questions: [{ options: ['a', 'b'], correctIndex: 0 }] })
    );
    expect(visuals).toHaveLength(0);
  });

  it('keeps the valid questions when one is broken', () => {
    const { visuals } = parseChatVisuals(
      fence('checkpoint', {
        questions: [
          { prompt: 'good', options: ['a', 'b'], correctIndex: 1 },
          { prompt: 'bad', options: ['a'], correctIndex: 0 }
        ]
      })
    );
    const questions = visuals[0].kind === 'checkpoint' ? visuals[0].questions : [];
    expect(questions).toHaveLength(1);
    expect(questions[0].prompt).toBe('good');
  });

  it('accepts a numeric string correctIndex from sloppy models', () => {
    const { visuals } = parseChatVisuals(
      fence('checkpoint', { questions: [{ prompt: 'Q', options: ['a', 'b'], correctIndex: '1' }] })
    );
    const q = visuals[0].kind === 'checkpoint' ? visuals[0].questions[0] : null;
    expect(q!.correctIndex).toBe(1);
  });

  it('honours the number of questions the tutor actually sent', () => {
    /**
     * This used to cap at 3, which silently broke an explicit request: the tutor announced "4
     * questions", the parser kept 3, and the widget rendered "0 / 3" right under a sentence saying
     * four. The parser must not disagree with the model about how many questions exist.
     */
    const four = {
      questions: Array.from({ length: 4 }, (_, i) => ({
        prompt: `Q${i}`,
        options: ['a', 'b'],
        correctIndex: 0
      }))
    };
    const { visuals } = parseChatVisuals(fence('checkpoint', four));
    const questions = visuals[0].kind === 'checkpoint' ? visuals[0].questions : [];
    expect(questions).toHaveLength(4);
  });

  it('still bounds a runaway checkpoint', () => {
    // A hard ceiling protects the UI from a model that emits a thousand questions.
    const many = {
      questions: Array.from({ length: 500 }, (_, i) => ({
        prompt: `Q${i}`,
        options: ['a', 'b'],
        correctIndex: 0
      }))
    };
    const { visuals } = parseChatVisuals(fence('checkpoint', many));
    const questions = visuals[0].kind === 'checkpoint' ? visuals[0].questions : [];
    expect(questions.length).toBeLessThanOrEqual(20);
    expect(questions.length).toBeGreaterThan(3);
  });

  it('renders the exact case that was reported: 4 asked, 4 shown', () => {
    /**
     * The student asked for 4 questions; the tutor said so in prose; the widget showed "0 / 3".
     * The title even said "Practice Set 4". This is the regression, pinned verbatim.
     */
    const reported = {
      title: 'Horizontal Asymptote Practice Set 4',
      questions: [1, 2, 3, 4].map((n) => ({
        prompt: `Question ${n}: find the horizontal asymptote.`,
        options: ['y = 0', 'y = 2', 'y = 3', 'none of these'],
        correctIndex: 1,
        explanation: 'Compare the degrees of numerator and denominator.'
      }))
    };
    const { visuals } = parseChatVisuals(fence('checkpoint', reported));
    expect(visuals).toHaveLength(1);
    const visual = visuals[0];
    expect(visual.kind).toBe('checkpoint');
    if (visual.kind === 'checkpoint') {
      expect(visual.questions).toHaveLength(4);
      expect(visual.title).toBe('Horizontal Asymptote Practice Set 4');
      // Every question must survive with its options and answer intact.
      for (const q of visual.questions) {
        expect(q.options).toHaveLength(4);
        expect(q.correctIndex).toBe(1);
      }
    }
  });

  it('rejects an empty checkpoint so no blank widget renders', () => {
    const { visuals } = parseChatVisuals(fence('checkpoint', { questions: [] }));
    expect(visuals).toHaveLength(0);
  });

  it('defaults the title', () => {
    const { visuals } = parseChatVisuals(
      fence('checkpoint', { questions: [{ prompt: 'Q', options: ['a', 'b'], correctIndex: 0 }] })
    );
    const title = visuals[0].kind === 'checkpoint' ? visuals[0].title : '';
    expect(title).toBe('Quick check');
  });
});

describe('repairLatexEscapes — LaTeX inside pe: JSON strings', () => {
  const raw = (body: string) => '{"title":"Quick check","questions":[' + body + ']}';

  it('repairs the reported checkpoint: `\\circ` is not a JSON escape', () => {
    /**
     * Pinned verbatim from a real reply. `JSON.parse` threw on `\circ`, the block fell back to
     * raw text, and the student saw the fence plus an empty CODE box instead of the widget.
     */
    const md = [
      'ဒီမှာ ကြည့်ပါ။',
      '',
      '```pe:checkpoint',
      '{"title": "Quick check", "questions": [{"prompt": "$f(x) = 2x - 1$ နဲ့ $g(x) = x^2$ ဆိုရင် $(g \\circ f)(x)$ က ဘာဖြစ်မလဲ။", "options": ["$2x^2 - 1$", "$(2x - 1)^2$", "$4x^2 - 4x + 1$"], "correctIndex": 1, "explanation": "$(g \\circ f)(x)$ ဆိုတာ $g(f(x))$ ကို ဆိုလိုတာပါ။"}]}',
      '```',
      '',
      'ဆက်လက်လေ့လာပါ။'
    ].join('\n');
    const { text, visuals } = parseChatVisuals(md);
    expect(visuals).toHaveLength(1);
    expect(visuals[0].kind).toBe('checkpoint');
    if (visuals[0].kind === 'checkpoint') {
      expect(visuals[0].questions).toHaveLength(1);
      expect(visuals[0].questions[0].prompt).toContain('\\circ');
      expect(visuals[0].questions[0].options).toHaveLength(3);
      expect(visuals[0].questions[0].correctIndex).toBe(1);
      expect(visuals[0].questions[0].explanation).toContain('\\circ');
    }
    expect(text).not.toContain('pe:checkpoint');
    expect(text).toContain('ဒီမှာ ကြည့်ပါ။');
    expect(text).toContain('ဆက်လက်လေ့လာပါ။');
  });

  it('escapes commands that JSON would accept as control characters', () => {
    // `\f`, `\t`, `\b`, `\n` and `\r` parse fine and turn into control characters: the widget
    // rendered with mangled math instead of failing. Each must survive as a real command.
    for (const [command, control] of [
      ['frac', '\f'],
      ['theta', '\t'],
      ['beta', '\b'],
      ['nu', '\n'],
      ['rho', '\r']
    ] as const) {
      const parsed = JSON.parse(repairLatexEscapes(raw(`"$\\${command}$"`))) as {
        questions: string[];
      };
      expect(parsed.questions[0]).toBe(`$\\${command}$`);
      // Guard against a regression to the raw control character.
      expect(parsed.questions[0]).not.toContain(control);
    }
  });

  it('keeps genuine line breaks, quotes and unicode escapes intact', () => {
    expect(repairLatexEscapes('{"body":"line one\\nline two"}')).toBe(
      '{"body":"line one\\nline two"}'
    );
    expect(JSON.parse(repairLatexEscapes('{"a":"say \\"hi\\""}')).a).toBe('say "hi"');
    expect(JSON.parse(repairLatexEscapes('{"a":"caf\\u00e9"}')).a).toBe('café');
  });

  it('never double-escapes already-correct JSON', () => {
    const already = '{"a":"$$x \\\\le 2$$"}';
    expect(repairLatexEscapes(already)).toBe(already);
    expect(JSON.parse(repairLatexEscapes(already)).a).toBe('$$x \\le 2$$');
  });

  it('leaves backslashes outside strings alone', () => {
    expect(repairLatexEscapes('{"a":"x"} \\circ')).toBe('{"a":"x"} \\circ');
  });

  it('renders a checkpoint whose LaTeX had to be repaired', () => {
    const md = [
      '```pe:checkpoint',
      '{"title":"Check","questions":[{"prompt":"What is $\\frac{1}{2}$?","options":["$\\theta$","$\\beta$"],"correctIndex":0}]}',
      '```'
    ].join('\n');
    const { visuals } = parseChatVisuals(md);
    expect(visuals).toHaveLength(1);
    if (visuals[0].kind === 'checkpoint') {
      expect(visuals[0].questions[0].prompt).toBe('What is $\\frac{1}{2}$?');
      expect(visuals[0].questions[0].options).toEqual(['$\\theta$', '$\\beta$']);
    }
  });
});

describe('repairLooseJson — guardrail for malformed pe: blocks', () => {
  it('repairs trailing commas', () => {
    expect(repairLooseJson('{"title": "T", "body": "B",}')).toEqual({ title: 'T', body: 'B' });
  });

  it('repairs smart quotes', () => {
    expect(repairLooseJson('{“title”: “T”}')).toEqual({ title: 'T' });
  });

  it('repairs literal newlines inside strings', () => {
    expect(repairLooseJson('{"body": "line one\nline two"}')).toEqual({
      body: 'line one\nline two'
    });
  });

  it('repairs unclosed braces and brackets', () => {
    expect(repairLooseJson('{"cards": [{"front": "F", "back": "B"')).toEqual({
      cards: [{ front: 'F', back: 'B' }]
    });
  });

  it('repairs stacked damage (smart quotes + trailing comma + unclosed brace)', () => {
    expect(repairLooseJson('{“hints”: [“a”, “b”,')).toEqual({ hints: ['a', 'b'] });
  });

  it('returns null for hopeless input', () => {
    expect(repairLooseJson('not json at all')).toBeNull();
  });

  it('parseChatVisuals renders a repaired checkpoint instead of dropping it', () => {
    const md = [
      '```pe:checkpoint',
      '{"title": "Check", "questions": [{"prompt": "P?", "options": ["a", "b"], "correctIndex": 0,}]}',
      '```'
    ].join('\n');
    const { text, visuals } = parseChatVisuals(md);
    expect(visuals).toHaveLength(1);
    expect(visuals[0].kind).toBe('checkpoint');
    expect(text).not.toContain('pe:checkpoint');
  });
});

describe('followup chips', () => {
  it('parses a followups block into trimmed suggestions and strips it from the text', () => {
    const md = [
      'Explanation paragraph.',
      '',
      '```pe:followups',
      '{"suggestions":["Why does this work?","Show a harder example",""]}',
      '```'
    ].join('\n');
    const { text, visuals } = parseChatVisuals(md);
    expect(visuals).toHaveLength(1);
    expect(visuals[0]).toEqual({
      kind: 'followups',
      suggestions: ['Why does this work?', 'Show a harder example']
    });
    expect(text).not.toContain('pe:followups');
  });

  it('accepts a bare suggestions array', () => {
    const md = '```pe:followups\n["Question A","Question B"]\n```';
    const { visuals } = parseChatVisuals(md);
    expect(visuals[0]).toEqual({ kind: 'followups', suggestions: ['Question A', 'Question B'] });
  });

  it('caps suggestions at four and deduplicates', () => {
    const md = ['```pe:followups', '{"suggestions":["a","a","b","c","d","e"]}', '```'].join('\n');
    const { visuals } = parseChatVisuals(md);
    expect(visuals[0]).toEqual({ kind: 'followups', suggestions: ['a', 'b', 'c', 'd'] });
  });

  it('leaves an empty or malformed block as plain text', () => {
    const empty = '```pe:followups\n{"suggestions":[]}\n```';
    expect(parseChatVisuals(empty).visuals).toHaveLength(0);
    expect(parseChatVisuals(empty).text).toContain('pe:followups');

    const broken = '```pe:followups\nnot json at all\n```';
    expect(parseChatVisuals(broken).visuals).toHaveLength(0);
    expect(parseChatVisuals(broken).text).toContain('pe:followups');
  });
});

describe('step walkthrough (pe:steps)', () => {
  it('parses a sequential walkthrough and strips the block from the text', () => {
    const md = [
      '```pe:steps',
      '{"title":"Deriving roots","mode":"sequential","steps":[',
      '{"id":"s1","label":"Start from standard form","latex":"ax^2+bx+c=0","detail":"Divide by a."},',
      '{"id":"s2","label":"Complete the square","latex":"(x+b/2a)^2=..."}',
      ']}',
      '```'
    ].join('\n');
    const { text, visuals } = parseChatVisuals(md);
    expect(visuals).toHaveLength(1);
    expect(visuals[0].kind).toBe('steps');
    const spec = (visuals[0] as { spec: { mode: string; steps: unknown[] } }).spec;
    expect(spec.mode).toBe('sequential');
    expect(spec.steps).toHaveLength(2);
    expect(text).not.toContain('pe:steps');
  });

  it('defaults to sequential mode and mints ids for unnamed steps', () => {
    const md = '```pe:steps\n{"steps":[{"label":"One"},{"label":"Two"},{"label":"Three"}]}\n```';
    const { visuals } = parseChatVisuals(md);
    const spec = (visuals[0] as { spec: { mode: string; steps: Array<{ id: string }> } }).spec;
    expect(spec.mode).toBe('sequential');
    expect(spec.steps.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('rejects single-step blocks and graph blocks with dangling edges', () => {
    const single = '```pe:steps\n{"steps":[{"label":"Only"}]}\n```';
    expect(parseChatVisuals(single).visuals).toHaveLength(0);

    const dangling = [
      '```pe:steps',
      '{"mode":"graph","steps":[{"id":"a","label":"A"},{"id":"b","label":"B"}],"edges":[{"from":"a","to":"zzz"}]}',
      '```'
    ].join('\n');
    expect(parseChatVisuals(dangling).visuals).toHaveLength(0);
  });

  it('keeps a graph block whose edges all reference real steps', () => {
    const md = [
      '```pe:steps',
      '{"mode":"graph","title":"Architecture","steps":[{"id":"a","label":"Client"},{"id":"b","label":"Worker"}],"edges":[{"from":"a","to":"b","label":"fetch"}]}',
      '```'
    ].join('\n');
    const { visuals } = parseChatVisuals(md);
    const spec = (visuals[0] as { spec: { edges: Array<{ label?: string }> } }).spec;
    expect(spec.edges).toEqual([{ from: 'a', to: 'b', label: 'fetch' }]);
  });
});

describe('lesson quiz (pe:quiz)', () => {
  it('parses quiz questions with serial codes and strips the block', () => {
    const md = [
      '```pe:quiz',
      '{"title":"Check yourself","questions":[{"prompt":"Solve $x^2=9$","options":["±3","3 only","9"],"correctIndex":0,"explanation":"Both roots.","serialCode":"Q-01","topic":"Quadratics"}]}',
      '```'
    ].join('\n');
    const { text, visuals } = parseChatVisuals(md);
    expect(visuals).toHaveLength(1);
    expect(visuals[0]).toEqual({
      kind: 'quiz',
      title: 'Check yourself',
      questions: [
        {
          prompt: 'Solve $x^2=9$',
          options: ['±3', '3 only', '9'],
          correctIndex: 0,
          explanation: 'Both roots.',
          serialCode: 'Q-01',
          topic: 'Quadratics'
        }
      ]
    });
    expect(text).not.toContain('pe:quiz');
  });

  it('drops questions with out-of-range correctIndex and keeps the rest', () => {
    const md = [
      '```pe:quiz',
      '{"questions":[',
      '{"prompt":"Good","options":["a","b"],"correctIndex":1},',
      '{"prompt":"Bad","options":["a","b"],"correctIndex":5},',
      '{"prompt":"NoOptions","options":[],"correctIndex":0}',
      ']}',
      '```'
    ].join('\n');
    const { visuals } = parseChatVisuals(md);
    const quiz = visuals[0] as { questions: Array<{ prompt: string }> };
    expect(quiz.questions.map((q) => q.prompt)).toEqual(['Good']);
  });

  it('leaves a quiz with no usable questions as plain text', () => {
    const md = '```pe:quiz\n{"questions":[]}\n```';
    const { text, visuals } = parseChatVisuals(md);
    expect(visuals).toHaveLength(0);
    expect(text).toContain('pe:quiz');
  });
});

describe('html artifact (pe:html)', () => {
  it('parses a complete HTML document and strips the block', () => {
    const md = [
      '```pe:html',
      '{"title":"Projectile lab","html":"<!DOCTYPE html><html><head><style>p{}</style></head><body><canvas></canvas><script>let x=1;</script></body></html>"}',
      '```'
    ].join('\n');
    const { text, visuals } = parseChatVisuals(md);
    expect(visuals).toHaveLength(1);
    expect(visuals[0].kind).toBe('html');
    const artifact = visuals[0] as { title: string; html: string };
    expect(artifact.title).toBe('Projectile lab');
    expect(artifact.html).toContain('<canvas>');
    expect(text).not.toContain('pe:html');
  });

  it('rejects an empty document and caps oversized ones', () => {
    expect(parseChatVisuals('```pe:html\n{"html":""}\n```').visuals).toHaveLength(0);
    const huge = '```pe:html\n{"html":"' + 'x'.repeat(30000) + '"}\n```';
    const parsed = parseChatVisuals(huge);
    const artifact = parsed.visuals[0] as { html: string } | undefined;
    if (artifact) expect(artifact.html.length).toBeLessThanOrEqual(24000);
  });
});

describe('embed artifact (pe:embed)', () => {
  it('accepts a public HTTPS embed URL', () => {
    const md = '```pe:embed\n{"title":"H5P drag words","url":"https://h5p.com/app/12345678"}\n```';
    const { visuals, text } = parseChatVisuals(md);
    expect(visuals[0]).toEqual({
      kind: 'embed',
      title: 'H5P drag words',
      url: 'https://h5p.com/app/12345678'
    });
    expect(text).not.toContain('pe:embed');
  });

  it('rejects non-HTTPS and non-URL values instead of rendering them', () => {
    expect(
      parseChatVisuals('```pe:embed\n{"url":"http://insecure.example"}\n```').visuals
    ).toHaveLength(0);
    expect(
      parseChatVisuals('```pe:embed\n{"url":"javascript:alert(1)"}\n```').visuals
    ).toHaveLength(0);
    expect(parseChatVisuals('```pe:embed\n{"url":"not a url"}\n```').visuals).toHaveLength(0);
  });
});

describe('embed host allowlist (SECURITY-06)', () => {
  it('accepts allowlisted hosts and their subdomains', () => {
    expect(
      parseChatVisuals('```pe:embed\n{"url":"https://h5p.com/app/1"}\n```').visuals
    ).toHaveLength(1);
    expect(
      parseChatVisuals('```pe:embed\n{"url":"https://www.geogebra.org/m/xyz"}\n```').visuals
    ).toHaveLength(1);
    expect(
      parseChatVisuals('```pe:embed\n{"url":"https://www.youtube.com/embed/dQw4w9WgXcQ"}\n```')
        .visuals
    ).toHaveLength(1);
    expect(
      parseChatVisuals('```pe:embed\n{"url":"https://youtu.be/dQw4w9WgXcQ"}\n```').visuals
    ).toHaveLength(1);
    expect(
      parseChatVisuals('```pe:embed\n{"url":"https://learning.h5p.com/app/9"}\n```').visuals
    ).toHaveLength(1);
  });

  it('rejects arbitrary HTTPS origins (phishing lookalikes)', () => {
    expect(
      parseChatVisuals('```pe:embed\n{"url":"https://evil.example/login"}\n```').visuals
    ).toHaveLength(0);
    expect(
      parseChatVisuals('```pe:embed\n{"url":"https://h5p.com.evil.example/app/1"}\n```').visuals
    ).toHaveLength(0);
    expect(
      parseChatVisuals('```pe:embed\n{"url":"https://notyoutube.com/embed/x"}\n```').visuals
    ).toHaveLength(0);
  });
});
