/**
 * Pure helpers for turning question-editor form state into stored answer data.
 *
 * Kept out of the component so the index bookkeeping can be tested directly: the editor lets a
 * student leave option rows blank, and blank rows are dropped on save, so every correct-answer
 * index must be re-mapped through the kept rows.
 */

export interface KeptOption {
  /** Trimmed option text as it will be stored. */
  text: string;
  /** Index of this option in the form's original (untrimmed) row list. */
  originalIndex: number;
}

export function keptOptions(options: string[]): KeptOption[] {
  return options
    .map((o, originalIndex) => ({ text: o.trim(), originalIndex }))
    .filter((o) => o.text.length > 0);
}

/** Correct answer for a single-select MCQ, resolved through the kept rows. Empty if none. */
export function singleCorrectAnswer(options: string[], correctRow: number): string {
  const kept = keptOptions(options);
  return kept.find((o) => o.originalIndex === correctRow)?.text ?? '';
}

/** Correct answers for a multi-select MCQ, resolved through the kept rows. */
export function multiCorrectAnswers(options: string[], correctRows: number[]): string[] {
  const kept = keptOptions(options);
  return correctRows
    .map((row) => kept.find((o) => o.originalIndex === row)?.text)
    .filter((t): t is string => Boolean(t));
}

/**
 * The form stores tolerance as a whole percentage (2 means 2%). The grader works in fractions
 * (0.02), so conversion happens exactly once, here.
 */
export function percentToTolerance(percent: number): number {
  return Number((percent / 100).toFixed(6));
}
