import { describe, expect, it } from 'vitest';
import type { QuestionBankRecord, QuestionRecord } from '../db/database';
import {
  buildQtiItemXml,
  buildQtiManifest,
  renderForQti,
  qtiIdentifierFragment
} from './qtiExporter';
import { buildGiftLine } from './giftExporter';

function makeBank(overrides: Partial<QuestionBankRecord> = {}): QuestionBankRecord {
  return {
    id: 'bank1',
    code: 'MATH101',
    title: 'Algebra Basics',
    subject: 'Mathematics',
    description: '',
    outputLanguage: 'en',
    sourceSummary: '',
    questionCount: 0,
    parametricCount: 0,
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  };
}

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
    steps: [{ title: 'Root both sides', explanation: 'x = ±3' }],
    stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
    createdAt: 0,
    ...overrides
  };
}

describe('qtiIdentifierFragment', () => {
  it('sanitises serial codes into NCName-safe fragments', () => {
    expect(qtiIdentifierFragment('Q-01', 0)).toBe('Q-01');
    expect(qtiIdentifierFragment('Q 01!', 0)).toBe('Q_01_');
    expect(qtiIdentifierFragment('01', 0)).toBe('_01'); // may not start with a digit
    expect(qtiIdentifierFragment('', 4)).toBe('Q5');
  });
});

describe('renderForQti', () => {
  it('freezes parametric questions to one instantiation', () => {
    const q = makeQuestion({
      type: 'parametric',
      questionText: 'Area of a rectangle with w={{w}} and h={{h}}?',
      options: [],
      correctAnswer: '24',
      parametricSpec: {
        variables: { w: { min: 2, max: 6, step: 1 }, h: { min: 3, max: 8, step: 1 } },
        answerFormula: 'w * h'
      }
    });
    const rendered = renderForQti(q);
    expect(rendered.type).toBe('numerical');
    expect(rendered.questionText).not.toContain('{{');
    expect(Number(rendered.correctAnswer as string)).not.toBeNaN();
  });
});

describe('buildQtiItemXml', () => {
  it('builds a single-choice item whose correct value matches the right option', () => {
    const built = buildQtiItemXml(makeQuestion(), 0)!;
    expect(built.identifier).toBe('ITEM-Q01');
    expect(built.xml).toContain('cardinality="single" baseType="identifier"');
    expect(built.xml).toContain('<value>CHOICE_1</value>');
    expect(built.xml).toContain('maxChoices="1"');
    expect(built.xml).toContain('<p>Solve x² = 9.</p>');
    expect(built.xml).toContain('<responseProcessing>');
  });

  it('builds a multiple-response item for mcq_multi', () => {
    const built = buildQtiItemXml(
      makeQuestion({
        type: 'mcq_multi',
        options: ['2', '3', '5', '7'],
        correctAnswer: ['2', '7']
      }),
      0
    )!;
    expect(built.xml).toContain('cardinality="multiple"');
    expect(built.xml).toContain('<value>CHOICE_1</value>');
    expect(built.xml).toContain('<value>CHOICE_4</value>');
    expect(built.xml).toContain('maxChoices="0"');
  });

  it('maps true_false onto the True/False choice pair', () => {
    const built = buildQtiItemXml(
      makeQuestion({ type: 'true_false', options: ['True', 'False'], correctAnswer: 'False' }),
      0
    )!;
    expect(built.xml).toContain('<value>CHOICE_2</value>');
  });

  it('builds a numerical item with absolute tolerance', () => {
    const built = buildQtiItemXml(
      makeQuestion({
        type: 'numerical',
        options: [],
        correctAnswer: '9.8',
        tolerance: 0.02,
        unit: 'm/s^2'
      }),
      0
    )!;
    expect(built.xml).toContain('baseType="float"');
    expect(built.xml).toContain('<baseValue baseType="float">9.8</baseValue>');
    expect(built.xml).toContain('toleranceMode="absolute" tolerance="0.02 0.02"');
    expect(built.xml).toContain('(Give your answer in m/s^2.)');
  });

  it('escapes XML-significant characters in stems and options', () => {
    const built = buildQtiItemXml(
      makeQuestion({
        questionText: 'If x < 5 & y > "3"',
        options: ['a < b', 'c & d'],
        correctAnswer: 'a < b'
      }),
      0
    )!;
    expect(built.xml).toContain('x &lt; 5 &amp; y &gt; &quot;3&quot;');
    expect(built.xml).not.toContain('x < 5');
  });

  it('returns null when the correct answer matches no option or is not numeric', () => {
    expect(buildQtiItemXml(makeQuestion({ correctAnswer: 'nope' }), 0)).toBeNull();
    expect(
      buildQtiItemXml(
        makeQuestion({ type: 'numerical', options: [], correctAnswer: 'not a number' }),
        0
      )
    ).toBeNull();
    expect(
      buildQtiItemXml(makeQuestion({ type: 'mcq_multi', correctAnswer: ['±3 only'] }), 0)
    ).toBeNull(); // multi needs ≥2 correct options
  });
});

