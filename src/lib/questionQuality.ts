/**
 * Question Quality, Health Validation, and Normalization Engine.
 *
 * Checks questions for common defects from AI models or messy file imports:
 * - Missing or invalid question types
 * - Empty question prompts
 * - Missing or misaligned correct answers
 * - Duplicate or empty MCQ options
 * - Malformed parametric variables or unparseable answer formulas
 * - AI whole-percentage tolerances (e.g. 5 instead of 0.05)
 * - True/False variants ('T', 'yes', '1' instead of 'True')
 */

import type {
  QuestionRecord,
  QuestionType,
  ParametricSpec,
  SolutionStep,
  DifficultyLevel
} from '../db/database';
import {
  clampTolerance,
  normalizeOptionText,
  parseNumericAnswer,
  resolveCorrectAnswerToOption
} from './answerMatching';
import { expressionVariables, isValidExpressionSyntax } from './safeMath';

export interface QuestionValidationResult {
  valid: boolean;
  healthy: boolean;
  issues: string[];
  repaired?: boolean;
}

const VALID_TYPES: QuestionType[] = [
  'mcq_single',
  'mcq_multi',
  'true_false',
  'numerical',
  'parametric'
];

const VALID_DIFFICULTIES: DifficultyLevel[] = ['foundation', 'exam_level', 'challenging'];

/**
 * Normalizes any raw question object into a guaranteed valid QuestionRecord shape.
 * Repairs minor formatting issues, clamps tolerances, aligns MCQ answers with options, etc.
 */
