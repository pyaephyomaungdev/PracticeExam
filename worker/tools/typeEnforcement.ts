/**
 * Enforces the question types the student actually asked for.
 *
 * The orchestration prompt *asks* the model to use only the requested `type` values, but nothing
 * verified the response. In practice a model asked for MCQ-only still emitted
 * `type: "numerical"` items — which render as a fill-in-the-blank box the student never wanted.
 *
 * Policy per off-type item:
 *  - If the item's shape is unambiguous for an allowed type, coerce it (e.g. a two-option
 *    true/false item presented as MCQ when the student asked for MCQ only).
 *  - Otherwise drop it, so the replenishment loop can ask for a replacement.
 */

export interface RequestedTypePolicy {
  accepted: Set<string>;
  /** Types we can safely rewrite into an accepted type without changing the question's meaning. */
  coercions: Array<{ from: string; to: string; when: (q: any) => boolean }>;
}

export interface TypeFilterResult<T = any> {
  kept: T[];
  dropped: Array<{ question: T; reason: string; declaredType: string }>;
  coerced: Array<{ question: T; from: string; to: string }>;
}

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/** Canonical question types the generator may emit. Aliases collapse to these names. */
const KNOWN_TYPES = new Set([
  'mcq_single',
  'mcq_multi',
  'true_false',
  'numerical',
  'parametric',
  'fill_blank',
  'matching',
  'short_answer'
]);

const TYPE_ALIASES: Record<string, string> = {
  fill_in_the_blank: 'fill_blank',
  fill_in_blank: 'fill_blank',
  'fill-in-the-blank': 'fill_blank',
  matching_pairs: 'matching',
  shortanswer: 'short_answer',
  'short-answer': 'short_answer'
};

function canonicalizeType(declared: string): string {
  return TYPE_ALIASES[declared] ?? declared;
}

const hasOptions = (q: any): boolean => Array.isArray(q?.options) && q.options.length >= 2;

/**
 * A numeric answer that is actually a number.
 *
 * Intervals (`(-∞, 3]`), sets, and algebraic expressions are not numeric answers — a student
 * cannot type them into a number box — so they must not pass as `numerical`.
 */
export function isPlainNumericAnswer(answer: unknown): boolean {
  if (typeof answer === 'number') return Number.isFinite(answer);
  if (typeof answer !== 'string') return false;

  const cleaned = answer
    .trim()
    .replace(/^\$+|\$+$/g, '')
    .replace(/\\(?:text|mathrm)\{[^}]*\}/g, '')
    .replace(/\\[,;!]/g, '')
    .trim();
  if (!cleaned) return false;

  // Strip a trailing unit ("42.5 N") but keep the number.
  const numericPart = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(cleaned);
  if (!numericPart) return false;

  // Anything after the number must be a unit, not maths or a range.
  // Units legitimately contain `/`, `^`, `·`, `%`, and letters (m/s^2, J/(mol·K), kg·m).
  // They never contain `=`, relational operators, brackets, or a bare operator between numbers.
  const rest = cleaned.slice(numericPart[0].length).trim();
  if (!rest) return true;
  if (/[=<>()[\]{}]/.test(rest)) return false;
  // A second number in the rest means this is a range or a sum, not a unit.
  if (/\d/.test(rest) && !/\^\s*-?\d+\s*$/.test(rest)) return false;
  return true;
}

export function buildRequestedTypePolicy(requested: string[]): RequestedTypePolicy {
  const accepted = new Set(requested);
  const coercions: RequestedTypePolicy['coercions'] = [];

  // True/False is a two-option MCQ. If the student asked for MCQ, present it as one rather than
  // deleting a usable question — the answer is still exactly one of the options.
  if (accepted.has('mcq_single') && !accepted.has('true_false')) {
    coercions.push({ from: 'true_false', to: 'mcq_single', when: (q) => hasOptions(q) });
  }
  // A "numerical" item that arrived with options is really an MCQ with numeric options.
  if (accepted.has('mcq_single') && !accepted.has('numerical')) {
    coercions.push({
      from: 'numerical',
      to: 'mcq_single',
      when: (q) => hasOptions(q) && q?.correctAnswer !== undefined
    });
  }

  return { accepted, coercions };
}

