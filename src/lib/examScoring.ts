/**
 * Points-based exam grading.
 *
 * Legacy sittings (no blueprint) still score 1 mark per item, so `score / totalQuestions`
 * on an old record is identical to today's percentage. Negative totals are clamped at 0
 * for the paper as a whole; a section subtotal may go negative and subtract from others.
 */

import type {
  ExamBlueprint,
  ExamSessionRecord,
  InstantiatedExamItem,
  QuestionType
} from '../db/database';
import {
  countFillBlanks,
  gradeFillBlanksDetail,
  gradeMatchingPairs,
  gradeMcqAnswer,
  gradeMultiSelectAnswer,
  gradeNumericAnswer,
  gradeTrueFalseAnswer,
  multiSelectPartialRatio
} from './answerMatching';
import { scoreSemanticRubric } from './semanticRubric';

export interface GradeResult {
  earned: number;
  max: number;
  correct: boolean;
  partial?: boolean;
}

export interface ScoringContext {
  partialCredit?: boolean;
  negativeMarking?: boolean;
}

export interface SessionScoreParts {
  earned: number;
  max: number;
  /** 0..1 */
  pct: number;
}

export interface SectionScoreRow {
  id: string;
  label: string;
  title: string;
  earned: number;
  max: number;
}

const HANDLED_TYPES: ReadonlySet<QuestionType> = new Set([
  'mcq_single',
  'mcq_multi',
  'true_false',
  'numerical',
  'parametric',
  'fill_blank',
  'matching',
  'short_answer'
]);

export function itemMaxMarks(item: Pick<InstantiatedExamItem, 'marks'>): number {
  const marks = item.marks;
  return typeof marks === 'number' && Number.isFinite(marks) && marks > 0 ? marks : 1;
}

export function formatMarks(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n * 100) / 100;
  if (Number.isInteger(rounded)) return String(rounded);
  return rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function scoringContextFromBlueprint(blueprint?: ExamBlueprint | null): ScoringContext {
  return {
    partialCredit: blueprint?.partialCredit === true,
    negativeMarking: blueprint?.negativeMarking === true
  };
}

export function sessionScoreParts(
  session: Pick<
    ExamSessionRecord,
    'score' | 'totalQuestions' | 'earnedMarks' | 'totalMarks' | 'maxMarks'
  >
): SessionScoreParts {
  const earned = session.earnedMarks ?? session.score;
  const max = Math.max(1, session.totalMarks ?? session.maxMarks ?? session.totalQuestions);
  return { earned, max, pct: earned / max };
}

export function isExamItemAnswered(it: InstantiatedExamItem): boolean {
  const ans = it.userAnswer;
  if (ans === undefined || ans === null) return false;
  if (Array.isArray(ans)) {
    if (it.type === 'matching' && it.pairs && it.pairs.length > 0) {
      return ans.length >= it.pairs.length && ans.every((a) => String(a ?? '').trim() !== '');
    }
    if (it.type === 'fill_blank') {
      const blanks = Math.max(1, countFillBlanks(it.renderedQuestionText));
      if (blanks > 1) {
        return ans.length >= blanks && ans.every((a) => String(a ?? '').trim() !== '');
      }
    }
    return ans.some((a) => String(a ?? '').trim() !== '');
  }
  return String(ans).trim() !== '';
}

function isAttempted(item: InstantiatedExamItem): boolean {
  const ans = item.userAnswer;
  if (ans === undefined || ans === null) return false;
  if (Array.isArray(ans)) return ans.some((a) => String(a ?? '').trim() !== '');
  return String(ans).trim() !== '';
}

function penalty(item: InstantiatedExamItem, ctx?: ScoringContext): number {
  if (ctx?.negativeMarking === false) return 0;
  const n = item.negativeMarks;
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return 0;
  return n;
}

function applyWrong(item: InstantiatedExamItem, ctx?: ScoringContext): GradeResult {
  const max = itemMaxMarks(item);
  const deduct = penalty(item, ctx);
  return { earned: deduct > 0 ? -deduct : 0, max, correct: false };
}

function fullMarks(item: InstantiatedExamItem): GradeResult {
  const max = itemMaxMarks(item);
  return { earned: max, max, correct: true };
}

/**
 * Grade one item for marks. Unanswered is 0 (never negative). Wrong attempted answers
 * may go negative when the item/section carries `negativeMarks`.
 */
