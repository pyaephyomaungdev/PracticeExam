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

/** Light cleanup for prose that contains inline $...$ math. */
export function sanitizeExplanation(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return fixDoubleEscapes(raw);
}
