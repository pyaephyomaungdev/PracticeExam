/**
 * Robust Answer Parsing, Tolerance Calculation, and Grading Engine.
 *
 * Handles student inputs including:
 * - Commas vs decimal dots (1,234.5 vs 1.234,5 or 1,5)
 * - Scientific notation in various forms (1.5e-3, 1.5 x 10^-3, 1.5 * 10³)
 * - Unicode minus signs and multiplication symbols
 * - Simple fractions (3/4, -5/8)
 * - Trailing units (42.5 N, 12 m/s, 100%)
 * - MCQ option letter resolution ('B' vs full text, '(A)' prefix stripping)
 * - True/False variants ('T', 'True', 'true', 'F', etc.)
 * - Multi-select array and delimiter splitting
 */

import { tryEvaluateExpression } from './safeMath';

// Unicode minus and multiplication normalization
const UNICODE_MINUS = /[\u2212\u2012\u2013\u2014\u2015\uFE63\uFF0D]/g;
const UNICODE_MULT = /[\u00D7\u00B7\u22C5\u2219]/g;

/**
 * Normalizes a student or expected numeric string into a clean number.
 * Returns null if the value cannot be parsed as a finite number.
 */
export function parseNumericAnswer(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }

  let s = String(raw).trim();
  if (!s) return null;

  // Strip surrounding LaTeX math delimiters ($...$, $$...$$, \(...\), \[...\])
  s = s
    .replace(/^\s*\$+|\$+\s*$/g, '')
    .replace(/^\s*\\\(\s*|\s*\\\)\s*$/g, '')
    .replace(/^\s*\\\[\s*|\s*\\\]\s*$/g, '')
    .trim();

  // Strip leading variable/function assignment or approximation prefixes:
  // e.g. "x = 5", "y = -3.5", "f(2) = 14", "f^{-1}(x) = 4", "≈ 3.14", "= 42"
  s = s.replace(/^\s*(?:[A-Za-z_][A-Za-z0-9_^\\{}]*(?:\s*\([^=]*\))?\s*)?[=≈≃≅]\s*/, '').trim();

  // Replace unicode minuses with standard hyphen-minus
  s = s.replace(UNICODE_MINUS, '-');
  // Replace unicode multiplication with asterisk
  s = s.replace(UNICODE_MULT, '*');

  // Convert simple LaTeX fractions: \frac{a}{b}, -\frac{a}{b}, \dfrac{a}{b}
  const latexFracMatch =
    /^\s*([+-]?)\s*\\[dt]?frac\s*\{\s*([+-]?\d+(?:\.\d+)?)\s*\}\s*\{\s*([+-]?\d+(?:\.\d+)?)\s*\}\s*(?:[a-zA-Z%].*)?$/.exec(
      s
    );
  if (latexFracMatch) {
    const sign = latexFracMatch[1] === '-' ? -1 : 1;
    const num = Number(latexFracMatch[2]);
    const denom = Number(latexFracMatch[3]);
    if (Number.isFinite(num) && Number.isFinite(denom) && denom !== 0) {
      return sign * (num / denom);
    }
  }

  // 1. Check for simple fraction format: e.g. "3/4", "-7/8", "12 / 5"
  const fractionMatch =
    /^\s*([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)\s*(?:[a-zA-Z%].*)?$/.exec(s);
  if (fractionMatch) {
    const num = Number(fractionMatch[1]);
    const denom = Number(fractionMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(denom) && denom !== 0) {
      return num / denom;
    }
  }

  // 2. Check for scientific notation with 10^e or 10**e:
  // e.g. "1.5 * 10^-3", "2.4 x 10^5", "3.2*10**4", "1.2 * 10³"
  const sciSuperMatch =
    /^\s*([+-]?\d+(?:[.,]\d+)?)\s*(?:\*|[xX]|\b)\s*10\s*(?:\^|\*\*|\b)?\s*([+-]?\d+|[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+)\s*(?:[a-zA-Z%].*)?$/.exec(
      s
    );
  if (sciSuperMatch) {
    let coeffStr = sciSuperMatch[1];
    let expStr = sciSuperMatch[2];

    // Convert superscript exponent digits if present
    const superMap: Record<string, string> = {
      '⁰': '0',
      '¹': '1',
      '²': '2',
      '³': '3',
      '⁴': '4',
      '⁵': '5',
      '⁶': '6',
      '⁷': '7',
      '⁸': '8',
      '⁹': '9',
      '⁺': '+',
      '⁻': '-'
    };
    expStr = expStr.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/g, (ch) => superMap[ch] || ch);

    // Normalize comma in coefficient
    coeffStr = coeffStr.replace(',', '.');
    const coeff = Number(coeffStr);
    const exponent = Number(expStr);
    if (Number.isFinite(coeff) && Number.isFinite(exponent)) {
      return coeff * Math.pow(10, exponent);
    }
  }

  // 3. Handle thousands vs decimal separators:
  // Examples:
  // "1,234.50" (comma thousands, dot decimal)
  // "1.234,50" (dot thousands, comma decimal)
  // "1,5" (comma decimal)
  // "1,000" (comma thousands)
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma > lastDot) {
      // European format: 1.234,56 -> 1234.56
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,234.56 -> 1234.56
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Only commas present: distinguish "1,000" (thousands) vs "1,5" or "0,25" (decimal)
    // If comma is followed by exactly 3 digits and either end-of-number or another comma: thousands
    if (/^\s*[+-]?\d{1,3}(?:,\d{3})+(?:\s*[a-zA-Z%].*)?$/.test(s)) {
      s = s.replace(/,/g, '');
    } else {
      // Treat as decimal comma
      s = s.replace(',', '.');
    }
  }

  // 4. Extract leading numeric token (ignoring trailing units like "m/s", "N", "kg", "%")
  const leadingNumMatch = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(s);
  if (leadingNumMatch) {
    const parsed = Number(leadingNumMatch[1]);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // 5. Fallback: evaluate constant math expressions containing digits (e.g. "\sqrt{2}", "2\pi", "(3+5)/2")
  if (/\d/.test(s)) {
    const evaluated = tryEvaluateExpression(s);
    if (evaluated !== null) {
      return evaluated;
    }
  }

  return null;
}

