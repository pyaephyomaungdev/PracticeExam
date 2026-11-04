/**
 * Cleans AI-generated LaTeX so KaTeX renders it correctly.
 * Typical model mistakes handled here:
 *  - Over-escaped commands (`\\frac` instead of `\frac`)
 *  - Redundant math delimiters ($...$, $$...$$, \(...\), \[...\])
 *  - Plain-English words inside math mode ("Numerator zero: ...") which KaTeX
 *    would render as italic, space-less variables
 *  - Unbalanced curly braces
 */

const PROSE_WORDS = new Set([
  'for',
  'and',
  'the',
  'if',
  'so',
  'at',
  'by',
  'is',
  'or',
  'to',
  'of',
  'we',
  'are',
  'not',
  'has',
  'any',
  'all',
  'now',
  'let',
  'get',
  'use',
  'try',
  'but',
  'as',
  'be',
  'on',
  'it',
  'no',
  'yes',
  'when',
  'then',
  'with',
  'from',
  'thus',
  'hence'
]);

const MATH_WORDS = new Set([
  'sin',
  'cos',
  'tan',
  'cot',
  'sec',
  'csc',
  'log',
  'ln',
  'lim',
  'max',
  'min',
  'exp',
  'det',
  'gcd',
  'mod',
  'sup',
  'inf',
  'arg',
  'dim',
  'ker',
  'deg'
]);

/** Fix over-escaped backslashes before letters: `\\frac` -> `\frac` (keeps `\\` line breaks). */
export function fixDoubleEscapes(text: string): string {
  return text.replace(/\\\\(?=[a-zA-Z])/g, '\\');
}

/**
 * Finds spans of bare LaTeX in prose and returns them as [start, end) index pairs.
 *
 * Models frequently emit math *without* delimiters — `[4, 9) \cup (9, \infty)`,
 * `\text{AROC} = \frac{f(x_2)-f(x_1)}{x_2-x_1}` — which KaTeX never sees because there is no
 * `$...$`.
 *
 * Strategy: find every run of "math characters" that contains at least one `/\\command` or a
 * comparison symbol. A run is delimited by prose (words of 2+ letters), so an interval such as
 * `[4, 9) \cup (9, \infty)` is captured whole while a following sentence is not.
 */
function findBareMathRuns(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];

  /**
   * A math run: characters from the math alphabet, where a space is allowed only if the token
   * after it is not an English word. Written as an explicit scan because a single regex cannot
   * express "no prose word here".
   */
  const MATH_CHARS = /[0-9A-Za-z\\{}()[\]^_+\-*/=<>|.,:;&%!~'’]/;

  /**
   * Environments such as `\begin{cases} ... \end{cases}` and `\begin{aligned}` are single units.
   * Scanning them as ordinary characters split the block at the first space, which produced
   * `$\begin{cases} 2x +$ ky $= 4 \end{cases}$`.
   */
  const ENVIRONMENT = /\\begin\{([a-zA-Z*]+)\}[\s\S]*?\\end\{\1\}/g;
  const environmentRanges: Array<[number, number]> = [];
  for (const m of text.matchAll(ENVIRONMENT)) {
    if (m.index === undefined) continue;
    environmentRanges.push([m.index, m.index + m[0].length]);
  }
  const environmentEndAt = (i: number): number | undefined =>
    environmentRanges.find(([start]) => start === i)?.[1];
  const nextTokenIsProse = (s: string, at: number): boolean => {
    const rest = s.slice(at);
    const m = /^ +([A-Za-z]+)/.exec(rest);
    if (!m) return false;
    const word = m[1];
    if (MATH_WORDS.has(word.toLowerCase())) return false;
    // Two or more letters is normally a word — but a short run that is followed by an operator,
    // a digit, or `}` is a product of variables (`ky`, `ab`), not prose.
    if (word.length > 2) return true;
    const afterWord = rest.slice(m[0].length);
    if (/^\s*[=+\-*/^)}[\],;]/.test(afterWord) || /^\s*\d/.test(afterWord)) return false;
    return word.length >= 2;
  };

  let i = 0;
  while (i < text.length) {
    if (!MATH_CHARS.test(text[i])) {
      i += 1;
      continue;
    }

    // Extend the candidate run.
    let j = i;
    let sawCommand = false;
    let sawComparison = false;

    while (j < text.length) {
      const ch = text[j];
      if (ch === '\u0002') break; // masked existing math

      // A whole `\begin{env}...\end{env}` block is consumed verbatim.
      const envEnd = environmentEndAt(j);
      if (envEnd !== undefined) {
        sawCommand = true;
        j = envEnd;
        continue;
      }

      if (ch === '{') {
        // Consume a balanced group wholesale.
        let depth = 0;
        let k = j;
        for (; k < text.length; k++) {
          if (text[k] === '{') depth += 1;
          else if (text[k] === '}') {
            depth -= 1;
            if (depth === 0) {
              k += 1;
              break;
            }
          }
        }
        j = k;
        continue;
      }
      if (MATH_CHARS.test(ch)) {
        if (ch === '\\') sawCommand = true;
        if (/[=<>]/.test(ch)) sawComparison = true;
        j += 1;
        continue;
      }
      if (ch === ' ') {
        if (nextTokenIsProse(text, j)) break;
        j += 1;
        continue;
      }
      break;
    }

    // A sentence-ending period is punctuation, not part of the expression. It is only a decimal
    // point when a digit follows it (`9.5`), so a period at the very end is always stripped.
    while (j > i && (text[j - 1] === '.' || /[\s,;:]/.test(text[j - 1]))) {
      if (text[j - 1] === '.' && /[0-9]/.test(text[j] ?? '')) break;
      j -= 1;
    }

    // Trim a leading prose word: `The domain excludes x = 9` must become `x = 9`, not
    // `excludes x = 9`. A run that starts inside a sentence is anchored to its first operand.
    while (i < j) {
      const rest = text.slice(i, j);
      const leadingWord = /^([A-Za-z]{2,})(?=\s)/.exec(rest);
      if (!leadingWord) break;
      if (MATH_WORDS.has(leadingWord[1].toLowerCase())) break;
      i += leadingWord[0].length;
      while (i < j && text[i] === ' ') i += 1;
    }

    if (j > i && (sawCommand || sawComparison)) {
      spans.push([i, j]);
      i = j;
    } else {
      i += 1;
    }
  }

  return spans;
}

