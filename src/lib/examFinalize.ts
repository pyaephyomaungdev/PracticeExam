import type { ExamSessionRecord, InstantiatedExamItem, QuestionRecord } from '../db/database';
import { sumEarnedMarks, sumMaxMarks } from './examScoring';

/**
 * Pure helpers for the exam finalize transaction. The component owns the Dexie
 * transaction; these pieces own the decisions and the record math so they can be
 * unit-tested without IndexedDB (see examFinalize.test.ts).
 */

/** A graded item is an instantiated item carrying its grading verdict. */
export type GradedExamItem = InstantiatedExamItem & { isCorrect: boolean };

/**
 * Finalize gate: a session may be finalized exactly once. Completed papers must
 * never re-grade (a revisit via browser Back or a stale tab would otherwise
 * double-count stats and reset the SM-2 queue); an in-flight submission is
 * already locked by the component's submitting ref.
 */
export function canFinalize(
  session: Pick<ExamSessionRecord, 'status'>,
  isSubmitting: boolean
): boolean {
  return !isSubmitting && session.status !== 'completed';
}

/**
 * Map graded items onto their question records' attempt statistics. Reads the
 * CURRENT persisted stats (fetched inside the transaction) and increments each
 * exactly once — callers must never re-run this for an already-finalized paper
 * (enforced by canFinalize upstream).
 */
export function applyGradesToQuestions(
  questions: (QuestionRecord | null | undefined)[],
  gradedItems: GradedExamItem[]
): QuestionRecord[] {
  const updated: QuestionRecord[] = [];
  questions.forEach((q, i) => {
    if (!q) return;
    const item = gradedItems[i];
    updated.push({
      ...q,
      stats: {
        timesSeen: (q.stats?.timesSeen || 0) + 1,
        timesCorrect: (q.stats?.timesCorrect || 0) + (item.isCorrect ? 1 : 0),
        timesWrong: (q.stats?.timesWrong || 0) + (item.isCorrect ? 0 : 1),
        lastAttemptedAt: Date.now(),
        bookmarked: item.flagged
      }
    });
  });
  return updated;
}

/** Build the completed session record for the finalize transaction's put. */
export function buildCompletedRecord(
  session: ExamSessionRecord,
  gradedItems: GradedExamItem[],
  opts: {
    autoTriggered: boolean;
    elapsedSec: number;
    itemDwellSec?: Record<string, number>;
    now?: number;
  }
): ExamSessionRecord {
  const earnedMarks = sumEarnedMarks(gradedItems);
  const totalMarks = session.totalMarks ?? session.maxMarks ?? sumMaxMarks(gradedItems);
  return {
    ...session,
    elapsedSec: opts.autoTriggered ? session.timeLimitSec : opts.elapsedSec,
    completedAt: opts.now ?? Date.now(),
    status: 'completed',
    autoSubmitted: opts.autoTriggered,
    score: earnedMarks,
    totalQuestions: gradedItems.length,
    earnedMarks,
    totalMarks,
    maxMarks: totalMarks,
    // Time analytics (review "TIME SPENT" panel): only present when the component
    // captured dwell; legacy/manual paths omit the field entirely.
    ...(opts.itemDwellSec && Object.keys(opts.itemDwellSec).length > 0
      ? { itemDwellSec: opts.itemDwellSec }
      : {}),
    items: gradedItems
  };
}
