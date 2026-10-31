import { describe, expect, it } from 'vitest';
import {
  closeTruncatedJson,
  dropTrailingCommas,
  escapeControlCharsInStrings,
  extractBalancedObject,
  salvageJson,
  stripFences
} from './jsonSalvage';

describe('stripFences', () => {
  it('unwraps a fenced json block', () => {
    expect(stripFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('unwraps a fenced block with no language tag', () => {
    expect(stripFences('```\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it('unwraps a block surrounded by prose', () => {
    expect(stripFences('Here you go:\n```json\n{"a":1}\n```\nHope it helps')).toBe('{"a":1}');
  });

  it('handles an unterminated fence (truncated output)', () => {
    expect(stripFences('```json\n{"a":1,')).toBe('{"a":1,');
  });

  it('returns trimmed text when there is no fence', () => {
    expect(stripFences('  {"a":1}  ')).toBe('{"a":1}');
  });
});

describe('extractBalancedObject', () => {
  it('extracts one object', () => {
    expect(extractBalancedObject('x {"a":1} y')).toBe('{"a":1}');
  });

  it('handles nested objects', () => {
    expect(extractBalancedObject('{"a":{"b":1}}')).toBe('{"a":{"b":1}}');
  });

  it('ignores braces inside strings', () => {
    expect(extractBalancedObject('{"a":"}{"}')).toBe('{"a":"}{"}');
  });

  it('ignores escaped quotes inside strings', () => {
    const src = '{"a":"he said \\"hi\\" }"}';
    expect(extractBalancedObject(src)).toBe(src);
  });

  it('returns null when unterminated', () => {
    expect(extractBalancedObject('{"a":1')).toBeNull();
  });
});

describe('dropTrailingCommas', () => {
  it('removes trailing commas before } and ]', () => {
    expect(dropTrailingCommas('{"a":1,}')).toBe('{"a":1}');
    expect(dropTrailingCommas('[1,2,]')).toBe('[1,2]');
  });

  it('leaves valid commas alone', () => {
    expect(dropTrailingCommas('{"a":1,"b":2}')).toBe('{"a":1,"b":2}');
  });
});

describe('closeTruncatedJson', () => {
  it('closes an object cut after a complete value', () => {
    expect(JSON.parse(closeTruncatedJson('{"a":1')!)).toEqual({ a: 1 });
  });

  it('closes nested containers', () => {
    const out = closeTruncatedJson('{"a":[{"b":1},{"c":2')!;
    expect(JSON.parse(out)).toEqual({ a: [{ b: 1 }, { c: 2 }] });
  });

  it('closes a dangling string', () => {
    const out = closeTruncatedJson('{"title":"Deck of slides')!;
    expect(JSON.parse(out)).toEqual({ title: 'Deck of slides' });
  });

  it('drops an incomplete key/value pair', () => {
    const out = closeTruncatedJson('{"a":1,"b":')!;
    expect(JSON.parse(out)).toEqual({ a: 1 });
  });

  it('drops a half-written string value so the prefix stays valid', () => {
    const out = closeTruncatedJson('{"a":1,"b":[{"t":"ok"},{"t":"half')!;
    const parsed = JSON.parse(out);
    expect(parsed.a).toBe(1);
    expect(Array.isArray(parsed.b)).toBe(true);
  });
});

describe('escapeControlCharsInStrings', () => {
  it('escapes a literal newline inside a string value', () => {
    const bad = '{"markdown": "## Section\n\nBody text."}';
    const fixed = escapeControlCharsInStrings(bad);
    expect(() => JSON.parse(fixed)).not.toThrow();
    expect(JSON.parse(fixed).markdown).toBe('## Section\n\nBody text.');
  });

  it('escapes tabs and carriage returns inside strings', () => {
    const bad = '{"a": "x\ty"}';
    expect(JSON.parse(escapeControlCharsInStrings(bad)).a).toBe('x\ty');
  });

  it('leaves newlines outside strings untouched (pretty-printed JSON)', () => {
    const pretty = '{\n  "a": 1\n}';
    expect(escapeControlCharsInStrings(pretty)).toBe(pretty);
    expect(JSON.parse(pretty)).toEqual({ a: 1 });
  });

  it('does not double-escape an already escaped newline', () => {
    const good = '{"a": "line1\\nline2"}';
    expect(escapeControlCharsInStrings(good)).toBe(good);
    expect(JSON.parse(escapeControlCharsInStrings(good)).a).toBe('line1\nline2');
  });

  it('does not escape an escaped quote', () => {
    const src = '{"a": "he said \\"hi\\""}';
    expect(escapeControlCharsInStrings(src)).toBe(src);
    expect(() => JSON.parse(src)).not.toThrow();
  });

  it('keeps LaTeX backslashes intact', () => {
    const src = '{"f": "x = -\\\\frac{b}{2a}"}';
    const fixed = escapeControlCharsInStrings(src);
    expect(JSON.parse(fixed).f).toContain('\\frac');
  });
});

describe('salvageJson with literal newlines in strings', () => {
  it('recovers a study guide whose markdown uses raw newlines', () => {
    const bad = `{
  "title": "Study Guide",
  "markdown": "## Section one

Body text here.

## Section two

* bullet"
}`;
    const r = salvageJson<any>(bad);
    expect(r.value?.title).toBe('Study Guide');
    expect(r.value?.markdown).toContain('## Section one');
    expect(r.value?.markdown).toContain('* bullet');
    expect(r.repaired).toBe(true);
  });
});

describe('salvageJson', () => {
  const payload = {
    kind: 'slide_deck',
    title: 'Deck',
    slides: [{ title: 'Intro', bullets: ['a', 'b'], notes: 'n' }]
  };

  it('parses clean JSON without repair', () => {
    const r = salvageJson(JSON.stringify(payload));
    expect(r.value).toEqual(payload);
    expect(r.strategy).toBe('direct');
    expect(r.repaired).toBe(false);
  });

  it('parses fenced JSON', () => {
    const r = salvageJson('```json\n' + JSON.stringify(payload) + '\n```');
    expect(r.value).toEqual(payload);
    expect(r.strategy).toBe('fenced');
    expect(r.repaired).toBe(true);
  });

  it('parses JSON surrounded by prose', () => {
    const r = salvageJson(`Sure! Here is the deck:\n${JSON.stringify(payload)}\nLet me know.`);
    expect(r.value).toEqual(payload);
    expect(r.repaired).toBe(true);
  });

  it('repairs trailing commas', () => {
    const r = salvageJson('{"kind":"slide_deck","title":"Deck","slides":[],}');
    expect(r.value).toEqual({ kind: 'slide_deck', title: 'Deck', slides: [] });
    expect(r.strategy).toBe('trailing_commas');
  });

  it('recovers a truncated response', () => {
    const full = JSON.stringify(payload);
    const cut = full.slice(0, full.length - 30);
    const r = salvageJson(cut);
    expect(r.strategy).toBe('truncated');
    expect(r.repaired).toBe(true);
    expect((r.value as any)?.kind).toBe('slide_deck');
    expect((r.value as any)?.slides?.[0]?.title).toBe('Intro');
  });

  it('returns none for genuinely unusable output', () => {
    expect(salvageJson('I cannot help with that.').strategy).toBe('none');
    expect(salvageJson('').strategy).toBe('none');
    expect(salvageJson('   ').strategy).toBe('none');
  });

  it('rejects arrays and scalars as top-level values', () => {
    // Artefacts are objects; a bare array means the model misunderstood the contract.
    expect(salvageJson('[1,2,3]').strategy).toBe('none');
    expect(salvageJson('42').strategy).toBe('none');
  });

  it('keeps LaTeX backslashes intact through every strategy', () => {
    const withLatex = JSON.stringify({
      kind: 'slide_deck',
      title: 'Deck',
      slides: [{ title: 'T', bullets: ['$x_v = -\\frac{b}{2a}$'] }]
    });
    expect((salvageJson(withLatex).value as any).slides[0].bullets[0]).toContain('\\frac');
    const fenced = salvageJson('```json\n' + withLatex + '\n```');
    expect((fenced.value as any).slides[0].bullets[0]).toContain('\\frac');
  });
});
