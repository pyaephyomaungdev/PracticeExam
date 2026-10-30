import type {
  InstantiatedExamItem,
  QuestionRecord,
  QuestionType,
  RenderedTranslation,
  SelectionStrategy,
  SolutionStep
} from '../db/database';
import { sanitizeAcademicBurmeseTone } from '../tools/eli5Intuition';

/**
 * Safely evaluates a mathematical formula with variables (e.g. "0.5 * m * v * v", "(C - x^3)/(x^2)", or "cbrt(C)")
 */
export function evaluateFormula(formula: string, vars: Record<string, number>): number {
  if (!formula || typeof formula !== 'string') return 0;
  try {
    // 1. Sanitize standard exponent notation: '^' -> '**'
    // Also remove any LaTeX math delimiters if present ($...$)
    let sanitized = formula
      .replace(/^\$+|\$+$/g, '')
      .replace(/\^/g, '**')
      .replace(/\bcbrt\b/g, 'Math.cbrt')
      .replace(/\bsqrt\b/g, 'Math.sqrt')
      .replace(/\babs\b/g, 'Math.abs')
      .replace(/\bpow\b/g, 'Math.pow')
      .replace(/\bsin\b/g, 'Math.sin')
      .replace(/\bcos\b/g, 'Math.cos')
      .replace(/\btan\b/g, 'Math.tan')
      .replace(/\blog\b/g, 'Math.log')
      .replace(/\bexp\b/g, 'Math.exp')
      .replace(/\bmin\b/g, 'Math.min')
      .replace(/\bmax\b/g, 'Math.max')
      .replace(/\bround\b/g, 'Math.round')
      .replace(/\bfloor\b/g, 'Math.floor')
      .replace(/\bceil\b/g, 'Math.ceil')
      .replace(/\bPI\b/g, 'Math.PI')
      .replace(/Math\.Math\./g, 'Math.');

    const keys = Object.keys(vars);
    const values = keys.map((k) => vars[k]);
    // Expose standard Math functions inside formula scope
    const mathFn = new Function(
      ...keys,
      'const { sin, cos, tan, sqrt, cbrt, abs, pow, log, exp, round, floor, ceil, min, max, PI } = Math; return (' +
        sanitized +
        ');'
    );
    const res = Number(mathFn(...values));
    return Number.isFinite(res) ? res : 0;
  } catch {
    return 0;
  }
}

export function interpolateTemplate(
  template: string | undefined,
  vars: Record<string, number | string>
): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    return vars[key] !== undefined ? String(vars[key]) : `{{${key}}}`;
  });
}

export function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Normalizes raw solution steps from any format (strings, heterogeneous objects, missing keys)
 * into a valid SolutionStep array so UI boxes never render empty.
 */
export function normalizeSolutionSteps(
  rawSteps: any,
  fallbackExplanation = 'Step-by-step verification based on course principles.'
): SolutionStep[] {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    return [
      {
        title: 'Step 1 — Principle & Formulation',
        formula: '',
        explanation: fallbackExplanation
      }
    ];
  }

  return rawSteps.map((s, idx) => {
    if (typeof s === 'string') {
      const trimmed = s.trim();
      return {
        title: `Step ${idx + 1}`,
        formula: '',
        explanation: trimmed || fallbackExplanation
      };
    }
    if (s && typeof s === 'object') {
      const title =
        s.title ||
        s.stepTitle ||
        s.name ||
        s.header ||
        (s.step ? (typeof s.step === 'number' ? `Step ${s.step}` : String(s.step)) : `Step ${idx + 1}`);

      const explanation =
        s.explanation ||
        s.desc ||
        s.description ||
        s.text ||
        s.content ||
        s.calculation ||
        s.details ||
        s.body ||
        '';

      const formula =
        s.formula ||
        s.equation ||
        s.latex ||
        s.math ||
        '';

      if (!explanation && title && title.length > 25) {
        return {
          title: `Step ${idx + 1}`,
          formula,
          explanation: title
        };
      }

      return {
        title: title || `Step ${idx + 1}`,
        formula,
        explanation: explanation || (formula ? 'Evaluate the formula with given parameters.' : fallbackExplanation)
      };
    }

    return {
      title: `Step ${idx + 1}`,
      formula: '',
      explanation: String(s || fallbackExplanation)
    };
  });
}

