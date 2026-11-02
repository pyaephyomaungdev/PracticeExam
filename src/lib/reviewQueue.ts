/**
 * Spaced-repetition review queue.
 *
 * Questions the student answers wrongly enter a Leitner-style queue and resurface in a
 * practice drill after 1, then 3, then 7 days; passing the last box graduates the question.
 * The scheduling math is pure so the rules can be replayed over exam history (the Dexie
 * v3 upgrade seeds the queue that way) and tested without a browser.
 *
 * The scheduler is deliberately question-shaped but not question-exclusive: flashcards
 * (localStorage decks) can adopt the same boxes later by carrying their own ids.
 */

import type {
  InstantiatedExamItem,
  QuestionRecord,
  ReviewItemRecord
} from '../db/database';
import { db } from '../db/database';
import { instantiateQuestionItem } from './parametricEngine';
import { isQuestionHealthy } from './questionQuality';

// Note: src/db/database.ts imports seedReviewItemsFromSessions from this module, and this
// module imports the db singleton back — a module cycle. It is safe because the only
// cycle-crossing use is deferred: the seed runs inside Dexie's upgrade callback on db.open(),
// and `db` is only touched inside updateReviewQueueAfterExam at call time, never at
// module-evaluation time.

export const DAY_MS = 86_400_000;

/** Leitner intervals in days: box N is retried after REVIEW_INTERVAL_DAYS[N - 1] days. */
export const REVIEW_INTERVAL_DAYS = [1, 3, 7] as const;

/** Upper bound on questions served in a single review drill. */
export const REVIEW_DRILL_DEFAULT_COUNT = 10;

export function reviewItemId(bankId: string, questionId: string): string {
  return `${bankId}:${questionId}`;
}

/**
 * What one graded attempt does to a queue entry.
 * - Wrong (re)enters at box 1, due tomorrow.
 * - Correct advances one box — but only if the question is already queued; correct answers
 *   never *create* entries, mistakes are what earn a retry.
 * - Correct from the last box graduates: returns null (remove from the queue).
 */
export function applyReviewResult(
  existing: ReviewItemRecord | undefined,
  correct: boolean,
  now: number,
  ref: { bankId: string; questionId: string }
): ReviewItemRecord | null {
  if (correct) {
    if (!existing) return null;
    const nextBox = existing.box + 1;
    if (nextBox > REVIEW_INTERVAL_DAYS.length) return null;
    return {
      ...existing,
      box: nextBox,
      dueAt: now + REVIEW_INTERVAL_DAYS[nextBox - 1] * DAY_MS,
      lastResult: 'correct',
      lastAttemptedAt: now
    };
  }
  const box = 1;
  return {
    id: reviewItemId(ref.bankId, ref.questionId),
    bankId: ref.bankId,
    questionId: ref.questionId,
    box,
    dueAt: now + REVIEW_INTERVAL_DAYS[box - 1] * DAY_MS,
    lastResult: 'wrong',
    lastAttemptedAt: now,
    createdAt: existing?.createdAt ?? now
  };
}

/** The only fields of a graded exam item the queue needs — keeps seeding and tests minimal. */
export interface ReviewAttemptLike {
  questionId: string;
  isCorrect?: boolean;
}

/**
 * Replays a bank's completed exam history through {@link applyReviewResult} to produce the
 * queue entries that history implies. Sessions are applied oldest-first so a question that
 * was missed and later mastered stays graduated.
 */
export function seedReviewItemsFromSessions(
  sessions: ReadonlyArray<{
    bankId: string;
    status: string;
    completedAt?: number;
    items: ReadonlyArray<ReviewAttemptLike>;
  }>,
  now: number
): ReviewItemRecord[] {
  const completed = sessions
    .filter((s) => s.status === 'completed' && Array.isArray(s.items))
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0));

  const queue = new Map<string, ReviewItemRecord>();
  for (const session of completed) {
    const attemptedAt = session.completedAt ?? now;
    for (const item of session.items) {
      if (typeof item.isCorrect !== 'boolean') continue;
      const id = reviewItemId(session.bankId, item.questionId);
      const next = applyReviewResult(queue.get(id), item.isCorrect, attemptedAt, {
        bankId: session.bankId,
        questionId: item.questionId
      });
      if (next) queue.set(id, next);
      else queue.delete(id);
    }
  }
  return Array.from(queue.values());
}

/**
 * Persists the queue changes one graded exam implies. Only mistakes create entries; correct
 * answers advance entries that already exist, and graduation deletes them.
 */
export async function updateReviewQueueAfterExam(
  bankId: string,
  gradedItems: Array<Pick<InstantiatedExamItem, 'questionId' | 'isCorrect'>>,
  now = Date.now()
): Promise<void> {
  const seen = new Set<string>();
  for (const item of gradedItems) {
    if (typeof item.isCorrect !== 'boolean') continue;
    seen.add(item.questionId);
  }
  if (seen.size === 0) return;

  const ids = Array.from(seen).map((questionId) => reviewItemId(bankId, questionId));
  const existing = await db.reviewItems.bulkGet(ids);
  const byId = new Map<string, ReviewItemRecord>();
  existing.forEach((record, i) => {
    if (record) byId.set(ids[i], record);
  });

  const puts: ReviewItemRecord[] = [];
  const deletes: string[] = [];
  for (const questionId of seen) {
    const key = reviewItemId(bankId, questionId);
    const correct =
      gradedItems.find((it) => it.questionId === questionId)?.isCorrect === true;
    const next = applyReviewResult(byId.get(key), correct, now, { bankId, questionId });
    if (next) puts.push(next);
    else if (byId.has(key)) deletes.push(key);
  }

  if (puts.length > 0) await db.reviewItems.bulkPut(puts);
  if (deletes.length > 0) await db.reviewItems.bulkDelete(deletes);
}

/** Queue entries whose due date has arrived, for a bank (or every bank when bankId is omitted). */
export function dueReviewItems(
  reviewItems: ReviewItemRecord[],
  now: number,
  bankId?: string
): ReviewItemRecord[] {
  return reviewItems
    .filter((r) => r.dueAt <= now && (bankId === undefined || r.bankId === bankId))
    .sort((a, b) => a.dueAt - b.dueAt);
}

/** Due counts grouped by the question's topic, most overdue first — the drill launcher's summary. */
export function groupDueByTopic(
  reviewItems: ReviewItemRecord[],
  questions: QuestionRecord[],
  now: number
): Array<{ topic: string; count: number }> {
  const topicById = new Map(questions.map((q) => [q.id, (q.topic || 'General').trim() || 'General']));
  const counts = new Map<string, number>();
  for (const entry of dueReviewItems(reviewItems, now)) {
    const topic = topicById.get(entry.questionId) ?? 'General';
    counts.set(topic, (counts.get(topic) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Turns due queue entries into exam items for a drill: most-overdue first, skipping deleted,
 * reported and unhealthy questions so a broken question never traps a drill.
 */
export function buildDrillItems(
  questions: QuestionRecord[],
  reviewItems: ReviewItemRecord[],
  now: number,
  max = REVIEW_DRILL_DEFAULT_COUNT
): InstantiatedExamItem[] {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const due = dueReviewItems(reviewItems, now)
    .map((r) => byId.get(r.questionId))
    .filter((q): q is QuestionRecord => {
      if (!q) return false;
      return !q.reported && isQuestionHealthy(q);
    });
  return due.slice(0, max).map((q) => instantiateQuestionItem(q));
}
