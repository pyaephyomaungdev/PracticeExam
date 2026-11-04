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
  MatchingPair,
  QuestionRecord,
  QuestionType,
  ParametricSpec,
  RubricKeyword,
  SolutionStep,
  DifficultyLevel
} from '../db/database';
import {
  clampTolerance,
  normalizeOptionText,
  parseNumericAnswer,
  resolveCorrectAnswerToOption
} from './answerMatching';
import { expressionVariables, isValidExpressionSyntax, tryEvaluateExpression } from './safeMath';

export interface QuestionValidationResult {
  valid: boolean;
  healthy: boolean;
  issues: string[];
  repaired?: boolean;
}

export const VALID_TYPES: QuestionType[] = [
  'mcq_single',
  'mcq_multi',
  'true_false',
  'numerical',
  'parametric',
  'fill_blank',
  'matching',
  'short_answer'
];

const TYPE_ALIASES: Record<string, QuestionType> = {
  fill_in_the_blank: 'fill_blank',
  fill_in_blank: 'fill_blank',
  'fill-in-the-blank': 'fill_blank',
  matching_pairs: 'matching',
  shortanswer: 'short_answer',
  'short-answer': 'short_answer'
};

export class UnknownQuestionTypeError extends Error {
  readonly declaredType: string;
  constructor(declaredType: string) {
    super(`Unknown question type "${declaredType}"`);
    this.name = 'UnknownQuestionTypeError';
    this.declaredType = declaredType;
  }
}

/**
 * Resolves a raw `type` field. A present but unrecognised name is rejected — never rewritten
 * to `mcq_single`. Missing type still uses shape heuristics.
 */
export function resolveQuestionType(raw: any): QuestionType {
  const declared = typeof raw?.type === 'string' ? raw.type.trim() : '';
  if (declared) {
    const aliased = TYPE_ALIASES[declared] ?? declared;
    if (VALID_TYPES.includes(aliased as QuestionType)) return aliased as QuestionType;
    throw new UnknownQuestionTypeError(declared);
  }
  if (raw?.parametricSpec && raw.parametricSpec.answerFormula) return 'parametric';
  if (Array.isArray(raw?.pairs) && raw.pairs.length >= 2) return 'matching';
  if (Array.isArray(raw?.rubric) && raw.rubric.length > 0) return 'short_answer';
  if (typeof raw?.questionText === 'string' && /\[\[blank\]\]/i.test(raw.questionText)) {
    return 'fill_blank';
  }
  if (raw?.options && Array.isArray(raw.options) && raw.options.length === 2) {
    const optsLower = raw.options.map((o: unknown) => extractCleanText(o).toLowerCase());
    if (optsLower.includes('true') && optsLower.includes('false')) return 'true_false';
  }
  return 'mcq_single';
}

const VALID_DIFFICULTIES: DifficultyLevel[] = ['foundation', 'exam_level', 'challenging'];

/**
 * Safely extracts text from a raw string, number, boolean, or nested LLM option/answer object.
 * Never returns "[object Object]".
 */
export function extractCleanText(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '[object Object]' || trimmed.toLowerCase() === 'alternative option') {
      return '';
    }
    return trimmed;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return String(val);
  }
  if (typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    const priorityKeys = [
      'text',
      'value',
      'option',
      'choice',
      'statement',
      'content',
      'answer',
      'latex',
      'math',
      'expression',
      'description',
      'title',
      'label',
      'id'
    ];
    for (const k of priorityKeys) {
      const candidate = obj[k];
      if (
        typeof candidate === 'string' &&
        candidate.trim() &&
        candidate.trim() !== '[object Object]'
      ) {
        // Avoid returning single-letter option IDs ("A", "B") if a longer text field exists
        if ((k === 'id' || k === 'label') && /^[A-Ha-h]$/.test(candidate.trim())) {
          continue;
        }
        return candidate.trim();
      }
      if (typeof candidate === 'number' || typeof candidate === 'boolean') {
        return String(candidate);
      }
    }
    // Fallback: look for the longest non-empty string property in the object
    let best = '';
    for (const v of Object.values(obj)) {
      if (typeof v === 'string') {
        const t = v.trim();
        if (t && t !== '[object Object]' && t.length > best.length) {
          best = t;
        }
      }
    }
    return best;
  }
  return '';
}