/**
 * Builds display-ready translations for an instantiated item. Parametric items substitute the same
 * mutated variables into every language so numbers always stay consistent.
 */
function buildRenderedTranslations(
  q: QuestionRecord,
  englishSteps: SolutionStep[],
  interp?: Record<string, number | string>
): Record<string, RenderedTranslation> | undefined {
  if (!q.translations) return undefined;
  const fill = (t?: string) => (t === undefined ? undefined : interp ? interpolateTemplate(t, interp) : t);
  const out: Record<string, RenderedTranslation> = {};

  for (const [lang, tr] of Object.entries(q.translations)) {
    if (!tr || typeof tr !== 'object') continue;
    const steps: SolutionStep[] | undefined = Array.isArray(tr.steps)
      ? englishSteps.map((en, i) => ({
          title: fill(tr.steps?.[i]?.title) || en.title,
          formula: en.formula,
          explanation: fill(tr.steps?.[i]?.explanation) || en.explanation
        }))
      : undefined;

    let optionLabels: Record<string, string> | undefined;
    if (Array.isArray(tr.options) && q.options?.length) {
      optionLabels = {};
      q.options.forEach((opt, i) => {
        if (tr.options?.[i]) optionLabels![opt] = tr.options[i];
      });
    }

    const eli5 = tr.eli5Spec
      ? {
          analogyTitle: fill(tr.eli5Spec.analogyTitle),
          analogyBody: fill(tr.eli5Spec.analogyBody),
          mentalModel: fill(tr.eli5Spec.mentalModel),
          commonTrap: fill(tr.eli5Spec.commonTrap)
        }
      : undefined;

    out[lang] = {
      questionText: fill(tr.questionText),
      steps,
      answerRemark: fill(tr.answerRemark),
      eli5Spec: eli5,
      playground: tr.playground,
      optionLabels
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Instantiates a QuestionRecord into an active exam item, mutating any parametric variables,
 * recomputing the exact answer & step-by-step derivations, and shuffling MCQ options.
 */
export function instantiateQuestionItem(q: QuestionRecord): InstantiatedExamItem {
  if (q.type === 'parametric' && q.parametricSpec) {
    const spec = q.parametricSpec;
    const mutatedVars: Record<string, number> = {};

    for (const [varName, range] of Object.entries(spec.variables)) {
      const step = range.step > 0 ? range.step : 1;
      const totalSteps = Math.max(Math.round((range.max - range.min) / step), 1);
      const randomStep = Math.floor(Math.random() * (totalSteps + 1));
      const rawVal = range.min + randomStep * step;
      const decimals = step < 1 ? (String(step).split('.')[1]?.length || 2) : 0;
      mutatedVars[varName] = Number(rawVal.toFixed(decimals));
    }

    const rawAnswer = evaluateFormula(spec.answerFormula, mutatedVars);
    const dec = spec.decimals !== undefined ? spec.decimals : 2;
    const formattedAns = Number(rawAnswer.toFixed(dec));

    const interpolationMap: Record<string, number | string> = {
      ...mutatedVars,
      ans: formattedAns
    };

    let cleanPrompt = (q.questionText || '').replace(/Question prompt missing\s*/gi, '').trim();
    if (!cleanPrompt) {
      const varNames = Object.keys(spec.variables || {});
      const varPlaceholders = varNames.map((v) => `{{${v}}}`).join(', ');
      cleanPrompt = `In the quantitative model for ${q.topic || 'this system'}, compute the target value when given dynamic parameters (${varPlaceholders}) using formula $${spec.answerFormula || ''}$.`;
    }

    let renderedQuestionText = interpolateTemplate(cleanPrompt, interpolationMap);
    // Safeguard: if an AI model omitted {{varName}} from questionText for any variable, append it so the student never lacks a required value
    const missingVars = Object.entries(mutatedVars).filter(([varName]) => {
      const placeholderRegex = new RegExp(`\\{\\{\\s*${varName}\\s*\\}\\}`);
      return !placeholderRegex.test(cleanPrompt);
    });
    if (missingVars.length > 0) {
      const givenList = missingVars.map(([k, v]) => `$${k} = ${v}$`).join(', ');
      renderedQuestionText = `${renderedQuestionText}\n\nGiven: ${givenList}`;
    }
    const normalizedSteps = normalizeSolutionSteps(q.steps);
    const renderedSteps: SolutionStep[] = normalizedSteps.map((s) => ({
      title: interpolateTemplate(s.title, interpolationMap),
      formula: interpolateTemplate(s.formula, interpolationMap),
      explanation: interpolateTemplate(s.explanation, interpolationMap)
    }));

    const syncedPlayground = q.playgroundSpec
      ? {
          ...q.playgroundSpec,
          sliders: q.playgroundSpec.sliders.map((sl) => ({
            ...sl,
            defaultValue:
              mutatedVars[sl.key] !== undefined
                ? mutatedVars[sl.key]
                : sl.defaultValue
          }))
        }
      : undefined;

    const interpolatedEli5 = q.eli5Spec
      ? {
          analogyTitle: sanitizeAcademicBurmeseTone(interpolateTemplate(q.eli5Spec.analogyTitle, interpolationMap)),
          analogyBody: sanitizeAcademicBurmeseTone(interpolateTemplate(q.eli5Spec.analogyBody, interpolationMap)),
          mentalModel: sanitizeAcademicBurmeseTone(interpolateTemplate(q.eli5Spec.mentalModel || '', interpolationMap)),
          commonTrap: sanitizeAcademicBurmeseTone(interpolateTemplate(q.eli5Spec.commonTrap, interpolationMap))
        }
      : undefined;

    return {
      questionId: q.id,
      serialCode: q.serialCode,
      type: q.type,
      topic: q.topic,
      difficulty: q.difficulty,
      renderedQuestionText,
      shuffledOptions: [],
      resolvedCorrectAnswer: String(formattedAns),
      tolerance: q.tolerance ?? 0.05,
      unit: spec.unit ?? q.unit,
      decimals: spec.decimals ?? q.decimals ?? 2,
      answerRemark: q.answerRemark
        ? interpolateTemplate(q.answerRemark, interpolationMap)
        : undefined,
      mutatedVariables: mutatedVars,
      answerFormula: spec.answerFormula,
      renderedSteps,
      diagramSpec: q.diagramSpec,
      playgroundSpec: syncedPlayground,
      eli5Spec: interpolatedEli5,
      renderedTranslations: buildRenderedTranslations(q, renderedSteps, interpolationMap),
      sourceType: q.sourceType,
      sourceReference: q.sourceReference,
      flagged: Boolean(q.stats?.bookmarked)
    };
  }

  // Non-parametric question: shuffle MCQ options on every attempt (except True/False)
  const shuffledOptions =
    q.type === 'true_false'
      ? ['True', 'False']
      : q.options && q.options.length > 0
      ? shuffleArray(q.options)
      : [];

  const cleanPrompt =
    (q.questionText || '').replace(/Question prompt missing\s*/gi, '').trim() ||
    `Consider the core principles of ${q.topic || 'this subject'} and determine the correct response.`;

  return {
    questionId: q.id,
    serialCode: q.serialCode,
    type: q.type,
    topic: q.topic,
    difficulty: q.difficulty,
    renderedQuestionText: cleanPrompt,
    shuffledOptions,
    resolvedCorrectAnswer: q.correctAnswer,
    tolerance: q.tolerance ?? 0.05,
    unit: q.unit,
    decimals: q.decimals,
    answerRemark: q.answerRemark,
    renderedSteps: normalizeSolutionSteps(q.steps),
    diagramSpec: q.diagramSpec,
    playgroundSpec: q.playgroundSpec,
    eli5Spec: q.eli5Spec,
    renderedTranslations: buildRenderedTranslations(q, normalizeSolutionSteps(q.steps)),
    sourceType: q.sourceType,
    sourceReference: q.sourceReference,
    flagged: Boolean(q.stats?.bookmarked)
  };
}

/**
 * Selects and orders questions from a bank according to the student's chosen strategy and type filter.
 */
export function selectQuestionsForExam(
  allQuestions: QuestionRecord[],
  count: number,
  strategy: SelectionStrategy,
  allowedTypes?: QuestionType[]
): InstantiatedExamItem[] {
  let pool =
    allowedTypes && allowedTypes.length > 0
      ? allQuestions.filter((q) => allowedTypes.includes(q.type))
      : [...allQuestions];

  if (pool.length === 0) {
    pool = [...allQuestions];
  }

  if (strategy === 'bookmarked') {
    const bookmarkedPool = pool.filter((q) => q.stats?.bookmarked);
    if (bookmarkedPool.length > 0) {
      pool = bookmarkedPool;
    }
  } else if (strategy === 'unseen_wrong') {
    pool.sort((a, b) => {
      const aUnseen = (a.stats?.timesSeen || 0) === 0 ? 1 : 0;
      const bUnseen = (b.stats?.timesSeen || 0) === 0 ? 1 : 0;
      if (aUnseen !== bUnseen) return bUnseen - aUnseen;
      const aWrongRate =
        (a.stats?.timesWrong || 0) / Math.max(a.stats?.timesSeen || 1, 1);
      const bWrongRate =
        (b.stats?.timesWrong || 0) / Math.max(b.stats?.timesSeen || 1, 1);
      return bWrongRate - aWrongRate;
    });
  } else if (strategy === 'weak_topics') {
    // Calculate accuracy per topic
    const topicStats: Record<string, { seen: number; correct: number }> = {};
    for (const q of pool) {
      if (!topicStats[q.topic]) topicStats[q.topic] = { seen: 0, correct: 0 };
      topicStats[q.topic].seen += q.stats?.timesSeen || 0;
      topicStats[q.topic].correct += q.stats?.timesCorrect || 0;
    }
    pool.sort((a, b) => {
      const statA = topicStats[a.topic];
      const statB = topicStats[b.topic];
      const accA = statA.seen === 0 ? 0.4 : statA.correct / statA.seen;
      const accB = statB.seen === 0 ? 0.4 : statB.correct / statB.seen;
      return accA - accB;
    });
  } else {
    pool = shuffleArray(pool);
  }

  const chosen = pool.slice(0, Math.min(count, pool.length));
  return chosen.map((q) => instantiateQuestionItem(q));
}

/**
 * Grades an individual exam item against the student's response
 */
export function gradeExamItem(item: InstantiatedExamItem): boolean {
  const userAns = item.userAnswer;
  if (userAns === undefined || userAns === null || userAns === '') {
    return false;
  }

  if (item.type === 'numerical' || item.type === 'parametric') {
    const cleanStr = String(userAns).replace(/[^0-9.-]/g, '');
    const numericUser = Number(cleanStr);
    const numericTarget = Number(item.resolvedCorrectAnswer);
    if (!Number.isFinite(numericUser) || !Number.isFinite(numericTarget)) {
      return false;
    }
    const tol = item.tolerance ?? 0.05;
    const allowedDelta = Math.max(Math.abs(numericTarget) * tol, 0.05);
    return Math.abs(numericUser - numericTarget) <= allowedDelta;
  }

  if (item.type === 'mcq_multi') {
    if (!Array.isArray(userAns) || !Array.isArray(item.resolvedCorrectAnswer)) {
      return false;
    }
    if (userAns.length !== item.resolvedCorrectAnswer.length) return false;
    const sortedUser = [...userAns].sort();
    const sortedTarget = [...item.resolvedCorrectAnswer].sort();
    return sortedUser.every((val, idx) => val === sortedTarget[idx]);
  }

  return String(userAns).trim() === String(item.resolvedCorrectAnswer).trim();
}