/**
 * Clamps and normalizes a tolerance value.
 * Handles AI-provided percentages (e.g. 5 or 5% -> 0.05).
 */
export function clampTolerance(rawTolerance: unknown, defaultTolerance = 0.05): number {
  if (rawTolerance === undefined || rawTolerance === null || rawTolerance === '') {
    return defaultTolerance;
  }

  let tol: number | null = null;
  if (typeof rawTolerance === 'number') {
    tol = rawTolerance;
  } else if (typeof rawTolerance === 'string') {
    const raw = rawTolerance.trim();
    const hasPercentSuffix = raw.endsWith('%');
    tol = parseNumericAnswer(raw);
    if (hasPercentSuffix && tol !== null) tol = tol / 100;
  }

  if (tol === null || !Number.isFinite(tol) || tol <= 0) {
    return defaultTolerance;
  }

  // Guard against AI whole-percentage tolerances (e.g. 5 instead of 0.05)
  if (tol > 1) {
    tol = tol / 100;
  }

  // Clamp within reasonable grading bounds [0.0001, 0.5]
  return Math.max(0.0001, Math.min(0.5, tol));
}

/**
 * Grades a numeric user answer against the target with relative tolerance and rounding slack.
 */
export function gradeNumericAnswer(
  userAnswer: unknown,
  expectedAnswer: unknown,
  tolerance?: number,
  decimals?: number
): boolean {
  const userNum = parseNumericAnswer(userAnswer);
  const expectedNum = parseNumericAnswer(expectedAnswer);

  if (userNum === null || expectedNum === null) {
    return false;
  }

  const tol = clampTolerance(tolerance);
  const relativeDelta = Math.abs(expectedNum) * tol;

  // If decimals are specified, add rounding slack equal to half the last decimal place
  let allowedDelta = relativeDelta;
  if (decimals !== undefined && decimals !== null && Number.isFinite(decimals) && decimals >= 0) {
    const roundingSlack = 0.5 * Math.pow(10, -Math.floor(decimals));
    allowedDelta = Math.max(relativeDelta, roundingSlack);
  } else {
    // Fallback minimum absolute delta for numbers close to zero
    allowedDelta = Math.max(relativeDelta, 1e-4);
  }

  return Math.abs(userNum - expectedNum) <= allowedDelta;
}

