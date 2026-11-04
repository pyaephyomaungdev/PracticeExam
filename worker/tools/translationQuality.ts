/**
 * Validation for the translation sub-agent's output.
 *
 * The sub-agent returned whatever it produced and the merge step accepted it silently. A dropped
 * option or a shortened `steps` array would then render as a mismatched bilingual question:
 * options shifted by one, answers appearing against the wrong choice, or the derivation skipping
 * a step. These helpers detect that before it ever reaches the student.
 */

export interface TranslationSourceItem {
  questionText: string;
  options?: string[];
  steps?: Array<{ title: string; explanation: string }>;
}

export interface TranslationLanguagePayload {
  questionText?: unknown;
  options?: unknown;
  steps?: unknown;
  answerRemark?: unknown;
}

export type TranslationIssueCode =
  | 'missing_question_text'
  | 'option_count_mismatch'
  | 'step_count_mismatch'
  | 'empty_option'
  | 'empty_step'
  | 'untranslated';

export interface TranslationIssue {
  code: TranslationIssueCode;
  /** Human-readable explanation, safe to show in a build log. */
  message: string;
}

export interface TranslationValidation {
  /** True when the payload is structurally usable for this source item. */
  ok: boolean;
  issues: TranslationIssue[];
  /** Payload with unusable parts removed (e.g. wrong-length option arrays dropped). */
  sanitized: TranslationLanguagePayload;
}

const normalize = (s: unknown) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');

/**
 * A translation that is byte-identical to the source is suspicious but not always wrong
 * (an option like "$[3, \infty)$" must stay identical). Only prose fields are checked.
 */
function looksUntranslated(source: string, translated: string): boolean {
  const a = normalize(source);
  const b = normalize(translated);
  if (!a || !b) return false;
  if (a !== b) return false;
  // Pure math/notation is language-neutral and legitimately identical.
  const withoutMath = a.replace(/\$[^$]*\$/g, '').replace(/[\d\s.,;:()[\]{}+\-*/=<>^%]+/g, '');
  return withoutMath.length > 12;
}

export function validateTranslation(
  source: TranslationSourceItem,
  payload: unknown
): TranslationValidation {
  const issues: TranslationIssue[] = [];
  const sanitized: TranslationLanguagePayload = {};

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      ok: false,
      issues: [
        {
          code: 'missing_question_text',
          message: 'Translation payload was missing or not an object.'
        }
      ],
      sanitized
    };
  }

  const p = payload as Record<string, unknown>;

  // Question stem
  const qText = normalize(p.questionText);
  if (!qText) {
    issues.push({
      code: 'missing_question_text',
      message: 'Translated question text was empty; the English stem will be shown instead.'
    });
  } else {
    sanitized.questionText = qText;
    if (looksUntranslated(source.questionText, qText)) {
      issues.push({
        code: 'untranslated',
        message: 'Translated question text is identical to the English source.'
      });
    }
  }

  // Options
  const sourceOptions = source.options || [];
  if (sourceOptions.length > 0) {
    if (!Array.isArray(p.options)) {
      issues.push({
        code: 'option_count_mismatch',
        message: `Expected ${sourceOptions.length} translated options, got none. Options fall back to English.`
      });
    } else if (p.options.length !== sourceOptions.length) {
      issues.push({
        code: 'option_count_mismatch',
        message: `Option count mismatch: expected ${sourceOptions.length}, got ${p.options.length}. The translated options were discarded to avoid misaligning the answer.`
      });
    } else {
      const opts = p.options.map((o) => normalize(o));
      if (opts.some((o) => !o)) {
        issues.push({
          code: 'empty_option',
          message: 'At least one translated option was empty.'
        });
      } else {
        sanitized.options = opts;
      }
    }
  }

  // Steps
  const sourceSteps = source.steps || [];
  if (sourceSteps.length > 0) {
    if (!Array.isArray(p.steps)) {
      issues.push({
        code: 'step_count_mismatch',
        message: `Expected ${sourceSteps.length} translated steps, got none. Steps fall back to English.`
      });
    } else if (p.steps.length !== sourceSteps.length) {
      issues.push({
        code: 'step_count_mismatch',
        message: `Step count mismatch: expected ${sourceSteps.length}, got ${p.steps.length}. The translated steps were discarded so the derivation cannot skip or repeat a step.`
      });
    } else {
      const steps: Array<{ title: string; explanation: string }> = [];
      let bad = false;
      p.steps.forEach((raw, i) => {
        const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const title = normalize(s.title);
        const explanation = normalize(s.explanation);
        if (!title && !explanation) {
          bad = true;
          return;
        }
        steps.push({
          title: title || sourceSteps[i]?.title || `Step ${i + 1}`,
          explanation: explanation || sourceSteps[i]?.explanation || ''
        });
      });
      if (bad) {
        issues.push({
          code: 'empty_step',
          message: 'At least one translated step was empty; it will use the English text.'
        });
      }
      if (steps.length === sourceSteps.length) sanitized.steps = steps;
    }
  }

  const answerRemark = normalize(p.answerRemark);
  if (answerRemark) sanitized.answerRemark = answerRemark;

  // Structural problems are fatal; cosmetic ones (untranslated/empty) are not.
  const fatal = issues.some(
    (i) =>
      i.code === 'option_count_mismatch' ||
      i.code === 'step_count_mismatch' ||
      i.code === 'missing_question_text'
  );

  return { ok: !fatal, issues, sanitized };
}

/**
 * Merges validated translations into the question objects, dropping any payload that failed
 * structural validation and recording what happened.
 */
export function mergeValidatedTranslations<
  T extends { questionText: string; options?: string[]; steps?: any[] }
>(
  questions: T[],
  byIndex: Map<number, Record<string, unknown>>,
  languageCodes: string[]
): { merged: T[]; problems: Array<{ index: number; issues: TranslationIssue[] }> } {
  const problems: Array<{ index: number; issues: TranslationIssue[] }> = [];

  const merged = questions.map((q, idx) => {
    const payload = byIndex.get(idx);
    if (!payload) return q;

    const translations: Record<string, any> = {};
    const itemIssues: TranslationIssue[] = [];

    for (const code of languageCodes) {
      const result = validateTranslation(
        {
          questionText: q.questionText,
          options: q.options,
          steps: Array.isArray(q.steps)
            ? q.steps.map((s: any, i: number) => ({
                title: String(s?.title ?? `Step ${i + 1}`),
                explanation: String(s?.explanation ?? '')
              }))
            : []
        },
        payload[code]
      );
      itemIssues.push(...result.issues);
      if (result.ok && (result.sanitized.questionText || result.sanitized.options)) {
        translations[code] = result.sanitized;
      }
    }

    if (itemIssues.length > 0) problems.push({ index: idx, issues: itemIssues });
    if (Object.keys(translations).length === 0) return q;

    return {
      ...q,
      translations: {
        ...((q as any).translations || {}),
        ...translations
      }
    } as T;
  });

  return { merged, problems };
}
