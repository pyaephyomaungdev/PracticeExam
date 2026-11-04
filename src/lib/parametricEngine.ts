import type {
  ExamBlueprint,
  InstantiatedExamItem,
  QuestionRecord,
  QuestionType,
  RenderedTranslation,
  SelectionStrategy,
  SolutionStep
} from '../db/database';
import { sanitizeAcademicBurmeseTone } from '../tools/eli5Intuition';
import { tryEvaluateExpression } from './safeMath';
import { clampTolerance, resolveCorrectAnswerToOption } from './answerMatching';
import { isQuestionHealthy, normalizeQuestionRecord } from './questionQuality';
import { gradeItemWithMarks } from './examScoring';

/**
 * Safely evaluates a mathematical formula using the sandboxed expression evaluator.
 * Returns null if the formula has syntax errors or produces non-finite output.
 */
export function tryEvaluateFormula(
  formula: string,
  vars: Record<string, number> = {}
): number | null {
  if (!formula || typeof formula !== 'string') return null;
  return tryEvaluateExpression(formula, vars);
}

/**
 * Safely evaluates a mathematical formula, falling back to 0 on error
 * so diagram rendering or preview charts never crash.
 */
export function evaluateFormula(formula: string, vars: Record<string, number> = {}): number {
  return tryEvaluateFormula(formula, vars) ?? 0;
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
        (s.step
          ? typeof s.step === 'number'
            ? `Step ${s.step}`
            : String(s.step)
          : `Step ${idx + 1}`);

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

      const formula = s.formula || s.equation || s.latex || s.math || '';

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
        explanation:
          explanation ||
          (formula ? 'Evaluate the formula with given parameters.' : fallbackExplanation)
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
 * Detects persisted translations whose options array is misaligned with the question's original
 * options. The persisted contract (QuestionTranslation.options) is "same length/order as
 * QuestionRecord.options"; a legacy bug once persisted the per-attempt SHUFFLED order wholesale,
 * so a positional read would attach translated labels to the wrong options. An equal-length
 * translation array that shares no option text at all with the original list is the signature of
 * that corruption, so we treat it as unsafe to map.
 */
export function translationOptionsLookMisaligned(
  questionOptions: string[] | undefined,
  translationOptions: string[] | undefined
): boolean {
  if (!questionOptions || !translationOptions) return false;
  if (questionOptions.length <= 1 || questionOptions.length !== translationOptions.length)
    return false;
  return !translationOptions.some((translated) => questionOptions.includes(translated));
}

/**
 * Builds display-ready translations for an instantiated item. Parametric items substitute the same
 * mutated variables into every language so numbers always stay consistent.
 */
export function buildRenderedTranslations(
  q: QuestionRecord,
  englishSteps: SolutionStep[],
  interp?: Record<string, number | string>
): Record<string, RenderedTranslation> | undefined {
  if (!q.translations) return undefined;
  const fill = (t?: string) =>
    t === undefined ? undefined : interp ? interpolateTemplate(t, interp) : t;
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
    if (
      Array.isArray(tr.options) &&
      q.options?.length &&
      !translationOptionsLookMisaligned(q.options, tr.options)
    ) {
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
export function instantiateQuestionItem(rawQ: QuestionRecord): InstantiatedExamItem {
  const q = normalizeQuestionRecord(rawQ, rawQ.bankId);
  if (q.type === 'parametric' && q.parametricSpec) {
    const spec = q.parametricSpec;
    const mutatedVars: Record<string, number> = {};

    for (const [varName, range] of Object.entries(spec.variables)) {
      const step = range.step > 0 ? range.step : 1;
      // Floor (not round) so a non-integral step count can never sample past
      // the declared max; the 1e-9 guards float error on exact multiples.
      const totalSteps = Math.max(Math.floor((range.max - range.min) / step + 1e-9), 1);
      const randomStep = Math.floor(Math.random() * (totalSteps + 1));
      const rawVal = Math.min(range.min + randomStep * step, range.max);
      const decimals = step < 1 ? String(step).split('.')[1]?.length || 2 : 0;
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
            defaultValue: mutatedVars[sl.key] !== undefined ? mutatedVars[sl.key] : sl.defaultValue
          }))
        }
      : undefined;

    const interpolatedEli5 = q.eli5Spec
      ? {
          analogyTitle: sanitizeAcademicBurmeseTone(
            interpolateTemplate(q.eli5Spec.analogyTitle, interpolationMap)
          ),
          analogyBody: sanitizeAcademicBurmeseTone(
            interpolateTemplate(q.eli5Spec.analogyBody, interpolationMap)
          ),
          mentalModel: sanitizeAcademicBurmeseTone(
            interpolateTemplate(q.eli5Spec.mentalModel || '', interpolationMap)
          ),
          commonTrap: sanitizeAcademicBurmeseTone(
            interpolateTemplate(q.eli5Spec.commonTrap, interpolationMap)
          )
        }
      : undefined;

    // Hints and distractor notes are written against the template, so they carry the same
    // {{varName}} placeholders as the stem. Without interpolation students would see the raw
    // "{{m}}" braces on every retry.
    const interpolatedHints = q.socraticHints
      ? {
          nudge: interpolateTemplate(q.socraticHints.nudge, interpolationMap),
          conceptClue: interpolateTemplate(q.socraticHints.conceptClue, interpolationMap),
          derivationBlueprint: interpolateTemplate(
            q.socraticHints.derivationBlueprint,
            interpolationMap
          )
        }
      : undefined;

    const interpolatedDistractors = q.distractorAnalysis
      ? q.distractorAnalysis.map((d) => ({
          ...d,
          option: interpolateTemplate(d.option, interpolationMap),
          explanation: interpolateTemplate(d.explanation, interpolationMap),
          misconception: d.misconception
            ? interpolateTemplate(d.misconception, interpolationMap)
            : undefined
        }))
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
      socraticHints: interpolatedHints,
      distractorAnalysis: interpolatedDistractors,
      codeRunnerSpec: q.codeRunnerSpec,
      unitAnalysis: q.unitAnalysis,
      memoryAid: q.memoryAid,
      examStrategy: q.examStrategy,
      renderedTranslations: buildRenderedTranslations(q, renderedSteps, interpolationMap),
      sourceType: q.sourceType,
      sourceReference: q.sourceReference,
      flagged: Boolean(q.stats?.bookmarked),
      marks: q.marks,
      negativeMarks: q.negativeMarks,
      pairs: q.pairs,
      rubric: q.rubric,
      minKeywords: q.minKeywords,
      wordLimit: q.wordLimit
    };
  }

  // Non-parametric question: shuffle MCQ options on every attempt (except True/False)
  const matchingPairs = q.type === 'matching' && Array.isArray(q.pairs) ? q.pairs : undefined;
  const shuffledOptions =
    q.type === 'true_false'
      ? ['True', 'False']
      : matchingPairs && matchingPairs.length > 0
        ? shuffleArray(matchingPairs.map((p) => p.right))
        : q.options && q.options.length > 0
          ? shuffleArray(q.options)
          : [];

  const cleanPrompt =
    (q.questionText || '').replace(/Question prompt missing\s*/gi, '').trim() ||
    `Consider the core principles of ${q.topic || 'this subject'} and determine the correct response.`;

  const resolvedCorrectAnswer =
    q.type === 'mcq_single'
      ? resolveCorrectAnswerToOption(q.correctAnswer, shuffledOptions)
      : q.type === 'mcq_multi'
        ? Array.isArray(q.correctAnswer)
          ? q.correctAnswer.map((a) => resolveCorrectAnswerToOption(a, shuffledOptions))
          : [resolveCorrectAnswerToOption(q.correctAnswer, shuffledOptions)]
        : q.type === 'true_false'
          ? ['True', 'true', 'T', 'yes', '1'].includes(String(q.correctAnswer).trim())
            ? 'True'
            : 'False'
          : q.type === 'matching' && matchingPairs
            ? matchingPairs.map((p) => p.right)
            : q.correctAnswer;

  return {
    questionId: q.id,
    serialCode: q.serialCode,
    type: q.type,
    topic: q.topic,
    difficulty: q.difficulty,
    renderedQuestionText: cleanPrompt,
    shuffledOptions,
    resolvedCorrectAnswer,
    tolerance: clampTolerance(q.tolerance, 0.05),
    unit: q.unit,
    decimals: q.decimals,
    answerRemark: q.answerRemark,
    renderedSteps: normalizeSolutionSteps(q.steps),
    diagramSpec: q.diagramSpec,
    playgroundSpec: q.playgroundSpec,
    eli5Spec: q.eli5Spec,
    socraticHints: q.socraticHints,
    distractorAnalysis: q.distractorAnalysis,
    codeRunnerSpec: q.codeRunnerSpec,
    unitAnalysis: q.unitAnalysis,
    memoryAid: q.memoryAid,
    examStrategy: q.examStrategy,
    renderedTranslations: buildRenderedTranslations(q, normalizeSolutionSteps(q.steps)),
    sourceType: q.sourceType,
    sourceReference: q.sourceReference,
    flagged: Boolean(q.stats?.bookmarked),
    marks: q.marks,
    negativeMarks: q.negativeMarks,
    pairs: matchingPairs ?? q.pairs,
    rubric: q.rubric,
    minKeywords: q.minKeywords,
    wordLimit: q.wordLimit
  };
}