/**
 * Normalizes an option string for whitespace, casing, and quote stripping.
 */
export function normalizeOptionText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/^["'`“‘]+|["'`”’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

/**
 * Resolves a raw correctAnswer into the exact string matching one of the options.
 * Handles letter representations ('B', 'B.', '(B)', 'Option B'), exact matches, and normalized matches.
 */
export function resolveCorrectAnswerToOption(correctAnswer: unknown, options: string[]): string {
  if (!Array.isArray(options) || options.length === 0) {
    return String(correctAnswer ?? '').trim();
  }

  const rawStr = String(correctAnswer ?? '').trim();
  if (!rawStr) return rawStr;

  // 1. Direct exact match in options
  if (options.includes(rawStr)) {
    return rawStr;
  }

  // 2. Normalized match against options
  const normRaw = normalizeOptionText(rawStr);
  const matchedOpt = options.find((opt) => normalizeOptionText(opt) === normRaw);
  if (matchedOpt) {
    return matchedOpt;
  }

  // 3. Check for single letter or letter with punctuation: 'A', 'B.', '(C)', 'Option D'
  const letterMatch = /^(?:Option\s+|Choice\s+)?\(?([A-Za-z])\)?[.:\s-]*$/i.exec(rawStr);
  if (letterMatch) {
    const letter = letterMatch[1].toUpperCase();
    const letterIdx = OPTION_LETTERS.indexOf(letter);
    if (letterIdx !== -1 && letterIdx < options.length) {
      return options[letterIdx];
    }
  }

  // 4. Check if correctAnswer starts with letter prefix followed by text: "A) 42.5"
  const prefixAndTextMatch = /^(?:Option\s+)?\(?([A-Za-z])\)?[.:\s-]+(.*)$/i.exec(rawStr);
  if (prefixAndTextMatch) {
    const letter = prefixAndTextMatch[1].toUpperCase();
    const remainder = normalizeOptionText(prefixAndTextMatch[2]);
    const letterIdx = OPTION_LETTERS.indexOf(letter);

    // If letter index matches and remainder matches option
    if (letterIdx !== -1 && letterIdx < options.length) {
      const optByLetter = options[letterIdx];
      if (!remainder || normalizeOptionText(optByLetter).includes(remainder)) {
        return optByLetter;
      }
    }

    // Try matching remainder alone against options
    if (remainder) {
      const byRemainder = options.find((opt) => normalizeOptionText(opt) === remainder);
      if (byRemainder) return byRemainder;
    }
  }

  // 5. Check if options have letter prefixes like "A) Foo" while correctAnswer is "Foo"
  for (let i = 0; i < options.length; i++) {
    const opt = options[i];
    const strippedOpt = opt.replace(/^(?:Option\s+)?\(?[A-Za-z]\)?[.:\s-]+/i, '').trim();
    if (normalizeOptionText(strippedOpt) === normRaw) {
      return opt;
    }
  }

  return rawStr;
}

/**
 * Grades a single-select Multiple Choice response.
 */
export function gradeMcqAnswer(
  userAnswer: unknown,
  correctAnswer: unknown,
  options: string[] = []
): boolean {
  if (userAnswer === null || userAnswer === undefined || userAnswer === '') return false;
  if (correctAnswer === null || correctAnswer === undefined || correctAnswer === '') return false;

  const resolvedTarget = resolveCorrectAnswerToOption(correctAnswer, options);
  const resolvedUser = resolveCorrectAnswerToOption(userAnswer, options);

  // Direct comparison of resolved choices
  if (resolvedUser === resolvedTarget) return true;

  // Normalized string comparison
  return normalizeOptionText(resolvedUser) === normalizeOptionText(resolvedTarget);
}

/**
 * Grades True/False answers, normalizing variations of True and False.
 */
export function gradeTrueFalseAnswer(userAnswer: unknown, correctAnswer: unknown): boolean {
  if (userAnswer === null || userAnswer === undefined) return false;

  const toBool = (val: unknown): boolean | null => {
    const s = String(val).trim().toLowerCase();
    if (['true', 't', 'yes', 'y', '1', 'correct'].includes(s)) return true;
    if (['false', 'f', 'no', 'n', '0', 'incorrect'].includes(s)) return false;
    return null;
  };

  const userBool = toBool(userAnswer);
  const targetBool = toBool(correctAnswer);

  if (userBool === null || targetBool === null) {
    return normalizeOptionText(userAnswer) === normalizeOptionText(correctAnswer);
  }

  return userBool === targetBool;
}

/**
 * Grades a multi-select MCQ answer, supporting array format and delimiter splitting.
 */
export function gradeMultiSelectAnswer(
  userAnswer: unknown,
  correctAnswer: unknown,
  options: string[] = []
): boolean {
  const toArray = (val: unknown): string[] => {
    if (Array.isArray(val)) return val.map((x) => String(x));
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed) return [];
      // Split by newline, comma, semicolon, or JSON array
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) return parsed.map((x) => String(x));
        } catch {
          /* ignore */
        }
      }
      return trimmed
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return [];
  };

  const userArr = toArray(userAnswer);
  const targetArr = toArray(correctAnswer);

  if (userArr.length === 0 || targetArr.length === 0) return false;
  if (userArr.length !== targetArr.length) return false;

  const resolvedUserSet = new Set(
    userArr.map((ans) => normalizeOptionText(resolveCorrectAnswerToOption(ans, options)))
  );
  const resolvedTargetSet = new Set(
    targetArr.map((ans) => normalizeOptionText(resolveCorrectAnswerToOption(ans, options)))
  );

  if (resolvedUserSet.size !== resolvedTargetSet.size) return false;
  for (const item of resolvedTargetSet) {
    if (!resolvedUserSet.has(item)) return false;
  }

  return true;
}