export function normalizeQuestionRecord(raw: any, fallbackBankId = 'imported-bank'): QuestionRecord {
  const id = String(raw?.id || `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const bankId = String(raw?.bankId || fallbackBankId);
  const serialCode = String(raw?.serialCode || `Q-${Math.floor(Math.random() * 9000 + 1000)}`);

  // 1. Question Type
  let type: QuestionType = 'mcq_single';
  if (raw?.type && VALID_TYPES.includes(raw.type)) {
    type = raw.type;
  } else if (raw?.parametricSpec && raw.parametricSpec.answerFormula) {
    type = 'parametric';
  } else if (raw?.options && Array.isArray(raw.options) && raw.options.length === 2) {
    const optsLower = raw.options.map((o: unknown) => String(o).trim().toLowerCase());
    if (optsLower.includes('true') && optsLower.includes('false')) {
      type = 'true_false';
    }
  }

  // 2. Topic & Difficulty
  const topic = String(raw?.topic || 'General Principles').trim() || 'General Principles';
  const difficulty: DifficultyLevel = VALID_DIFFICULTIES.includes(raw?.difficulty)
    ? raw.difficulty
    : 'exam_level';

  // 3. Question Text
  let questionText = String(
    raw?.questionText || raw?.question || raw?.prompt || raw?.stem || ''
  )
    .replace(/^Question prompt missing\s*/gi, '')
    .trim();
  if (!questionText) {
    questionText = 'Review the problem details and determine the correct answer.';
  }

  // 4. Options
  let rawOptions: string[] = [];
  if (Array.isArray(raw?.options)) {
    rawOptions = raw.options.map((o: unknown) => String(o ?? '').trim()).filter(Boolean);
  }

  // Clean duplicate options (case-insensitive deduplication while preserving order)
  const seenOptNorms = new Set<string>();
  const options: string[] = [];
  for (const opt of rawOptions) {
    const norm = normalizeOptionText(opt);
    if (!seenOptNorms.has(norm)) {
      seenOptNorms.add(norm);
      options.push(opt);
    }
  }

  // 5. Correct Answer & Type-Specific Alignment
  let correctAnswer: string | string[] = raw?.correctAnswer ?? '';

  if (type === 'true_false') {
    const tfOptions = ['True', 'False'];
    const normAns = String(correctAnswer).trim().toLowerCase();
    const isFalse = ['false', 'f', 'no', '0', 'incorrect'].includes(normAns);
    correctAnswer = isFalse ? 'False' : 'True';
    return {
      id,
      bankId,
      serialCode,
      type: 'true_false',
      topic,
      difficulty,
      questionText,
      options: tfOptions,
      correctAnswer,
      tolerance: clampTolerance(raw?.tolerance, 0.05),
      unit: raw?.unit ? String(raw.unit).trim() : undefined,
      decimals: typeof raw?.decimals === 'number' ? raw.decimals : undefined,
      answerRemark: raw?.answerRemark ? String(raw.answerRemark).trim() : undefined,
      steps: normalizeSteps(raw?.steps),
      sourceType: raw?.sourceType,
      sourceReference: raw?.sourceReference,
      diagramSpec: raw?.diagramSpec,
      playgroundSpec: raw?.playgroundSpec,
      eli5Spec: raw?.eli5Spec,
      translations: raw?.translations,
      reported: Boolean(raw?.reported),
      stats: normalizeStats(raw?.stats),
      createdAt: typeof raw?.createdAt === 'number' ? raw.createdAt : Date.now()
    };
  }

  if (type === 'mcq_single') {
    // If fewer than 2 options, fallback to default options
    if (options.length < 2) {
      if (options.length === 0) {
        options.push('Option A', 'Option B', 'Option C', 'Option D');
      } else if (options.length === 1) {
        options.push('Alternative Option');
      }
    }
    correctAnswer = resolveCorrectAnswerToOption(correctAnswer, options);
  } else if (type === 'mcq_multi') {
    let ansList: string[] = [];
    if (Array.isArray(correctAnswer)) {
      ansList = correctAnswer.map((x) => String(x));
    } else if (typeof correctAnswer === 'string' && correctAnswer.trim()) {
      ansList = correctAnswer.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
    }
    // Resolve each answer element
    correctAnswer = ansList.map((a) => resolveCorrectAnswerToOption(a, options));
    if (correctAnswer.length === 0 && options.length > 0) {
      correctAnswer = [options[0]];
    }
  } else if (type === 'numerical') {
    const parsedNum = parseNumericAnswer(correctAnswer);
    correctAnswer = parsedNum !== null ? String(parsedNum) : String(correctAnswer || '0');
  }

  // 6. Parametric Spec Normalization
  let parametricSpec: ParametricSpec | undefined = undefined;
  if (type === 'parametric') {
    const rawSpec = raw?.parametricSpec || {};
    const rawFormula = String(rawSpec.answerFormula || raw?.answerFormula || '').trim();
    // Clean $ delimiters or LaTeX tags from formula
    const cleanFormula = rawFormula.replace(/^\$+|\$+$/g, '').trim();

    const rawVars = rawSpec.variables && typeof rawSpec.variables === 'object' ? rawSpec.variables : {};
    const variables: Record<string, { min: number; max: number; step: number; unit?: string }> = {};

    for (const [k, v] of Object.entries(rawVars)) {
      const varName = k.trim();
      if (!varName) continue;
      const vObj = (v && typeof v === 'object' ? v : {}) as any;
      let min = typeof vObj.min === 'number' ? vObj.min : 1;
      let max = typeof vObj.max === 'number' ? vObj.max : 10;
      let step = typeof vObj.step === 'number' && vObj.step > 0 ? vObj.step : 1;
      if (min > max) [min, max] = [max, min];
      if (min === max) max = min + step * 5;
      variables[varName] = { min, max, step, unit: vObj.unit ? String(vObj.unit).trim() : undefined };
    }

    // If formula has variables not listed in variables map, add them with sensible defaults
    if (cleanFormula && isValidExpressionSyntax(cleanFormula)) {
      try {
        const formulaVars = expressionVariables(cleanFormula);
        for (const fv of formulaVars) {
          if (!variables[fv]) {
            variables[fv] = { min: 2, max: 20, step: 1 };
          }
        }
      } catch {
        /* ignore */
      }
    }

    parametricSpec = {
      variables,
      answerFormula: cleanFormula || '10',
      unit: rawSpec.unit ? String(rawSpec.unit).trim() : raw?.unit ? String(raw.unit).trim() : undefined,
      decimals: typeof rawSpec.decimals === 'number' ? rawSpec.decimals : 2
    };

    if (!correctAnswer) {
      correctAnswer = 'Formula calculated';
    }
  }

  return {
    id,
    bankId,
    serialCode,
    type,
    topic,
    difficulty,
    questionText,
    options,
    correctAnswer,
    tolerance: clampTolerance(raw?.tolerance, 0.05),
    unit: raw?.unit ? String(raw.unit).trim() : undefined,
    decimals: typeof raw?.decimals === 'number' ? raw.decimals : undefined,
    answerRemark: raw?.answerRemark ? String(raw.answerRemark).trim() : undefined,
    parametricSpec,
    steps: normalizeSteps(raw?.steps),
    sourceType: raw?.sourceType,
    sourceReference: raw?.sourceReference,
    diagramSpec: raw?.diagramSpec,
    playgroundSpec: raw?.playgroundSpec,
    eli5Spec: raw?.eli5Spec,
    translations: raw?.translations,
    reported: Boolean(raw?.reported),
    stats: normalizeStats(raw?.stats),
    createdAt: typeof raw?.createdAt === 'number' ? raw.createdAt : Date.now()
  };
}

function normalizeSteps(rawSteps: any): SolutionStep[] {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return [
      {
        title: 'Step 1 — Principle & Formulation',
        formula: '',
        explanation: 'Step-by-step verification based on course principles.'
      }
    ];
  }

  return rawSteps.map((s, idx) => {
    if (typeof s === 'string') {
      return {
        title: `Step ${idx + 1}`,
        formula: '',
        explanation: s.trim()
      };
    }
    const title = String(s?.title || s?.stepTitle || `Step ${idx + 1}`).trim();
    const formula = s?.formula ? String(s.formula).trim() : '';
    const explanation = String(s?.explanation || s?.desc || s?.text || '').trim();
    return { title, formula, explanation };
  });
}

function normalizeStats(rawStats: any) {
  return {
    timesSeen: typeof rawStats?.timesSeen === 'number' ? Math.max(0, rawStats.timesSeen) : 0,
    timesCorrect: typeof rawStats?.timesCorrect === 'number' ? Math.max(0, rawStats.timesCorrect) : 0,
    timesWrong: typeof rawStats?.timesWrong === 'number' ? Math.max(0, rawStats.timesWrong) : 0,
    lastAttemptedAt: typeof rawStats?.lastAttemptedAt === 'number' ? rawStats.lastAttemptedAt : undefined,
    bookmarked: Boolean(rawStats?.bookmarked)
  };
}

/**
 * Validates a QuestionRecord and reports health status and defects.
 */
export function validateQuestionRecord(q: QuestionRecord): QuestionValidationResult {
  const issues: string[] = [];

  // Question Prompt Check
  if (!q.questionText || q.questionText.trim().length === 0) {
    issues.push('Question prompt is empty.');
  }

  // Type-specific checks
  if (q.type === 'mcq_single') {
    if (!Array.isArray(q.options) || q.options.length < 2) {
      issues.push(`MCQ single-select must have at least 2 options (found ${q.options?.length || 0}).`);
    } else {
      const targetNorm = normalizeOptionText(q.correctAnswer);
      const hasMatch = q.options.some((opt) => normalizeOptionText(opt) === targetNorm);
      if (!hasMatch) {
        issues.push(`Correct answer "${q.correctAnswer}" does not match any of the provided options.`);
      }
    }
  } else if (q.type === 'mcq_multi') {
    if (!Array.isArray(q.options) || q.options.length < 2) {
      issues.push(`Multi-select item must have at least 2 options (found ${q.options?.length || 0}).`);
    }
    if (!Array.isArray(q.correctAnswer) || q.correctAnswer.length === 0) {
      issues.push('Multi-select item must have at least one correct answer selected.');
    }
  } else if (q.type === 'true_false') {
    if (!['True', 'False'].includes(String(q.correctAnswer))) {
      issues.push(`True/False item correct answer must be 'True' or 'False' (got "${q.correctAnswer}").`);
    }
  } else if (q.type === 'numerical') {
    const num = parseNumericAnswer(q.correctAnswer);
    if (num === null) {
      issues.push(`Numerical correct answer "${q.correctAnswer}" cannot be parsed as a valid finite number.`);
    }
  } else if (q.type === 'parametric') {
    if (!q.parametricSpec) {
      issues.push('Parametric question is missing parametricSpec.');
    } else {
      const spec = q.parametricSpec;
      if (!spec.answerFormula || !spec.answerFormula.trim()) {
        issues.push('Parametric formula is missing.');
      } else if (!isValidExpressionSyntax(spec.answerFormula)) {
        issues.push(`Parametric formula "${spec.answerFormula}" has invalid mathematical syntax.`);
      } else {
        // Check if formula refers to undefined variables
        try {
          const usedVars = expressionVariables(spec.answerFormula);
          const definedVars = Object.keys(spec.variables || {});
          const undefinedVars = usedVars.filter((v) => !definedVars.includes(v));
          if (undefinedVars.length > 0) {
            issues.push(
              `Parametric formula uses undeclared variable(s): ${undefinedVars.join(', ')}.`
            );
          }
        } catch (err: any) {
          issues.push(`Failed to analyze formula variables: ${err?.message || 'syntax error'}.`);
        }
      }

      const varEntries = Object.entries(spec.variables || {});
      if (varEntries.length === 0) {
        issues.push('Parametric question defines no variable ranges.');
      }
      for (const [varName, range] of varEntries) {
        if (range.min > range.max) {
          issues.push(`Variable "${varName}" min (${range.min}) is greater than max (${range.max}).`);
        }
      }
    }
  }

  // Tolerance check
  if (q.tolerance !== undefined && (q.tolerance <= 0 || q.tolerance > 1)) {
    issues.push(`Tolerance ${q.tolerance} is outside expected range [0.0001, 1.0].`);
  }

  const valid = issues.length === 0;
  // A question is "healthy" if it does not have fatal defects that break exam grading
  const fatalIssues = issues.filter(
    (i) =>
      i.includes('cannot be parsed') ||
      i.includes('invalid mathematical syntax') ||
      i.includes('missing parametricSpec') ||
      i.includes('Parametric formula is missing') ||
      i.includes('Question prompt is empty')
  );
  const healthy = fatalIssues.length === 0;

  return { valid, healthy, issues };
}

/**
 * Returns true if the question is healthy for exam generation (not reported and no fatal formula/grading issues).
 */
export function isQuestionHealthy(q: QuestionRecord): boolean {
  if (q.reported) return false;
  return validateQuestionRecord(q).healthy;
}
