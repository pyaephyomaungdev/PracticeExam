import { describe, expect, it } from 'vitest';
import { wrapBareLatex } from './mathSanitize';

/**
 * Regression tests for equations that showed as literal LaTeX.
 *
 * The models emit math without `$...$` delimiters, so the renderer treated commands as prose.
 * Every sample below is taken from a real screenshot where the raw command was visible.
 */
describe('wrapBareLatex', () => {
  it('wraps a bare union/infinity interval (flashcard answer)', () => {
    const out = wrapBareLatex('[4, 9) \\cup (9, \\infty)');
    expect(out).toBe('$[4, 9) \\cup (9, \\infty)$');
  });

  it('wraps a bare \\text + \\frac expression (important notes stat)', () => {
    const out = wrapBareLatex('\\text{AROC} = \\frac{f(x_2)-f(x_1)}{x_2-x_1}');
    expect(out.startsWith('$')).toBe(true);
    expect(out.endsWith('$')).toBe(true);
    expect(out).toContain('\\frac');
  });

  it('wraps a bare logarithm product rule', () => {
    const out = wrapBareLatex('\\log_b(A) + \\log_b(B) = \\log_b(AB)');
    expect(out).toBe('$\\log_b(A) + \\log_b(B) = \\log_b(AB)$');
  });

  it('wraps a bare inverse-function biconditional', () => {
    const out = wrapBareLatex('(x, y) \\in f \\iff (y, x) \\in f^{-1}');
    expect(out.startsWith('$')).toBe(true);
    expect(out).toContain('\\iff');
  });

  it('wraps a bare MCQ option with \\quad and \\text', () => {
    const out = wrapBareLatex(
      'f^{-1}(x) = \\frac{5x+1}{3-2x}, \\quad \\text{Domain: } x \\neq \\frac{3}{2}'
    );
    expect(out.startsWith('$')).toBe(true);
    expect(out.endsWith('$')).toBe(true);
    expect(out).toContain('\\quad');
    expect(out).toContain('\\neq');
  });

  it('leaves existing $...$ math untouched', () => {
    const source = 'The vertex is $x_v = -\\frac{b}{2a}$ here.';
    expect(wrapBareLatex(source)).toBe(source);
  });

  it('does not double-wrap a formula that already uses delimiters', () => {
    const source = '\\text{Speed} = $12$ m/s';
    const out = wrapBareLatex(source);
    // The bare command before the existing math still gets wrapped; the math itself must not be.
    expect(out.match(/\$12\$/)).toBeTruthy();
  });

  it('leaves pure prose alone', () => {
    const prose = 'Functions map each input to exactly one output.';
    expect(wrapBareLatex(prose)).toBe(prose);
  });

  it('leaves prose alone and still wraps the equation it contains', () => {
    // "x = 9" is genuinely an equation, so wrapping it is correct; the prose around it must
    // not be swallowed.
    const out = wrapBareLatex('The domain excludes x = 9.');
    expect(out).toBe('The domain excludes $x = 9$.');
    expect(out).not.toContain('$The domain');
  });

  it('leaves a pure prose sentence with no equation alone', () => {
    const prose = 'The domain excludes any value that makes the denominator zero.';
    expect(wrapBareLatex(prose)).toBe(prose);
  });

  it('does not swallow the following English sentence', () => {
    const out = wrapBareLatex('\\frac{a}{b} is the slope of the line.');
    // The wrap must stop before the prose that follows.
    expect(out).toContain('$\\frac{a}{b}$');
    expect(out).toContain('is the slope');
  });

  it('handles multiple separate formulas in one sentence', () => {
    const out = wrapBareLatex('Use \\sqrt{x} and then \\log_b(y) to finish.');
    expect((out.match(/\$/g) || []).length).toBe(4);
  });

  it('never throws on pathological input', () => {
    expect(() => wrapBareLatex('')).not.toThrow();
    expect(() => wrapBareLatex('\\')).not.toThrow();
    expect(() => wrapBareLatex('\\frac{')).not.toThrow();
  });

  it('keeps Burmese prose intact', () => {
    const source = 'ဤမျဉ်း၏ slope ကို \\frac{y_2 - y_1}{x_2 - x_1} ဖြင့် ရှာပါ။';
    const out = wrapBareLatex(source);
    expect(out).toContain('ဤမျဉ်း၏');
    expect(out).toContain('\\frac');
    expect(out).toContain('$');
  });
});

/* -------------------------------------------------------------------------- */
/* Environments                                                               */
/* -------------------------------------------------------------------------- */

describe('wrapBareLatex — LaTeX environments', () => {
  const cases = String.raw`\begin{cases} 2x + ky = 4 \\ 4x + 6y = 8 \end{cases}`;

  it('wraps a cases block as one unit (not split at the first space)', () => {
    const out = wrapBareLatex(cases);
    expect(out).toBe(`$${cases}$`);
    // The reported bug produced `$\begin{cases} 2x +$ ky $= 4 ...$`.
    expect(out).not.toMatch(/\$\s*ky/);
  });

  it('wraps a cases block embedded in a sentence without swallowing the prose', () => {
    const out = wrapBareLatex(`The system ${cases} has infinitely many solutions.`);
    expect(out).toContain(`$${cases}$`);
    expect(out).toContain('The system');
    expect(out).toContain('has infinitely many solutions.');
  });

  it('wraps an aligned block', () => {
    const aligned = String.raw`\begin{aligned} a &= 1 \\ b &= 2 \end{aligned}`;
    expect(wrapBareLatex(aligned)).toBe(`$${aligned}$`);
  });

  it('wraps a pmatrix', () => {
    const pmatrix = String.raw`\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}`;
    expect(wrapBareLatex(pmatrix)).toBe(`$${pmatrix}$`);
  });

  it('does not double-wrap an environment that already has delimiters', () => {
    const source = `$$${cases}$$`;
    expect(wrapBareLatex(source)).toBe(source);
  });

  it('treats a short variable product like "ky" as math, not prose', () => {
    const out = wrapBareLatex('$2x + ky = 4$ and then x = 1');
    // Existing math untouched; the trailing equation wrapped.
    expect(out).toContain('$2x + ky = 4$');
    expect(out).toContain('$x = 1$');
  });
});