const FILL_BLANK_SPLIT = /\[\[blank\]\]/gi;

/** How many `[[blank]]` markers are in a stem. Zero means the UI should still offer one input. */
export function countFillBlanks(text: string | undefined): number {
  const matches = String(text ?? '').match(FILL_BLANK_SPLIT);
  return matches?.length ?? 0;
}

/** Splits a stem on `[[blank]]` markers, preserving surrounding text (including LaTeX). */
export function splitFillBlankPrompt(text: string | undefined): string[] {
  return String(text ?? '').split(FILL_BLANK_SPLIT);
}

function toAnswerTokens(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((x) => String(x ?? ''));
  if (val === null || val === undefined) return [];
  const s = String(val);
  return s.length > 0 ? [s] : [];
}

function blankMatches(user: string, expected: string, tolerance?: number): boolean {
  const u = user.trim();
  const e = expected.trim();
  if (!u || !e) return false;
  if (gradeNumericAnswer(u, e, tolerance)) return true;
  return normalizeOptionText(u) === normalizeOptionText(e);
}

/**
 * Fill-in-the-blank grading.
 *
 * One blank: `correctAnswer` is a string or an array of accepted variants (any match passes).
 * Several blanks: `correctAnswer[i]` is the answer for blank i. No fuzzy string distance —
 * a misspelt term is a miss, which is the point of terminology questions.
 */
