/**
 * Rules for what may appear on a bank's formula sheet.
 *
 * The sheet is partly built from each question's worked steps. A step's `formula` is often a line
 * of given values ("a_1 = 2, r = 3"), a bare list of terms ("1, 4, 9, 16"), or a placeholder
 * ("N/A"). None of those is a formula a student can look up, so they are dropped here instead of
 * being shown (and, before this, truncated into things like "a_1 = 2, r").
 */

/** Camel-case identifiers the generator uses for parametric slots: firstTerm, commonDiff, … */
const PLACEHOLDER_NAME = /\b[a-z]{2,}[A-Z][A-Za-z]*\b/;

/** Text that is only numbers and punctuation, e.g. "1, 4, 9, 16" or "2^{10}". */
const NUMBERS_ONLY = /^[\d\s,.;:+\-−×*/^()[\]{}\\]*$/;

/** Filler that older banks stored where a real description was missing. */
const FILLER_TEXT = /^standard si\b/i;

/** Split on a separator character, ignoring any that sit inside (), [] or {}. */
function splitTopLevel(text: string, separators: string[]): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
    if (depth === 0 && separators.includes(ch)) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts;
}

/** Text with LaTeX commands and their unit/word arguments removed, for the placeholder check. */
function withoutLatexWords(text: string): string {
  return text
    .replace(/\\(?:text|textbf|textit|mathrm|mathbf|operatorname)\{[^}]*\}/g, ' ')
    .replace(/\\[A-Za-z]+/g, ' ');
}

/**
 * Returns the formula to show on the sheet, or null when the line is not a formula.
 *
 * A chain such as `F = ma = 5 × 3` keeps its general part (`F = ma`).
 */
export function generalizeFormula(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = raw
    .trim()
    .replace(/^\$+|\$+$/g, '')
    .trim();
  if (text.length < 3) return null;
  if (/^(n\s*\/\s*a|none|nil)$/i.test(text)) return null;
  // A blank in a sequence ("4, ___, 12") is an exercise, not a law.
  if (/_{3,}/.test(text)) return null;
  if (PLACEHOLDER_NAME.test(withoutLatexWords(text))) return null;
  if (NUMBERS_ONLY.test(text)) return null;

  // "a_1 = 2, r = 3" or "a_1 = 99, d": a list of given values, not one relationship.
  // LaTeX spacing commands (`\\,` `\\;`) contain a comma or semicolon that is not a separator.
  const spaced = text.replace(/\\[,;:!]/g, ' ');
  const clauses = splitTopLevel(spaced, [',', ';'])
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length > 1) {
    const listsGivens = clauses.some((clause) => {
      const sides = splitTopLevel(clause, ['=']);
      if (sides.length === 1) return true;
      return /^[-+−]?\d+(\.\d+)?$/.test(sides[sides.length - 1].trim());
    });
    if (listsGivens) return null;
  }

  const sides = splitTopLevel(text, ['=']).map((s) => s.trim());
  // "a_5 = 5^2": a worked value (the left side names a specific term), not a rule.
  if (sides.length === 2 && NUMBERS_ONLY.test(sides[1]) && /\d/.test(sides[0])) return null;
  if (sides.length > 2) return `${sides[0]} = ${sides[1]}`;
  return text;
}

/** Key for spotting the same formula written twice. */
export function formulaKey(latex: string): string {
  return latex.replace(/[\s$]+/g, '').toLowerCase();
}

/** Symbol names fit for a "Symbols:" line: placeholders such as `initialTerm` are left out. */
export function cleanSymbolList(names: string[]): string {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed || PLACEHOLDER_NAME.test(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    kept.push(trimmed);
  }
  return kept.join(', ');
}

/** A description worth showing: empty when it is only the generic filler older banks stored. */
export function meaningfulFormulaText(text: string | null | undefined): string {
  const trimmed = (text ?? '').trim();
  return FILLER_TEXT.test(trimmed) ? '' : trimmed;
}
