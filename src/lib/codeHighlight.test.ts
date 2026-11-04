import { describe, expect, it } from 'vitest';
import { tokenizeCode, CODE_TOKEN_CLASS } from './codeHighlight';

const kinds = (code: string, lang: string) => tokenizeCode(code, lang).map((t) => t.type);
const textOf = (code: string, lang: string) =>
  tokenizeCode(code, lang)
    .map((t) => t.text)
    .join('');

describe('tokenizeCode', () => {
  it('round-trips the source exactly so highlighting never drops characters', () => {
    const source = `def solve(n):\n    # comment\n    return n * 2\n`;
    expect(textOf(source, 'python')).toBe(source);
  });

  it('round-trips JavaScript and TypeScript', () => {
    const js = `const f = (a) => { return a / 2; }; // half\n`;
    expect(textOf(js, 'javascript')).toBe(js);
    expect(textOf(js, 'typescript')).toBe(js);
  });

  it('marks Python keywords and comments', () => {
    const tokens = tokenizeCode('def solve(x):  # helper\n    return x', 'python');
    expect(tokens.some((t) => t.type === 'keyword' && t.text === 'def')).toBe(true);
    expect(tokens.some((t) => t.type === 'keyword' && t.text === 'return')).toBe(true);
    expect(tokens.some((t) => t.type === 'comment' && t.text.includes('# helper'))).toBe(true);
  });

  it('marks strings and numbers', () => {
    const tokens = tokenizeCode('x = "hello" + 42', 'python');
    expect(tokens.some((t) => t.type === 'string' && t.text === '"hello"')).toBe(true);
    expect(tokens.some((t) => t.type === 'number' && t.text === '42')).toBe(true);
  });

  it('handles escaped quotes without swallowing the rest of the line', () => {
    const source = 'msg = "he said \\"hi\\"" and 1';
    expect(textOf(source, 'python')).toBe(source);
    const tokens = tokenizeCode(source, 'python');
    expect(tokens.some((t) => t.type === 'string' && t.text.includes('hi'))).toBe(true);
  });

  it('does not split an unescaped newline into a string', () => {
    const source = 'a = "open\nb = 2';
    const tokens = tokenizeCode(source, 'python');
    // The unterminated string ends at the newline, so `b` is still tokenized afterwards.
    expect(tokens.some((t) => t.type === 'number' && t.text === '2')).toBe(true);
  });

  it('handles block comments in JavaScript', () => {
    const source = '/* multi\nline */ const x = 1;';
    const tokens = tokenizeCode(source, 'javascript');
    const comment = tokens.find((t) => t.type === 'comment');
    expect(comment?.text).toContain('multi');
    expect(comment?.text).toContain('line */');
    expect(tokens.some((t) => t.type === 'number' && t.text === '1')).toBe(true);
  });

  it('handles Python triple-quoted docstrings', () => {
    const source = '"""doc\nstring"""\nx = 1';
    const tokens = tokenizeCode(source, 'python');
    expect(tokens.some((t) => t.type === 'string' && t.text.startsWith('"""'))).toBe(true);
    expect(tokens.some((t) => t.type === 'number' && t.text === '1')).toBe(true);
  });

  it('marks called identifiers as functions', () => {
    const tokens = tokenizeCode('heapq.heappush(h, v)', 'python');
    expect(tokens.some((t) => t.type === 'function' && t.text === 'heappush')).toBe(true);
  });

  it('never throws on malformed input', () => {
    expect(() => tokenizeCode('', 'python')).not.toThrow();
    expect(() => tokenizeCode('"unterminated', 'javascript')).not.toThrow();
    expect(() => tokenizeCode('/* unterminated', 'typescript')).not.toThrow();
    expect(() => tokenizeCode('λ π ∑ 😀', 'python')).not.toThrow();
  });

  it('keeps unicode (Myanmar, math symbols) as plain text rather than corrupting it', () => {
    const source = 'x = 42  # မြန်မာ ∑';
    expect(textOf(source, 'python')).toBe(source);
  });

  it('treats unknown language labels as JavaScript instead of failing', () => {
    expect(() => tokenizeCode('const a = 1;', 'ruby')).not.toThrow();
    expect(textOf('const a = 1;', 'ruby')).toBe('const a = 1;');
  });

  it('defines a class for every token type the tokenizer can emit', () => {
    const emitted = new Set(kinds('def f(x): return "s" + 1 # c', 'python'));
    for (const type of emitted) {
      expect(CODE_TOKEN_CLASS[type]).toBeTruthy();
    }
  });
});