export function gradeFillBlankAnswer(
  userAnswer: unknown,
  correctAnswer: unknown,
  blankCount = 1,
  tolerance?: number
): boolean {
  const detail = gradeFillBlanksDetail(userAnswer, correctAnswer, blankCount, tolerance);
  return detail.total > 0 && detail.correctCount === detail.total;
}

export interface FillBlankGradeDetail {
  correctCount: number;
  total: number;
}

export function gradeFillBlanksDetail(
  userAnswer: unknown,
  correctAnswer: unknown,
  blankCount = 1,
  tolerance?: number
): FillBlankGradeDetail {
  const total = Math.max(1, blankCount);
  const userTokens = toAnswerTokens(userAnswer);
  const expectedTokens = toAnswerTokens(correctAnswer);

  if (total === 1) {
    const user = userTokens[0] ?? '';
    if (!user.trim() || expectedTokens.length === 0) return { correctCount: 0, total };
    const hit = expectedTokens.some((expected) => blankMatches(user, expected, tolerance));
    return { correctCount: hit ? 1 : 0, total: 1 };
  }

  let correctCount = 0;
  for (let i = 0; i < total; i++) {
    const user = userTokens[i] ?? '';
    const expected = expectedTokens[i] ?? expectedTokens[0] ?? '';
    if (blankMatches(user, expected, tolerance)) correctCount += 1;
  }
  return { correctCount, total };
}

export interface MatchingPairLike {
  left: string;
  right: string;
}

/** Count how many left-items the student matched to the correct right-item. */
export function gradeMatchingPairs(
  userAnswer: unknown,
  pairs: MatchingPairLike[] | undefined
): { correct: number; total: number } {
  const total = pairs?.length ?? 0;
  if (total === 0) return { correct: 0, total: 0 };
  const userTokens = toAnswerTokens(userAnswer);
  let correct = 0;
  for (let i = 0; i < total; i++) {
    if (normalizeOptionText(userTokens[i]) === normalizeOptionText(pairs![i].right)) {
      correct += 1;
    }
  }
  return { correct, total };
}

function multiSelectPicks(
  userAnswer: unknown,
  correctAnswer: unknown,
  options: string[]
): { pickedCorrect: number; pickedWrong: number; totalCorrect: number; totalOptions: number } {
  const toArray = (val: unknown): string[] => {
    if (Array.isArray(val)) return val.map((x) => String(x));
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed) return [];
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) return parsed.map((x) => String(x));
        } catch {
          /* ignore */
        }
      }
      return trimmed
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return [];
  };

  const userArr = toArray(userAnswer);
  const targetArr = toArray(correctAnswer);
  const totalOptions = Math.max(options.length, 1);
  const resolvedTarget = new Set(
    targetArr.map((ans) => normalizeOptionText(resolveCorrectAnswerToOption(ans, options)))
  );
  const totalCorrect = Math.max(resolvedTarget.size, 1);
  let pickedCorrect = 0;
  let pickedWrong = 0;
  const seen = new Set<string>();
  for (const ans of userArr) {
    const resolved = normalizeOptionText(resolveCorrectAnswerToOption(ans, options));
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    if (resolvedTarget.has(resolved)) pickedCorrect += 1;
    else pickedWrong += 1;
  }
  return { pickedCorrect, pickedWrong, totalCorrect, totalOptions };
}

/**
 * Multi-select partial-credit ratio in [0, 1]:
 * `(pickedCorrect / totalCorrect) - (pickedWrong / totalOptions)`.
 */
export function multiSelectPartialRatio(
  userAnswer: unknown,
  correctAnswer: unknown,
  options: string[] = []
): number {
  const { pickedCorrect, pickedWrong, totalCorrect, totalOptions } = multiSelectPicks(
    userAnswer,
    correctAnswer,
    options
  );
  const raw = pickedCorrect / totalCorrect - pickedWrong / totalOptions;
  return Math.max(0, Math.min(1, raw));
}