function scopedQuestionPool(
  allQuestions: QuestionRecord[],
  allowedTypes?: QuestionType[],
  topics?: string[]
): QuestionRecord[] {
  const nonReported = allQuestions.filter((q) => !q.reported);
  const basePool = nonReported.length > 0 ? nonReported : allQuestions;

  const topicFilter = (topics ?? []).map((t) => t.trim()).filter(Boolean);
  const topicPool =
    topicFilter.length > 0 ? basePool.filter((q) => topicFilter.includes(q.topic)) : basePool;
  const scopedPool = topicPool.length > 0 ? topicPool : basePool;

  let pool =
    allowedTypes && allowedTypes.length > 0
      ? scopedPool.filter((q) => allowedTypes.includes(q.type))
      : [...scopedPool];

  if (pool.length === 0) {
    pool = [...scopedPool];
  }

  const healthyPool = pool.filter((q) => isQuestionHealthy(q));
  if (healthyPool.length > 0) {
    pool = healthyPool;
  }
  return pool;
}

function orderPoolByStrategy(
  pool: QuestionRecord[],
  strategy: SelectionStrategy
): QuestionRecord[] {
  let next = [...pool];
  if (strategy === 'bookmarked') {
    const bookmarkedPool = next.filter((q) => q.stats?.bookmarked);
    if (bookmarkedPool.length > 0) next = bookmarkedPool;
  } else if (strategy === 'unseen_wrong') {
    next.sort((a, b) => {
      const aUnseen = (a.stats?.timesSeen || 0) === 0 ? 1 : 0;
      const bUnseen = (b.stats?.timesSeen || 0) === 0 ? 1 : 0;
      if (aUnseen !== bUnseen) return bUnseen - aUnseen;
      const aWrongRate = (a.stats?.timesWrong || 0) / Math.max(a.stats?.timesSeen || 1, 1);
      const bWrongRate = (b.stats?.timesWrong || 0) / Math.max(b.stats?.timesSeen || 1, 1);
      return bWrongRate - aWrongRate;
    });
  } else if (strategy === 'weak_topics') {
    const topicStats: Record<string, { seen: number; correct: number }> = {};
    for (const q of next) {
      if (!topicStats[q.topic]) topicStats[q.topic] = { seen: 0, correct: 0 };
      topicStats[q.topic].seen += q.stats?.timesSeen || 0;
      topicStats[q.topic].correct += q.stats?.timesCorrect || 0;
    }
    next.sort((a, b) => {
      const statA = topicStats[a.topic];
      const statB = topicStats[b.topic];
      const accA = statA.seen === 0 ? 0.4 : statA.correct / statA.seen;
      const accB = statB.seen === 0 ? 0.4 : statB.correct / statB.seen;
      return accA - accB;
    });
  } else {
    next = shuffleArray(next);
  }
  return next;
}