function extractRawOptionsList(rawOptionsSource: unknown): string[] {
  if (!rawOptionsSource) return [];
  if (Array.isArray(rawOptionsSource)) {
    return rawOptionsSource.map((o) => extractCleanText(o)).filter(Boolean);
  }
  if (typeof rawOptionsSource === 'object') {
    return Object.entries(rawOptionsSource as Record<string, unknown>)
      .map(([k, v]) => {
        const text = extractCleanText(v);
        if (text) return text;
        return extractCleanText(k);
      })
      .filter(Boolean);
  }
  return [];
}

function normalizeTranslationsMap(rawTranslations: any): QuestionRecord['translations'] {
  if (!rawTranslations || typeof rawTranslations !== 'object') return undefined;
  const langAliasMap: Record<string, string> = {
    my: 'my',
    'my-mm': 'my',
    mm: 'my',
    burmese: 'my',
    myanmar: 'my'
  };
  const out: NonNullable<QuestionRecord['translations']> = {};
  for (const [rawCode, rawTr] of Object.entries(rawTranslations)) {
    if (!rawTr || typeof rawTr !== 'object') continue;
    const tr = rawTr as Record<string, any>;
    const normCode = langAliasMap[rawCode.trim().toLowerCase()] || rawCode.trim().toLowerCase();
    const qText = extractCleanText(tr.questionText ?? tr.question ?? tr.prompt ?? tr.stem);
    const opts = extractRawOptionsList(tr.options ?? tr.choices);
    const steps = Array.isArray(tr.steps)
      ? tr.steps.map((s: any, idx: number) => ({
          title: extractCleanText(s?.title ?? s?.stepTitle) || `Step ${idx + 1}`,
          explanation: extractCleanText(s?.explanation ?? s?.desc ?? s?.text ?? s)
        }))
      : undefined;
    out[normCode] = {
      questionText: qText || undefined,
      options: opts.length > 0 ? opts : undefined,
      steps,
      answerRemark: extractCleanText(tr.answerRemark) || undefined,
      eli5Spec: tr.eli5Spec,
      playground: tr.playground
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Repairs questions that were previously corrupted with "[object Object]" or "Alternative Option"
 * (such as domain of sqrt(x - a) or rational functions) so existing banks become 100% playable.
 */
function repairCorruptedMcqIfApplicable(
  questionText: string,
  _options: string[],
  _correctAnswer: unknown,
  _steps: SolutionStep[]
): {
  options: string[];
  correctAnswer: string;
  steps: SolutionStep[];
  translations?: QuestionRecord['translations'];
} | null {
  // Check for "domain of ... sqrt(x - a)" or "sqrt(x + a)" pattern
  const sqrtDomainMatch =
    /domain[\s\S]*?(?:sqrt|\\sqrt)\s*[({]\s*x\s*([+-])\s*(\d+(?:\.\d+)?)\s*[)}]/i.exec(
      questionText
    );
  if (sqrtDomainMatch) {
    const op = sqrtDomainMatch[1];
    const num = Number(sqrtDomainMatch[2]);
    const c = op === '-' ? num : -num;
    const cStr = String(c);
    const repairedOptions = [
      `$[${cStr}, \\infty)$`,
      `$(${cStr}, \\infty)$`,
      `$(-\\infty, ${cStr}]$`,
      `$(-\\infty, \\infty)$`
    ];
    const repairedAnswer = `$[${cStr}, \\infty)$`;
    const ineqSign = op === '-' ? `x - ${num} \\ge 0` : `x + ${num} \\ge 0`;
    const repairedSteps: SolutionStep[] = [
      {
        title: 'Step 1 — Radicand Non-Negativity Constraint',
        formula: ineqSign,
        explanation: `For a real-valued square root function $f(x) = \\sqrt{x ${op} ${num}}$, the expression inside the radical (the radicand) must be greater than or equal to zero.`
      },
      {
        title: 'Step 2 — Solve the Inequality for x',
        formula: `x \\ge ${cStr}`,
        explanation: `Isolate $x$ in the inequality $${ineqSign}$ to obtain the valid domain boundary $x \\ge ${cStr}$.`
      },
      {
        title: 'Step 3 — Express in Interval Notation',
        formula: `\\text{Domain} = [${cStr}, \\infty)`,
        explanation: `Because $x = ${cStr}$ is included in the domain, we use a square bracket at $${cStr}$ and an open parenthesis at $\\infty$, yielding $[${cStr}, \\infty)$.`
      }
    ];
    return {
      options: repairedOptions,
      correctAnswer: repairedAnswer,
      steps: repairedSteps,
      translations: {
        my: {
          questionText: `$f(x) = \\sqrt{x ${op} ${num}}$ ဖန်ရှင်၏ ဒိုမိန်း (Domain) ကို ရှာပါ။`,
          options: repairedOptions,
          steps: [
            {
              title: 'အဆင့် ၁ — ကိန်းရင်းအောက်ရှိ ကိန်းတန်းသတ်မှတ်ချက်',
              explanation: `ကိန်းစစ်တန်ဖိုးရရှိရန် နှစ်ထပ်ကိန်းရင်း (Square root) အောက်ရှိ ကိန်းတန်း $x ${op} ${num}$ သည် သုညနှင့်ညီသို့မဟုတ် သုညထက်ကြီးရမည် ($${ineqSign}$)။`
            },
            {
              title: 'အဆင့် ၂ — မညီမျှချက်ကို $x$ အတွက် ဖြေရှင်းခြင်း',
              explanation: `$${ineqSign}$ မညီမျှချက်မှ $x$ ကို သီးသန့်ထား၍ ဖြေရှင်းသောအခါ $x \\ge ${cStr}$ ရရှိပါသည်။`
            },
            {
              title: 'အဆင့် ၃ — Interval Notation ဖြင့် ဖော်ပြခြင်း',
              explanation: `$x = ${cStr}$ အပါအဝင်ဖြစ်သောကြောင့် ထောင့်ကွင်း $[${cStr}, \\infty)$ အဖြစ် ဒိုမိန်းကို ဖော်ပြနိုင်ပါသည်။`
            }
          ]
        }
      }
    };
  }

  return null;
}

/**
 * Normalizes any raw question object into a guaranteed valid QuestionRecord shape.
 * Repairs minor formatting issues, clamps tolerances, aligns MCQ answers with options, etc.
 */
export function normalizeQuestionRecord(
  raw: any,
  fallbackBankId = 'imported-bank'
): QuestionRecord {
  const id = String(raw?.id || `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const bankId = String(raw?.bankId || fallbackBankId);
  const serialCode = String(raw?.serialCode || `Q-${Math.floor(Math.random() * 9000 + 1000)}`);

  // 1. Question Type — unknown names are rejected, never silently rewritten to mcq_single.
  let type: QuestionType = resolveQuestionType(raw);

  // 2. Topic & Difficulty
  const topic = extractCleanText(raw?.topic) || 'General Principles';
  const difficulty: DifficultyLevel = VALID_DIFFICULTIES.includes(raw?.difficulty)
    ? raw.difficulty
    : 'exam_level';

  // 3. Question Text
  let questionText = extractCleanText(
    raw?.questionText ??
      raw?.question ??
      raw?.prompt ??
      raw?.problem ??
      raw?.stem ??
      raw?.text ??
      ''
  )
    .replace(/^Question prompt missing\s*/gi, '')
    .trim();
  if (!questionText) {
    questionText = 'Review the problem details and determine the correct answer.';
  }

  // 4. Options (handles string arrays, object arrays, and {A: ..., B: ...} maps, filtering out [object Object])
  const rawOptions = extractRawOptionsList(raw?.options ?? raw?.choices ?? raw?.alternatives);

  // Clean duplicate options (case-insensitive deduplication while preserving order)
  const seenOptNorms = new Set<string>();
  let options: string[] = [];
  for (const opt of rawOptions) {
    const norm = normalizeOptionText(opt);
    if (norm && !seenOptNorms.has(norm)) {
      seenOptNorms.add(norm);
      options.push(opt);
    }
  }

  // 5. Correct Answer & Type-Specific Alignment
  const rawAnswerSource =
    raw?.correctAnswer ?? raw?.answer ?? raw?.correct ?? raw?.correct_option ?? '';
  let correctAnswer: string | string[] = Array.isArray(rawAnswerSource)
    ? rawAnswerSource.map((a: unknown) => extractCleanText(a)).filter(Boolean)
    : extractCleanText(rawAnswerSource);

  let normalizedSteps = normalizeSteps(
    raw?.steps ??
      raw?.solutionSteps ??
      raw?.derivation ??
      raw?.solution ??
      raw?.explanation ??
      raw?.rationale
  );
  let normalizedTranslations = normalizeTranslationsMap(raw?.translations);

  // Check if a previously saved question was corrupted with "[object Object]" / "Alternative Option"
  if (type === 'mcq_single' && options.length < 2) {
    const repaired = repairCorruptedMcqIfApplicable(
      questionText,
      options,
      correctAnswer,
      normalizedSteps
    );
    if (repaired) {
      options = repaired.options;
      correctAnswer = repaired.correctAnswer;
      normalizedSteps = repaired.steps;
      if (!normalizedTranslations && repaired.translations) {
        normalizedTranslations = repaired.translations;
      }
    }
  }

  const pairs = normalizeMatchingPairs(raw?.pairs);
  const rubric = normalizeRubric(raw?.rubric);
  const minKeywords =
    typeof raw?.minKeywords === 'number' && raw.minKeywords > 0
      ? Math.floor(raw.minKeywords)
      : undefined;
  const wordLimit =
    typeof raw?.wordLimit === 'number' && raw.wordLimit > 0 ? Math.floor(raw.wordLimit) : undefined;
  const marks =
    typeof raw?.marks === 'number' && Number.isFinite(raw.marks) && raw.marks > 0
      ? raw.marks
      : undefined;
  const negativeMarks =
    typeof raw?.negativeMarks === 'number' && raw.negativeMarks > 0 ? raw.negativeMarks : undefined;

  if (
    type === 'matching' &&
    pairs &&
    (!correctAnswer || (Array.isArray(correctAnswer) && correctAnswer.length === 0))
  ) {
    correctAnswer = pairs.map((p) => p.right);
  }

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
      steps: normalizedSteps,
      sourceType: raw?.sourceType,
      sourceReference: raw?.sourceReference,
      diagramSpec: raw?.diagramSpec,
      playgroundSpec: raw?.playgroundSpec,
      eli5Spec: raw?.eli5Spec,
      socraticHints: raw?.socraticHints,
      distractorAnalysis: Array.isArray(raw?.distractorAnalysis)
        ? raw.distractorAnalysis
        : undefined,
      codeRunnerSpec: raw?.codeRunnerSpec,
      unitAnalysis: raw?.unitAnalysis,
      memoryAid: raw?.memoryAid,
      examStrategy: raw?.examStrategy,
      translations: normalizedTranslations,
      reported: Boolean(raw?.reported),
      marks,
      negativeMarks,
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
      ansList = correctAnswer.map((x) => extractCleanText(x)).filter(Boolean);
    } else if (typeof correctAnswer === 'string' && correctAnswer.trim()) {
      ansList = correctAnswer
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
    // Resolve each answer element
    correctAnswer = ansList.map((a) => resolveCorrectAnswerToOption(a, options));
    if (correctAnswer.length === 0 && options.length > 0) {
      correctAnswer = [options[0]];
    }
  } else if (type === 'numerical') {
    const parsedNum = parseNumericAnswer(correctAnswer);
    if (parsedNum !== null) {
      correctAnswer = String(parsedNum);
    } else if (options.length >= 2) {
      // AI labeled an MCQ question as "numerical" (e.g. interval/domain answer with options)
      type = 'mcq_single';
      correctAnswer = resolveCorrectAnswerToOption(correctAnswer, options);
    } else {
      correctAnswer = String(correctAnswer || '0');
    }
  }

  // 6. Parametric Spec Normalization
  let parametricSpec: ParametricSpec | undefined = undefined;
  if (type === 'parametric') {
    const rawSpec = raw?.parametricSpec || raw?.parametric || {};
    let rawFormula = String(
      rawSpec.answerFormula ||
        rawSpec.formula ||
        rawSpec.expression ||
        rawSpec.equation ||
        raw?.answerFormula ||
        raw?.formula ||
        ''
    ).trim();

    if (
      !rawFormula &&
      typeof raw?.correctAnswer === 'string' &&
      raw.correctAnswer.trim() &&
      isValidExpressionSyntax(raw.correctAnswer)
    ) {
      rawFormula = raw.correctAnswer.trim();
    }

    // Clean $ delimiters, Mustache {{var}} wrappers, or LHS "y =" prefix from formula
    const cleanFormula = rawFormula
      .replace(/^\$+|\$+$/g, '')
      .replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, '$1')
      .replace(/^\s*[A-Za-z_][A-Za-z0-9_]*(?:\s*\([^=()]*\))?\s*=\s*(?!=)/, '')
      .trim();

    const rawVarsSource = rawSpec.variables ?? raw?.variables;
    const variables: Record<string, { min: number; max: number; step: number; unit?: string }> = {};

    const addNormalizedVar = (rawName: string, vObj: any) => {
      const varName = rawName.replace(/^\{\{\s*|\s*\}\}$/g, '').trim();
      if (!varName) return;
      const minNum = Number(vObj?.min);
      const maxNum = Number(vObj?.max);
      const stepNum = Number(vObj?.step);
      let min = Number.isFinite(minNum) ? minNum : 1;
      let max = Number.isFinite(maxNum) ? maxNum : 10;
      const step = Number.isFinite(stepNum) && stepNum > 0 ? stepNum : 1;
      if (min > max) [min, max] = [max, min];
      if (min === max) max = min + step * 5;
      variables[varName] = {
        min,
        max,
        step,
        unit: vObj?.unit ? String(vObj.unit).trim() : undefined
      };
    };

    if (Array.isArray(rawVarsSource)) {
      for (const item of rawVarsSource) {
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name || item.key || item.variable || item.symbol || '');
        addNormalizedVar(name, item);
      }
    } else if (rawVarsSource && typeof rawVarsSource === 'object') {
      for (const [k, v] of Object.entries(rawVarsSource)) {
        addNormalizedVar(k, v && typeof v === 'object' ? v : {});
      }
    }

    // Also extract any {{varName}} placeholders referenced in questionText
    const promptVarMatches = questionText.matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g);
    for (const match of promptVarMatches) {
      const pVar = match[1];
      if (pVar && pVar !== 'ans' && !variables[pVar]) {
        variables[pVar] = { min: 2, max: 20, step: 1 };
      }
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

    // If cleanFormula is invalid syntax, check if this question can be salvaged as MCQ or numerical
    if (cleanFormula && !isValidExpressionSyntax(cleanFormula)) {
      if (options.length >= 2) {
        type = 'mcq_single';
        correctAnswer = resolveCorrectAnswerToOption(correctAnswer, options);
      } else {
        const fallbackNum = parseNumericAnswer(correctAnswer);
        if (fallbackNum !== null) {
          type = 'numerical';
          correctAnswer = String(fallbackNum);
        }
      }
    }

    if (type === 'parametric') {
      if (Object.keys(variables).length === 0) {
        variables.x = { min: 2, max: 20, step: 1 };
      }

      parametricSpec = {
        variables,
        answerFormula: cleanFormula || '10',
        unit: rawSpec.unit
          ? String(rawSpec.unit).trim()
          : raw?.unit
            ? String(raw.unit).trim()
            : undefined,
        decimals: typeof rawSpec.decimals === 'number' ? rawSpec.decimals : 2
      };

      if (!correctAnswer) {
        correctAnswer = 'Formula calculated';
      }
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
    answerRemark: raw?.answerRemark ? extractCleanText(raw.answerRemark) : undefined,
    parametricSpec,
    steps: normalizedSteps,
    sourceType: raw?.sourceType,
    sourceReference: raw?.sourceReference,
    diagramSpec: raw?.diagramSpec,
    playgroundSpec: raw?.playgroundSpec,
    eli5Spec: raw?.eli5Spec,
    socraticHints: raw?.socraticHints,
    distractorAnalysis: Array.isArray(raw?.distractorAnalysis) ? raw.distractorAnalysis : undefined,
    codeRunnerSpec: raw?.codeRunnerSpec,
    unitAnalysis: raw?.unitAnalysis,
    memoryAid: raw?.memoryAid,
    examStrategy: raw?.examStrategy,
    translations: normalizedTranslations,
    reported: Boolean(raw?.reported),
    marks,
    negativeMarks,
    pairs,
    rubric,
    minKeywords,
    wordLimit,
    stats: normalizeStats(raw?.stats),
    createdAt: typeof raw?.createdAt === 'number' ? raw.createdAt : Date.now()
  };
}

function normalizeSteps(rawSteps: any): SolutionStep[] {
  if (typeof rawSteps === 'string' && rawSteps.trim()) {
    return [
      {
        title: 'Step 1 — Principle & Derivation',
        formula: '',
        explanation: rawSteps.trim()
      }
    ];
  }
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
    const title = extractCleanText(s?.title ?? s?.stepTitle ?? s?.name) || `Step ${idx + 1}`;
    const formula = extractCleanText(s?.formula ?? s?.equation ?? s?.latex ?? s?.math);
    const explanation = extractCleanText(
      s?.explanation ?? s?.desc ?? s?.description ?? s?.text ?? s?.content
    );
    return { title, formula, explanation };
  });
}

function normalizeMatchingPairs(raw: unknown): MatchingPair[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const pairs = raw
    .map((p: any) => ({
      left: extractCleanText(p?.left ?? p?.prompt ?? p?.term),
      right: extractCleanText(p?.right ?? p?.match ?? p?.definition)
    }))
    .filter((p) => p.left && p.right);
  return pairs.length > 0 ? pairs : undefined;
}

function normalizeRubric(raw: unknown): RubricKeyword[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const rows = raw
    .map((r: any) => {
      const keyword = extractCleanText(
        typeof r === 'string' ? r : (r?.keyword ?? r?.term ?? r?.text)
      );
      const synonyms = Array.isArray(r?.synonyms)
        ? r.synonyms.map((s: unknown) => extractCleanText(s)).filter(Boolean)
        : undefined;
      const weight =
        typeof r?.weight === 'number' && Number.isFinite(r.weight) && r.weight > 0 ? r.weight : 1;
      return { keyword, synonyms, weight };
    })
    .filter((r) => r.keyword);
  return rows.length > 0 ? rows : undefined;
}

function normalizeStats(rawStats: any) {
  return {
    timesSeen: typeof rawStats?.timesSeen === 'number' ? Math.max(0, rawStats.timesSeen) : 0,
    timesCorrect:
      typeof rawStats?.timesCorrect === 'number' ? Math.max(0, rawStats.timesCorrect) : 0,
    timesWrong: typeof rawStats?.timesWrong === 'number' ? Math.max(0, rawStats.timesWrong) : 0,
    lastAttemptedAt:
      typeof rawStats?.lastAttemptedAt === 'number' ? rawStats.lastAttemptedAt : undefined,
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
  } else if (q.questionText.includes('[object Object]')) {
    issues.push('Question prompt contains corrupted [object Object].');
  }

  const ansStr = Array.isArray(q.correctAnswer)
    ? q.correctAnswer.join(' ')
    : String(q.correctAnswer ?? '');
  if (ansStr.includes('[object Object]') || ansStr.trim().toLowerCase() === 'alternative option') {
    issues.push('Correct answer contains corrupted [object Object] or placeholder text.');
  }

  // Type-specific checks
  if (q.type === 'mcq_single') {
    if (!Array.isArray(q.options) || q.options.length < 2) {
      issues.push(
        `MCQ single-select must have at least 2 options (found ${q.options?.length || 0}).`
      );
    } else {
      if (
        q.options.some(
          (o) => o.includes('[object Object]') || o.trim().toLowerCase() === 'alternative option'
        )
      ) {
        issues.push('MCQ options contain corrupted [object Object] or placeholder text.');
      }
      const targetNorm = normalizeOptionText(q.correctAnswer);
      const hasMatch = q.options.some((opt) => normalizeOptionText(opt) === targetNorm);
      if (!hasMatch) {
        issues.push(
          `Correct answer "${q.correctAnswer}" does not match any of the provided options.`
        );
      }
    }
  } else if (q.type === 'mcq_multi') {
    if (!Array.isArray(q.options) || q.options.length < 2) {
      issues.push(
        `Multi-select item must have at least 2 options (found ${q.options?.length || 0}).`
      );
    } else if (
      q.options.some(
        (o) => o.includes('[object Object]') || o.trim().toLowerCase() === 'alternative option'
      )
    ) {
      issues.push('Multi-select options contain corrupted [object Object] or placeholder text.');
    }
    if (!Array.isArray(q.correctAnswer) || q.correctAnswer.length === 0) {
      issues.push('Multi-select item must have at least one correct answer selected.');
    } else {
      // Same contract as mcq_single: every correct-answer token must resolve to a
      // provided option, or exact-set grading can never mark anything correct.
      const unmatched = (q.correctAnswer as string[]).filter(
        (ans) =>
          !q.options.some(
            (opt) => normalizeOptionText(String(opt)) === normalizeOptionText(String(ans))
          )
      );
      if (unmatched.length > 0) {
        issues.push(
          `Multi-select correct answer "${unmatched.join('", "')}" does not match any of the provided options.`
        );
      }
    }
  } else if (q.type === 'true_false') {
    if (!['True', 'False'].includes(String(q.correctAnswer))) {
      issues.push(
        `True/False item correct answer must be 'True' or 'False' (got "${q.correctAnswer}").`
      );
    }
  } else if (q.type === 'numerical') {
    const num = parseNumericAnswer(q.correctAnswer);
    if (num === null) {
      issues.push(
        `Numerical correct answer "${q.correctAnswer}" cannot be parsed as a valid finite number.`
      );
    }
  } else if (q.type === 'parametric') {
    const varEntries = Object.entries(q.parametricSpec?.variables || {});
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

        // A formula can be syntactically valid, use only declared variables, and
        // still produce NaN at legal variable values (domain error, e.g. sqrt of
        // a negative). evaluateFormula silently maps failure to 0, which would
        // become the graded correct answer — catch it at validation time.
        try {
          const sampleVars: Record<string, number> = {};
          for (const [varName, range] of varEntries) {
            const step = range.step > 0 ? range.step : 1;
            const midStep = Math.floor((range.max - range.min) / (2 * step)) * step;
            sampleVars[varName] = Math.min(range.min + midStep, range.max);
          }
          const sampled = tryEvaluateExpression(spec.answerFormula, sampleVars);
          if (sampled === null || !Number.isFinite(sampled)) {
            issues.push('Parametric formula evaluates to NaN at sample variable values.');
          }
        } catch (err: any) {
          issues.push(`Failed to evaluate formula at sample values: ${err?.message || 'error'}.`);
        }
      }

      if (varEntries.length === 0) {
        issues.push('Parametric question defines no variable ranges.');
      }
      for (const [varName, range] of varEntries) {
        if (range.min > range.max) {
          issues.push(
            `Variable "${varName}" min (${range.min}) is greater than max (${range.max}).`
          );
        }
      }
    }
  } else if (q.type === 'fill_blank') {
    const ans = Array.isArray(q.correctAnswer)
      ? q.correctAnswer.join(' ')
      : String(q.correctAnswer ?? '');
    if (!ans.trim()) {
      issues.push('Fill-in-the-blank item needs at least one accepted answer.');
    }
  } else if (q.type === 'matching') {
    if (!Array.isArray(q.pairs) || q.pairs.length < 2) {
      issues.push('Matching item must have at least two pairs.');
    } else if (q.pairs.some((p) => !p.left?.trim() || !p.right?.trim())) {
      issues.push('Matching pairs must each have a left and a right value.');
    }
  } else if (q.type === 'short_answer') {
    if (!Array.isArray(q.rubric) || q.rubric.length === 0) {
      issues.push('Short-answer item needs a keyword rubric.');
    } else if (q.rubric.every((row) => !row.keyword?.trim())) {
      issues.push('Short-answer rubric has no usable keywords.');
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
      i.includes('evaluates to NaN at sample variable values') ||
      i.includes('Failed to evaluate formula at sample values') ||
      i.includes('Question prompt is empty') ||
      i.includes('corrupted [object Object]') ||
      i.includes('must have at least 2 options') ||
      i.includes('does not match any of the provided options') ||
      i.includes('needs at least one accepted answer') ||
      i.includes('must have at least two pairs') ||
      i.includes('needs a keyword rubric') ||
      i.includes('Unknown question type')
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