/**
 * Wraps bare LaTeX runs in `$...$` so KaTeX renders them.
 *
 * This is the fix for equations showing as literal `\frac{...}` / `\cup` / `\neq` text: the model
 * omitted the delimiters, so the renderer treated the commands as prose.
 */
export function wrapBareLatex(text: string): string {
  const source = String(text ?? '');
  if (!source) return source;

  // Mask existing `$...$` / `$$...$$` so they are never wrapped a second time.
  const existing: string[] = [];
  const masked = source.replace(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g, (m) => {
    existing.push(m);
    return `\u0002${existing.length - 1}\u0002`;
  });

  const spans = findBareMathRuns(masked);
  if (spans.length === 0) {
    // eslint-disable-next-line no-control-regex -- input sanitization: matching/stripping control chars is intentional
    return masked.replace(/\u0002(\d+)\u0002/g, (_, i) => existing[Number(i)]);
  }

  let out = '';
  let cursor = 0;
  for (const [start, end] of spans) {
    out += masked.slice(cursor, start);
    out += `$${masked.slice(start, end)}$`;
    cursor = end;
  }
  out += masked.slice(cursor);

  // eslint-disable-next-line no-control-regex -- input sanitization: matching/stripping control chars is intentional
  return out.replace(/\u0002(\d+)\u0002/g, (_, i) => existing[Number(i)]);
}
export function normalizeInlineMath(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return '';
  let text = fixDoubleEscapes(raw);

  // Convert standard LaTeX \(...\) and \[...\] delimiters to $...$ and $$...$$
  text = text.replace(/\\\[([\s\S]+?)\\\]/g, '$$$$$1$$$$').replace(/\\\(([\s\S]+?)\\\)/g, '$$$1$$');

  // Protect existing $$...$$ and $...$ math segments while normalizing bare math in prose
  const mathSegments: string[] = [];
  const masked = text.replace(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g, (m) => {
    mathSegments.push(m);
    return `\u0002${mathSegments.length - 1}\u0002`;
  });

  const processed = masked
    // Convert plain function equations like "f(x) = sqrt(x - 3)" -> "$f(x) = \sqrt{x - 3}$"
    .replace(/\b([fghpFGH]\s*\(\s*[a-zA-Z]\s*\)\s*=\s*)sqrt\s*\(([^()]+)\)/g, '$$$1\\sqrt{$2}$$')
    // Convert standalone plain "sqrt(x - 3)" -> "$\sqrt{x - 3}$"
    .replace(/\bsqrt\s*\(([^()]+)\)/g, '$\\sqrt{$1}$')
    // Wrap bare \frac{...}{...} and \sqrt{...} outside $...$
    .replace(
      /(?:[a-zA-Z]\([a-zA-Z]\)\s*=\s*)?\\(?:d?frac\s*\{[^{}]*\}\s*\{[^{}]*\}|sqrt\s*\{[^{}]*\})/g,
      (m) => `$${m}$`
    );

  // eslint-disable-next-line no-control-regex -- input sanitization: matching/stripping control chars is intentional
  return processed.replace(/\u0002(\d+)\u0002/g, (_, idx) => {
    // Restored `$...$` segments; bare LaTeX around them is wrapped in a second pass below.
    return mathSegments[Number(idx)];
  });
}
function stripDelimiters(expr: string): string {
  let out = expr.trim();
  const pairs: Array<[string, string]> = [
    ['$$', '$$'],
    ['$', '$'],
    ['\\[', '\\]'],
    ['\\(', '\\)']
  ];
  for (const [open, close] of pairs) {
    if (out.startsWith(open) && out.endsWith(close) && out.length >= open.length + close.length) {
      out = out.slice(open.length, out.length - close.length).trim();
      break;
    }
  }
  return out.replace(/\$/g, '');
}

