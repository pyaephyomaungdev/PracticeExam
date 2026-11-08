import { describe, expect, it } from 'vitest';
import {
  hasMarkdownSyntax,
  parseInlineSpans,
  parseMarkdownBlocks,
  splitTableRow
} from './chatMarkdown';

describe('parseMarkdownBlocks', () => {
  it('parses headings at each level', () => {
    const blocks = parseMarkdownBlocks('# One\n\n## Two\n\n### Three');
    expect(blocks).toEqual([
      { kind: 'heading', level: 1, text: 'One' },
      { kind: 'heading', level: 2, text: 'Two' },
      { kind: 'heading', level: 3, text: 'Three' }
    ]);
  });

  it('parses a bulleted list (the reported raw-asterisk bug)', () => {
    const blocks = parseMarkdownBlocks('* Functions\n* Domain\n* Range');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({
      kind: 'list',
      ordered: false,
      items: ['Functions', 'Domain', 'Range']
    });
  });

  it('accepts -, * and + as bullets', () => {
    for (const marker of ['-', '*', '+']) {
      const blocks = parseMarkdownBlocks(`${marker} item one\n${marker} item two`);
      expect(blocks[0]).toMatchObject({
        kind: 'list',
        ordered: false,
        items: ['item one', 'item two']
      });
    }
  });

  it('parses an ordered list', () => {
    const blocks = parseMarkdownBlocks('1. First\n2. Second\n3) Third');
    expect(blocks[0]).toMatchObject({
      kind: 'list',
      ordered: true,
      items: ['First', 'Second', 'Third']
    });
  });

  it('parses a fenced code block and keeps its content verbatim', () => {
    const blocks = parseMarkdownBlocks('```python\ndef f(x):\n    return x * 2\n```');
    expect(blocks[0]).toEqual({
      kind: 'code',
      language: 'python',
      code: 'def f(x):\n    return x * 2'
    });
  });

  it('keeps an unrecoverable pe: block in one code block, not split prose', () => {
    /**
     * The opener used to accept only `\w*`, so `pe:checkpoint` was not a fence: the JSON body
     * became a loose paragraph and the closing ``` an empty code block — exactly the "raw JSON
     * above an empty CODE box" the student saw. A visual block that cannot be parsed must stay
     * one readable code block.
     */
    const blocks = parseMarkdownBlocks('```pe:checkpoint\n{"questions":[]}\n```');
    expect(blocks).toEqual([{ kind: 'code', language: 'pe:checkpoint', code: '{"questions":[]}' }]);
  });

  it('does not treat markdown inside a code block as blocks', () => {
    const blocks = parseMarkdownBlocks('```\n# not a heading\n* not a list\n```');
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe('code');
  });

  it('parses a blockquote', () => {
    const blocks = parseMarkdownBlocks('> Remember this\n> and this');
    expect(blocks[0]).toEqual({ kind: 'quote', text: 'Remember this\nand this' });
  });

  it('parses a horizontal rule', () => {
    expect(parseMarkdownBlocks('---')[0]).toEqual({ kind: 'rule' });
  });

  it('joins wrapped paragraph lines', () => {
    const blocks = parseMarkdownBlocks('line one\nline two');
    expect(blocks[0]).toEqual({ kind: 'paragraph', text: 'line one\nline two' });
  });

  it('separates paragraphs on blank lines', () => {
    const blocks = parseMarkdownBlocks('first\n\nsecond');
    expect(blocks).toHaveLength(2);
  });

  it('keeps Burmese text intact', () => {
    const blocks = parseMarkdownBlocks('## ဖန်ရှင်များ\n\n* ဒိုမိန်း\n* ရိန်း');
    expect(blocks[0]).toEqual({ kind: 'heading', level: 2, text: 'ဖန်ရှင်များ' });
    expect(blocks[1]).toMatchObject({ kind: 'list', items: ['ဒိုမိန်း', 'ရိန်း'] });
  });

  it('preserves LaTeX so math still renders', () => {
    const blocks = parseMarkdownBlocks('The vertex is $x_v = -\\frac{b}{2a}$ here.');
    expect(blocks[0]).toMatchObject({ kind: 'paragraph' });
    if (blocks[0].kind === 'paragraph') {
      expect(blocks[0].text).toContain('$x_v = -\\frac{b}{2a}$');
    }
  });

  it('handles empty input', () => {
    expect(parseMarkdownBlocks('')).toEqual([]);
    expect(parseMarkdownBlocks('   \n\n  ')).toEqual([]);
  });

  it('never throws on malformed input', () => {
    expect(() => parseMarkdownBlocks('```unclosed\ncode')).not.toThrow();
    expect(() => parseMarkdownBlocks('#')).not.toThrow();
    expect(() => parseMarkdownBlocks('*')).not.toThrow();
  });
});