export function gradeItemWithMarks(item: InstantiatedExamItem, ctx?: ScoringContext): GradeResult {
  const max = itemMaxMarks(item);

  if (!HANDLED_TYPES.has(item.type)) {
    console.warn(`[gradeExamItem] unhandled question type "${item.type}" — marked wrong`);
    return { earned: 0, max, correct: false };
  }

  if (!isAttempted(item)) {
    return { earned: 0, max, correct: false };
  }

  if (item.type === 'numerical' || item.type === 'parametric') {
    const ok = gradeNumericAnswer(
      item.userAnswer,
      item.resolvedCorrectAnswer,
      item.tolerance,
      item.decimals
    );
    return ok ? fullMarks(item) : applyWrong(item, ctx);
  }

  if (item.type === 'true_false') {
    const ok = gradeTrueFalseAnswer(item.userAnswer, item.resolvedCorrectAnswer);
    return ok ? fullMarks(item) : applyWrong(item, ctx);
  }

  if (item.type === 'mcq_single') {
    const ok = gradeMcqAnswer(item.userAnswer, item.resolvedCorrectAnswer, item.shuffledOptions);
    return ok ? fullMarks(item) : applyWrong(item, ctx);
  }

  if (item.type === 'mcq_multi') {
    const exact = gradeMultiSelectAnswer(
      item.userAnswer,
      item.resolvedCorrectAnswer,
      item.shuffledOptions
    );
    if (exact) return fullMarks(item);
    if (ctx?.partialCredit) {
      const ratio = multiSelectPartialRatio(
        item.userAnswer,
        item.resolvedCorrectAnswer,
        item.shuffledOptions
      );
      if (ratio > 0) {
        return { earned: ratio * max, max, correct: false, partial: true };
      }
    }
    return applyWrong(item, ctx);
  }

  if (item.type === 'fill_blank') {
    const blanks = Math.max(1, countFillBlanks(item.renderedQuestionText));
    const detail = gradeFillBlanksDetail(
      item.userAnswer,
      item.resolvedCorrectAnswer,
      blanks,
      item.tolerance
    );
    if (detail.correctCount === detail.total) return fullMarks(item);
    if (detail.correctCount > 0 && detail.total > 1) {
      return {
        earned: (detail.correctCount / detail.total) * max,
        max,
        correct: false,
        partial: true
      };
    }
    return applyWrong(item, ctx);
  }

  if (item.type === 'matching') {
    const { correct, total } = gradeMatchingPairs(item.userAnswer, item.pairs);
    if (total === 0) return { earned: 0, max, correct: false };
    if (correct === total) return fullMarks(item);
    if (correct > 0) {
      return { earned: (correct / total) * max, max, correct: false, partial: true };
    }
    return applyWrong(item, ctx);
  }

  if (item.type === 'short_answer') {
    const scored = scoreSemanticRubric(item.userAnswer, item.rubric, item.minKeywords);
    if (scored.ratio >= 1) return fullMarks(item);
    if (scored.ratio > 0) {
      return { earned: scored.ratio * max, max, correct: false, partial: true };
    }
    return applyWrong(item, ctx);
  }

  console.warn(`[gradeExamItem] unhandled question type "${item.type}" — marked wrong`);
  return { earned: 0, max, correct: false };
}

/** Prefer stored `earnedMarks`; fall back to binary 0/max so callers that only set `isCorrect` still total. */
export function itemEarnedMarks(
  item: Pick<InstantiatedExamItem, 'earnedMarks' | 'isCorrect' | 'marks'>
): number {
  if (typeof item.earnedMarks === 'number' && Number.isFinite(item.earnedMarks)) {
    return item.earnedMarks;
  }
  return item.isCorrect ? itemMaxMarks(item) : 0;
}

/** Sum item earnings and clamp the paper total at 0. */
export function sumEarnedMarks(
  items: Array<Pick<InstantiatedExamItem, 'earnedMarks' | 'isCorrect' | 'marks'>>
): number {
  const raw = items.reduce((sum, it) => sum + itemEarnedMarks(it), 0);
  return Math.max(0, Math.round(raw * 100) / 100);
}

export function sumMaxMarks(items: Array<Pick<InstantiatedExamItem, 'marks'>>): number {
  return items.reduce((sum, it) => sum + itemMaxMarks(it), 0);
}

export function sectionBreakdown(
  session: Pick<ExamSessionRecord, 'items' | 'blueprint'>
): SectionScoreRow[] {
  const blueprint = session.blueprint;
  if (!blueprint || blueprint.sections.length === 0) return [];
  return blueprint.sections.map((section) => {
    const items = session.items.filter((it) => it.sectionId === section.id);
    const max =
      items.length > 0 ? sumMaxMarks(items) : section.questionCount * section.marksPerQuestion;
    const earned = items.reduce((sum, it) => sum + itemEarnedMarks(it), 0);
    return {
      id: section.id,
      label: section.label,
      title: section.title,
      earned: Math.round(earned * 100) / 100,
      max
    };
  });
}

export function negativeContribution(items: InstantiatedExamItem[]): number {
  return items.reduce((sum, it) => {
    const earned = it.earnedMarks;
    return earned !== undefined && earned < 0 ? sum + earned : sum;
  }, 0);
}
