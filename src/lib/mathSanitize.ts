/**
 * Cleans AI-generated LaTeX so KaTeX renders it correctly.
 * Typical model mistakes handled here:
 *  - Over-escaped commands (`\\frac` instead of `\frac`)
 *  - Redundant math delimiters ($...$, $$...$$, \(...\), \[...\])
 *  - Plain-English words inside math mode ("Numerator zero: ...") which KaTeX
 *    would render as italic, space-less variables
 *  - Unbalanced curly braces
 */

const PROSE_WORDS = new Set(['for', 'and', 'the', 'if', 'so', 'at', 'by', 'is', 'or', 'to', 'of', 'we', 'are', 'not', 'has', 'any', 'all', 'now', 'let', 'get', 'use', 'try', 'but', 'as', 'be', 'on', 'it', 'no', 'yes', 'when', 'then', 'with', 'from', 'thus', 'hence']);

const MATH_WORDS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'log', 'ln', 'lim', 'max', 'min',
  'exp', 'det', 'gcd', 'mod', 'sup', 'inf', 'arg', 'dim', 'ker', 'deg'
]);

/** Fix over-escaped backslashes before letters: `\\frac` -> `\frac` (keeps `\\` line breaks). */
export function fixDoubleEscapes(text: string): string {
  return text.replace(/\\\\(?=[a-zA-Z])/g, '\\');
}

/**
 * Normalizes prose containing inline math so KaTeX renders all formulas cleanly:
 * - Converts \(...\) -> $...$ and \[...\] -> $$...$$
 * - Fixes double-escaped LaTeX macros (\\frac -> \frac)
 * - Converts plain-text sqrt(...) outside $...$ into $\sqrt{...}$
 * - Wraps bare LaTeX macros (\frac{a}{b}, \sqrt{x}, \infty, etc.) outside $...$ into $...$
 */
export function normalizeInlineMath(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return '';
  let text = fixDoubleEscapes(raw);

  // Convert standard LaTeX \(...\) and \[...\] delimiters to $...$ and $$...$$
  text = text
    .replace(/\\\[([\s\S]+?)\\\]/g, '$$$$$1$$$$')
    .replace(/\\\(([\s\S]+?)\\\)/g, '$$$1$$');

  // Protect existing $$...$$ and $...$ math segments while normalizing bare math in prose
  const mathSegments: string[] = [];
  const masked = text.replace(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g, (m) => {
    mathSegments.push(m);
    return `\u0002${mathSegments.length - 1}\u0002`;
  });

  let processed = masked
    // Convert plain function equations like "f(x) = sqrt(x - 3)" -> "$f(x) = \sqrt{x - 3}$"
    .replace(
      /\b([fghpFGH]\s*\(\s*[a-zA-Z]\s*\)\s*=\s*)sqrt\s*\(([^()]+)\)/g,
      '$$$1\\sqrt{$2}$$'
    )
    // Convert standalone plain "sqrt(x - 3)" -> "$\sqrt{x - 3}$"
    .replace(/\bsqrt\s*\(([^()]+)\)/g, '$\\sqrt{$1}$')
    // Wrap bare \frac{...}{...} and \sqrt{...} outside $...$
    .replace(
      /(?:[a-zA-Z]\([a-zA-Z]\)\s*=\s*)?\\(?:d?frac\s*\{[^{}]*\}\s*\{[^{}]*\}|sqrt\s*\{[^{}]*\})/g,
      (m) => `$${m}$`
    );

  return processed.replace(/\u0002(\d+)\u0002/g, (_, idx) => mathSegments[Number(idx)]);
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

  const wordRun = /([ \t]*)(?<![\\A-Za-z0-9_{])([A-Za-z]{2,}(?:[ \t]+[A-Za-z]{2,})*)(?![A-Za-z0-9_{])([ \t]*)/g;
  const wrapped = masked.replace(wordRun, (match, lead: string, words: string, trail: string) => {
    const parts = words.split(/\s+/);
    // A lone known math function (sin, log, ...) stays untouched
    if (parts.length === 1 && MATH_WORDS.has(parts[0].toLowerCase())) return match;
    // Short single tokens like "dx" / "ab" are most likely variable products
    if (parts.length === 1 && parts[0].length <= 3 && !PROSE_WORDS.has(parts[0].toLowerCase())) return match;
    // Spaces are kept inside \text so words stay separated from the surrounding math.
    return `\\text{${lead}${words}${trail}}`;
  });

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
  out = out
    .replace(/^\s*-\s+/, '• ')
    .replace(/([.!?])\s+-\s+(?=\$|[A-Za-z`])/g, '$1\n• ');
  return out;
}