describe('buildQtiManifest', () => {
  it('lists every item as a QTI 2.1 resource', () => {
    const manifest = buildQtiManifest(makeBank(), ['ITEM-Q01', 'ITEM-Q02']);
    expect(manifest).toContain('<schema>QTI Package</schema>');
    expect(manifest).toContain('type="imsqti_item_xmlv2p1"');
    expect(manifest).toContain('href="items/Q01.xml"');
    expect(manifest).toContain('href="items/Q02.xml"');
    expect(manifest).toContain('MATH101 — Algebra Basics');
  });
});

describe('buildGiftLine', () => {
  it('writes a single-choice line with = on the correct option', () => {
    const line = buildGiftLine(makeQuestion(), 0)!;
    // `=` inside the stem is escaped; inside the answer block it marks the correct option.
    expect(line).toBe('::Q01 [Quadratics]::Solve x² \\= 9. {=±3 only ~3 only ~9}');
  });

  it('writes a true/false line using T/F', () => {
    const line = buildGiftLine(
      makeQuestion({ type: 'true_false', options: ['True', 'False'], correctAnswer: 'True' }),
      0
    )!;
    expect(line).toContain('{T}');
  });

  it('writes weighted options for multi-select', () => {
    const line = buildGiftLine(
      makeQuestion({ type: 'mcq_multi', options: ['2', '3', '5', '7'], correctAnswer: ['2', '7'] }),
      0
    )!;
    expect(line).toContain('~%50%2');
    expect(line).toContain('~%50%7');
    expect(line).toContain('~%-50%3');
  });

  it('writes a numeric line with tolerance and unit note', () => {
    const line = buildGiftLine(
      makeQuestion({
        type: 'numerical',
        options: [],
        correctAnswer: '9.8',
        tolerance: 0.02,
        unit: 'm/s^2'
      }),
      0
    )!;
    expect(line).toContain('{#9.8:0.02}');
    expect(line).toContain('(in m/s^2)');
  });

  it('escapes GIFT special characters', () => {
    const line = buildGiftLine(
      makeQuestion({
        questionText: 'What is #1 ~ here = now?',
        options: ['a:b', 'c'],
        correctAnswer: 'a:b'
      }),
      0
    )!;
    expect(line).toContain('\\#1 \\~ here \\= now');
    expect(line).toContain('=a\\:b');
  });

  it('returns null for unmappable questions', () => {
    expect(buildGiftLine(makeQuestion({ correctAnswer: 'nope' }), 0)).toBeNull();
  });
});

/** Minimal tag-balance check: catches malformed template-built XML without an XML parser dep. */
function assertXmlWellFormed(xml: string): void {
  const stack: string[] = [];
  const re = /<\/?([A-Za-z_][\w.:-]*)((\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g;
  let match: RegExpExecArray | null;
  let lastIndex = 0;
  while ((match = re.exec(xml)) !== null) {
    // Any text between tags containing a stray '<' means unescaped markup.
    const between = xml.slice(lastIndex, match.index);
    expect(between).not.toMatch(/<(?![\s\S]*?$)/); // no bare '<' allowed outside tags
    lastIndex = re.lastIndex;
    const [full, name, , , selfClose] = match;
    if (selfClose === '/') continue;
    if (full.startsWith('</')) {
      expect(stack.pop()).toBe(name);
    } else {
      stack.push(name);
    }
  }
  expect(stack).toEqual([]);
}

describe('QTI XML well-formedness', () => {
  it('every produced item and the manifest have balanced tags', () => {
    const questions = [
      makeQuestion(),
      makeQuestion({
        id: 'q2',
        serialCode: 'Q02',
        type: 'mcq_multi',
        options: ['a', 'b', 'c'],
        correctAnswer: ['a', 'b']
      }),
      makeQuestion({
        id: 'q3',
        serialCode: 'Q03',
        type: 'true_false',
        options: ['True', 'False'],
        correctAnswer: 'True'
      }),
      makeQuestion({
        id: 'q4',
        serialCode: 'Q04',
        type: 'numerical',
        options: [],
        correctAnswer: '42',
        tolerance: 0.5
      })
    ];
    const ids: string[] = [];
    questions.forEach((q, i) => {
      const built = buildQtiItemXml(q, i)!;
      expect(built).not.toBeNull();
      assertXmlWellFormed(built.xml);
      ids.push(built.identifier);
    });
    assertXmlWellFormed(buildQtiManifest(makeBank(), ids));
  });
});
