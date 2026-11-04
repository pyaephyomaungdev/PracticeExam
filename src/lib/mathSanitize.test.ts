import { describe, expect, it } from 'vitest';
import {
  fixDoubleEscapes,
  normalizeInlineMath,
  sanitizeExplanation,
  sanitizeFormula
} from './mathSanitize';

/**
 * CHARACTERIZATION TESTS — these capture the CURRENT output of the sanitize pipeline verbatim.
 *
 * They exist as the safety net for caching/memoizing MathText's KaTeX rendering: the pipeline's
 * behavior must stay byte-identical through that refactor. Where an expectation looks odd it is
 * still asserted as-is — this suite documents behavior, it does not judge it. Every expected
 * value below was captured from the live module (vite-node) before any refactor.
 */

describe('fixDoubleEscapes (characterization)', () => {
  const cases: Array<{ name: string; input: string; expected: string }> = [
    {
      name: 'identity on plain text without $ or backslashes',
      input: 'plain text',
      expected: 'plain text'
    },
    {
      name: 'identity on single-backslash bare LaTeX',
      input: String.raw`\frac{1}{2}`,
      expected: String.raw`\frac{1}{2}`
    },
    {
      name: 'collapses double-escaped \\frac to single backslash',
      input: String.raw`\\frac{1}{2}`,
      expected: String.raw`\frac{1}{2}`
    },
    { name: 'keeps \\\\ line breaks', input: String.raw`a \\ b`, expected: String.raw`a \\ b` },
    { name: 'empty string stays empty', input: '', expected: '' }
  ];

  it.each(cases)('$name', ({ input, expected }) => {
    expect(fixDoubleEscapes(input)).toBe(expected);
  });
});

describe('normalizeInlineMath (characterization)', () => {
  const cases: Array<{ name: string; input: unknown; expected: string }> = [
    {
      name: 'identity on plain text without $ or backslashes',
      input: 'plain text without math',
      expected: 'plain text without math'
    },
    {
      name: 'leaves an existing $...$ inline expression untouched',
      input: '$x = 1$',
      expected: '$x = 1$'
    },
    {
      name: 'leaves an existing $$...$$ block expression untouched',
      input: String.raw`$$\frac{1}{2}$$`,
      expected: String.raw`$$\frac{1}{2}$$`
    },
    {
      name: 'wraps bare \\frac{1}{2} without delimiters in $...$',
      input: String.raw`\frac{1}{2}`,
      expected: String.raw`$\frac{1}{2}$`
    },
    {
      name: 'fixes double-escaped bare \\frac then wraps it',
      input: String.raw`\\frac{1}{2}`,
      expected: String.raw`$\frac{1}{2}$`
    },
    {
      name: 'converts \\(...\\) delimiters to $...$',
      input: String.raw`\(x = 1\)`,
      expected: '$x = 1$'
    },
    {
      name: 'converts \\[...\\] delimiters to $$...$$',
      input: String.raw`\[x = 1\]`,
      expected: String.raw`$$x = 1$$`
    },
    // Captured verbatim: a plain sqrt() ends up double-wrapped as $$...$$ (display delimiters),
    // not the single-$ output the inline comment describes. Documented, not judged.
    {
      name: 'converts plain sqrt(x - 3) (captured verbatim)',
      input: 'sqrt(x - 3)',
      expected: String.raw`$$\sqrt{x - 3}$$`
    },
    {
      name: 'converts f(x) = sqrt(x - 3) (captured verbatim)',
      input: 'f(x) = sqrt(x - 3)',
      expected: String.raw`$$f(x) = \sqrt{x - 3}$$`
    },
    { name: 'empty string', input: '', expected: '' },
    { name: 'undefined', input: undefined, expected: '' },
    { name: 'null', input: null, expected: '' },
    { name: 'non-string number', input: 42, expected: '' }
  ];

  it.each(cases)('$name', ({ input, expected }) => {
    expect(normalizeInlineMath(input)).toBe(expected);
  });
});

describe('sanitizeFormula (characterization)', () => {
  const cases: Array<{ name: string; input: unknown; expected: string }> = [
    // Captured verbatim: prose words without delimiters are wrapped in \text{...}.
    {
      name: 'wraps plain text in \\text{...} (captured verbatim)',
      input: 'plain text',
      expected: String.raw`\text{plain text}`
    },
    { name: 'strips $...$ delimiters', input: '$x = 1$', expected: 'x = 1' },
    {
      name: 'strips $$...$$ block delimiters',
      input: String.raw`$$\frac{1}{2}$$`,
      expected: String.raw`\frac{1}{2}`
    },
    {
      name: 'bare \\frac{1}{2} without delimiters stays as-is',
      input: String.raw`\frac{1}{2}`,
      expected: String.raw`\frac{1}{2}`
    },
    {
      name: 'fixes double-escaped \\frac',
      input: String.raw`\\frac{1}{2}`,
      expected: String.raw`\frac{1}{2}`
    },
    // Captured verbatim: sanitizeFormula does not strip HTML tags; it prose-wraps the tag names.
    // (The injection safety property lives in KaTeX's renderer, which escapes raw HTML.)
    {
      name: 'script tag is not stripped — tag names wrapped in \\text (captured verbatim)',
      input: '<script>alert(1)</script>',
      expected: String.raw`<\text{script}>\text{alert}(1)</\text{script}>`
    },
    {
      name: 'balances an unbalanced opening brace',
      input: String.raw`\frac{1}{2`,
      expected: String.raw`\frac{1}{2}`
    },
    { name: 'empty string', input: '', expected: '' },
    { name: 'undefined', input: undefined, expected: '' },
    { name: 'null', input: null, expected: '' },
    { name: 'non-string number', input: 42, expected: '' }
  ];

  it.each(cases)('$name', ({ input, expected }) => {
    expect(sanitizeFormula(input)).toBe(expected);
  });
});

describe('sanitizeExplanation (characterization)', () => {
  const cases: Array<{ name: string; input: unknown; expected: string }> = [
    {
      name: 'identity on plain text without $ or backslashes',
      input: 'plain text without math',
      expected: 'plain text without math'
    },
    {
      name: 'leaves prose with an existing $...$ expression untouched',
      input: 'The answer is $x = 1$.',
      expected: 'The answer is $x = 1$.'
    },
    {
      name: 'leaves an existing $$...$$ block expression untouched',
      input: String.raw`$$\frac{1}{2}$$`,
      expected: String.raw`$$\frac{1}{2}$$`
    },
    {
      name: 'wraps bare \\frac{1}{2} in $...$',
      input: String.raw`\frac{1}{2}`,
      expected: String.raw`$\frac{1}{2}$`
    },
    {
      name: 'rewrites a leading "- " bullet to "• "',
      input: '- $g(x)$ is even',
      expected: '• $g(x)$ is even'
    },
    {
      name: 'splits a mid-sentence ". - " bullet onto its own line',
      input: 'It is true. - $x = 1$ is the answer',
      expected: 'It is true.\n• $x = 1$ is the answer'
    },
    { name: 'empty string', input: '', expected: '' },
    { name: 'undefined', input: undefined, expected: '' },
    { name: 'null', input: null, expected: '' },
    { name: 'non-string number', input: 42, expected: '' }
  ];

  it.each(cases)('$name', ({ input, expected }) => {
    expect(sanitizeExplanation(input)).toBe(expected);
  });
});