/**
 * Filters a model response down to the requested types.
 *
 * Unknown types are dropped with a reason — never rewritten to a different kind of question.
 * Name aliases (`fill_in_the_blank` → `fill_blank`) are canonicalisation, not a type change.
 */
export function enforceRequestedTypes<T extends Record<string, any>>(
  questions: T[],
  requested: string[]
): TypeFilterResult<T> {
  if (requested.length === 0) {
    return { kept: questions, dropped: [], coerced: [] };
  }

  const policy = buildRequestedTypePolicy(requested.map(canonicalizeType));
  const kept: T[] = [];
  const dropped: TypeFilterResult<T>['dropped'] = [];
  const coerced: TypeFilterResult<T>['coerced'] = [];

  for (const original of questions) {
    const q: any = { ...original };
    const declared = isNonEmptyString(q.type) ? String(q.type).trim() : '';

    const normalized = declared ? canonicalizeType(declared) : '';

    if (!normalized) {
      dropped.push({
        question: original,
        declaredType: declared,
        reason: 'Question has no "type" field.'
      });
      continue;
    }

    if (!KNOWN_TYPES.has(normalized)) {
      dropped.push({
        question: original,
        declaredType: declared,
        reason: `Unknown type "${declared}" — not a recognised question type.`
      });
      continue;
    }

    if (policy.accepted.has(normalized)) {
      // Validate shape even for allowed types: an MCQ with one option cannot be answered.
      if ((normalized === 'mcq_single' || normalized === 'mcq_multi') && !hasOptions(q)) {
        dropped.push({
          question: original,
          declaredType: declared,
          reason: `${normalized} needs at least two options.`
        });
        continue;
      }
      if (normalized === 'numerical' && !isPlainNumericAnswer(q.correctAnswer)) {
        dropped.push({
          question: original,
          declaredType: declared,
          reason: 'numerical answer is not a plain number.'
        });
        continue;
      }
      if (normalized === 'parametric') {
        const formula = q?.parametricSpec?.answerFormula;
        const vars = q?.parametricSpec?.variables;
        if (!isNonEmptyString(formula) || !vars || Object.keys(vars).length === 0) {
          dropped.push({
            question: original,
            declaredType: declared,
            reason: 'parametric item has no usable template (formula + variables).'
          });
          continue;
        }
      }
      if (normalized === 'fill_blank') {
        const ans = q?.correctAnswer;
        const hasAnswer = Array.isArray(ans)
          ? ans.some((a: unknown) => isNonEmptyString(String(a ?? '')))
          : isNonEmptyString(ans);
        if (!hasAnswer) {
          dropped.push({
            question: original,
            declaredType: declared,
            reason: 'fill_blank needs at least one accepted answer.'
          });
          continue;
        }
      }
      if (normalized === 'matching') {
        const pairs = Array.isArray(q?.pairs) ? q.pairs : [];
        if (pairs.length < 2) {
          dropped.push({
            question: original,
            declaredType: declared,
            reason: 'matching item needs at least two pairs.'
          });
          continue;
        }
      }
      if (normalized === 'short_answer') {
        const rubric = Array.isArray(q?.rubric) ? q.rubric : [];
        if (rubric.length === 0) {
          dropped.push({
            question: original,
            declaredType: declared,
            reason: 'short_answer needs a keyword rubric.'
          });
          continue;
        }
      }
      if (normalized !== declared) {
        q.type = normalized;
        coerced.push({ question: q as T, from: declared, to: normalized });
      }
      kept.push(q as T);
      continue;
    }

    // Off-type: try a coercion, otherwise drop so the caller can request a replacement.
    const coercion = policy.coercions.find((c) => c.from === normalized && c.when(q));
    if (coercion) {
      q.type = coercion.to;
      coerced.push({ question: q as T, from: declared, to: coercion.to });
      kept.push(q as T);
      continue;
    }

    dropped.push({
      question: original,
      declaredType: declared,
      reason: `Type "${declared}" was not requested (${requested.join(', ')}).`
    });
  }

  return { kept, dropped, coerced };
}