describe('parseInlineSpans', () => {
  it('parses bold', () => {
    expect(parseInlineSpans('a **bold** b')).toEqual([
      { kind: 'text', text: 'a ' },
      { kind: 'bold', text: 'bold' },
      { kind: 'text', text: ' b' }
    ]);
  });

  it('parses italic', () => {
    expect(parseInlineSpans('an *italic* word')).toContainEqual({
      kind: 'italic',
      text: 'italic'
    });
  });

  it('parses inline code', () => {
    expect(parseInlineSpans('use `f(x)` here')).toContainEqual({
      kind: 'code',
      text: 'f(x)'
    });
  });

  it('does not treat ** inside code spans as bold', () => {
    const spans = parseInlineSpans('`a ** b`');
    expect(spans).toEqual([{ kind: 'code', text: 'a ** b' }]);
  });

  it('parses http links', () => {
    expect(parseInlineSpans('see [OpenStax](https://openstax.org)')).toContainEqual({
      kind: 'link',
      text: 'OpenStax',
      href: 'https://openstax.org'
    });
  });

  it('refuses javascript: links', () => {
    const spans = parseInlineSpans('[click](javascript:alert(1))');
    // Rejected as a link; the raw text survives so nothing is silently dropped.
    expect(spans.some((s) => s.kind === 'link')).toBe(false);
    expect(spans.map((s) => ('text' in s ? s.text : '')).join('')).toContain('javascript');
  });

  it('leaves underscores inside words alone', () => {
    expect(parseInlineSpans('variable_name_here')).toEqual([
      { kind: 'text', text: 'variable_name_here' }
    ]);
  });

  it('returns plain text unchanged when there is no markup', () => {
    expect(parseInlineSpans('plain sentence')).toEqual([{ kind: 'text', text: 'plain sentence' }]);
  });

  it('never throws', () => {
    expect(() => parseInlineSpans('*')).not.toThrow();
    expect(() => parseInlineSpans('[')).not.toThrow();
    expect(() => parseInlineSpans('')).not.toThrow();
  });
});

describe('hasMarkdownSyntax', () => {
  it('detects the constructs the renderer handles', () => {
    expect(hasMarkdownSyntax('## Heading')).toBe(true);
    expect(hasMarkdownSyntax('* bullet')).toBe(true);
    expect(hasMarkdownSyntax('1. step')).toBe(true);
    expect(hasMarkdownSyntax('**bold**')).toBe(true);
    expect(hasMarkdownSyntax('```js')).toBe(true);
    expect(hasMarkdownSyntax('> quote')).toBe(true);
  });

  it('is false for plain prose', () => {
    expect(hasMarkdownSyntax('Just a sentence about functions.')).toBe(false);
    expect(hasMarkdownSyntax('')).toBe(false);
  });
});

describe('tables', () => {
  it('parses a header, a delimiter row with alignment, and body rows', () => {
    const blocks = parseMarkdownBlocks(
      '| Method | Cost | Notes |\n| :--- | ---: | :---: |\n| Substitution | low | easy |\n| Elimination | medium | integer coefficients |'
    );
    expect(blocks).toEqual([
      {
        kind: 'table',
        header: ['Method', 'Cost', 'Notes'],
        align: ['left', 'right', 'center'],
        rows: [
          ['Substitution', 'low', 'easy'],
          ['Elimination', 'medium', 'integer coefficients']
        ]
      }
    ]);
  });

  it('accepts rows without outer pipes and ends at the first blank line', () => {
    const blocks = parseMarkdownBlocks('a | b\n--- | ---\n1 | 2\n\nafter the table');
    expect(blocks[0]).toEqual({
      kind: 'table',
      header: ['a', 'b'],
      align: [null, null],
      rows: [['1', '2']]
    });
    expect(blocks[1]).toEqual({ kind: 'paragraph', text: 'after the table' });
  });

  it('keeps pipes inside math, code spans and escapes in their cell', () => {
    expect(splitTableRow('| $|V| + |E|$ | `a | b` | x \\| y |')).toEqual([
      '$|V| + |E|$',
      '`a | b`',
      'x | y'
    ]);
    expect(splitTableRow('| $$|x|$$ | z |')).toEqual(['$$|x|$$', 'z']);
  });

  it('treats a lone dollar sign as text, so a price does not swallow the next cell', () => {
    expect(splitTableRow('| costs $5 | free |')).toEqual(['costs $5', 'free']);
  });

  it('pads short rows and folds extra cells into the last column', () => {
    const [table] = parseMarkdownBlocks('| a | b |\n| - | - |\n| 1 |\n| 1 | 2 | 3 |');
    expect(table).toMatchObject({
      kind: 'table',
      rows: [
        ['1', ''],
        ['1', '2 | 3']
      ]
    });
  });

  it('is not fooled by pipes in prose, a rule, or a delimiter with a different width', () => {
    expect(parseMarkdownBlocks('use a | b to choose\n---')[0]).toEqual({
      kind: 'paragraph',
      text: 'use a | b to choose'
    });
    expect(parseMarkdownBlocks('| a | b |\n| --- |\n| 1 | 2 |')[0].kind).toBe('paragraph');
    expect(parseMarkdownBlocks('| only a header |')[0].kind).toBe('paragraph');
  });

  it('starts a table straight after a paragraph line, with no blank line between', () => {
    const blocks = parseMarkdownBlocks('Here is the comparison:\n| a | b |\n| - | - |\n| 1 | 2 |');
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'table']);
  });
});