function balanceBraces(expr: string): string {
  let depth = 0;
  let out = '';
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    const escaped = i > 0 && expr[i - 1] === '\\';
    if (ch === '{' && !escaped) depth++;
    if (ch === '}' && !escaped) {
      if (depth === 0) continue; // drop stray closing brace
      depth--;
    }
    out += ch;
  }
  return out + '}'.repeat(depth);
}

/**
 * Wraps runs of plain English words in \text{...} so spaces and upright letters survive.
 * Skips LaTeX commands (\frac), \text{...} groups and known math function names.
 */
function wrapProseInText(expr: string): string {
  const protectedGroups: string[] = [];
  // Protect existing \text-like groups so they are not double wrapped.
  const masked = expr.replace(
    /\\(?:text|mathrm|textbf|mathbf|operatorname|mbox)\s*\{[^{}]*\}/g,
    (m) => {
      protectedGroups.push(m);
      return `\u0000${protectedGroups.length - 1}\u0000`;
    }
  );

  const wordRun =
    /([ \t]*)(?<![\\A-Za-z0-9_{])([A-Za-z]{2,}(?:[ \t]+[A-Za-z]{2,})*)(?![A-Za-z0-9_{])([ \t]*)/g;
  const wrapped = masked.replace(wordRun, (match, lead: string, words: string, trail: string) => {
    const parts = words.split(/\s+/);
    // A lone known math function (sin, log, ...) stays untouched
    if (parts.length === 1 && MATH_WORDS.has(parts[0].toLowerCase())) return match;
    // Short single tokens like "dx" / "ab" are most likely variable products
    if (parts.length === 1 && parts[0].length <= 3 && !PROSE_WORDS.has(parts[0].toLowerCase()))
      return match;
    // Spaces are kept inside \text so words stay separated from the surrounding math.
    return `\\text{${lead}${words}${trail}}`;
  });

  // eslint-disable-next-line no-control-regex -- input sanitization: matching/stripping control chars is intentional
  return wrapped.replace(/\u0000(\d+)\u0000/g, (_, i) => protectedGroups[Number(i)]);
}

/** Returns bare LaTeX (no outer delimiters) that is safe to hand to KaTeX. */
export function sanitizeFormula(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let expr = fixDoubleEscapes(raw);
  expr = stripDelimiters(expr);
  if (!expr) return '';
  expr = wrapProseInText(expr);
  // KaTeX does not need explicit \n and treats `\implies` fine; normalise stray newlines.
  expr = expr.replace(/\s*\n\s*/g, ' ');
  return balanceBraces(expr);
}

/** Light cleanup for prose that contains inline $...$ math and multi-bullet option breakdowns. */
export function sanitizeExplanation(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let out = normalizeInlineMath(raw);
  // Break inline bullet points like ". - $g(x)$" onto separate lines for readability
  out = out.replace(/^\s*-\s+/, '• ').replace(/([.!?])\s+-\s+(?=\$|[A-Za-z`])/g, '$1\n• ');
  return out;
}