function stampSection(
  item: InstantiatedExamItem,
  section: ExamBlueprint['sections'][number]
): InstantiatedExamItem {
  return {
    ...item,
    marks: section.marksPerQuestion,
    negativeMarks: section.negativeMarks,
    sectionId: section.id,
    sectionLabel: section.label,
    sectionTitle: section.title
  };
}

/**
 * Selects and orders questions from a bank according to the student's chosen strategy and type filter.
 * Filters out reported and unhealthy/ungradeable questions unless that would empty the pool entirely.
 *
 * `options.topics` narrows the pool to specific topics — used when the student jumps from a tutor
 * conversation ("practise this now") into an exam on exactly what they were just discussing.
 * `options.blueprint` draws each section from its own type pool, then concatenates in section order.
 */
export function selectQuestionsForExam(
  allQuestions: QuestionRecord[],
  count: number,
  strategy: SelectionStrategy,
  allowedTypes?: QuestionType[],
  options?: { topics?: string[]; blueprint?: ExamBlueprint }
): InstantiatedExamItem[] {
  const scoped = scopedQuestionPool(allQuestions, allowedTypes, options?.topics);
  const blueprint = options?.blueprint;

  if (blueprint && blueprint.sections.length > 0) {
    const used = new Set<string>();
    const items: InstantiatedExamItem[] = [];
    for (const section of blueprint.sections) {
      const typeSet = new Set(section.questionTypes);
      const pool = orderPoolByStrategy(
        scoped.filter((q) => !used.has(q.id) && typeSet.has(q.type)),
        strategy
      );
      const chosen = pool.slice(0, Math.max(0, section.questionCount));
      for (const q of chosen) {
        used.add(q.id);
        items.push(stampSection(instantiateQuestionItem(q), section));
      }
    }
    return items;
  }

  const pool = orderPoolByStrategy(scoped, strategy);
  const chosen = pool.slice(0, Math.min(count, pool.length));
  return chosen.map((q) => instantiateQuestionItem(q));
}

/**
 * Grades an individual exam item against the student's response using robust matching.
 * Thin boolean wrapper over `gradeItemWithMarks` so existing call sites keep compiling.
 * An unhandled type is marked wrong — never silently graded as MCQ.
 */
export function gradeExamItem(item: InstantiatedExamItem): boolean {
  return gradeItemWithMarks(item).correct;
}
