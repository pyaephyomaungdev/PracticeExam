/**
 * Spaced-repetition review queue (SM-2).
 *
 * Questions the student answers wrongly enter the queue and resurface at expanding
 * SuperMemo-2 intervals: one day after the miss, then six days, then each interval
 * multiplied by the question's personal ease factor. A miss drops the ease and resets the
 * interval to one day; a pass raises it. Once the next interval would exceed
 * REVIEW_GRADUATION_INTERVAL_DAYS the question has clearly stuck and graduates — it leaves
 * the queue for good.
 *
 * The scheduling math is pure so the rules can be replayed over exam history (the Dexie
 * v3 upgrade seeds the queue that way) and tested without a browser.
 *
 * The scheduler is deliberately question-shaped but not question-exclusive: flashcards
 * (localStorage decks) can adopt the same schedule later by carrying their own ids.
 */

import type { InstantiatedExamItem, QuestionRecord, ReviewItemRecord } from '../db/database';
import { db } from '../db/database';
import { instantiateQuestionItem } from './parametricEngine';
import { isQuestionHealthy } from './questionQuality';

// Note: src/db/database.ts imports seedReviewItemsFromSessions from this module, and this
// module imports the db singleton back — a module cycle. It is safe because the only
// cycle-crossing use is deferred: the seed runs inside Dexie's upgrade callback on db.open(),
// and `db` is only touched inside updateReviewQueueAfterExam at call time, never at
// module-evaluation time.

export const DAY_MS = 86_400_000;

/** Initial SM-2 ease factor; each miss subtracts SM2_EASE_PENALTY, each pass adds SM2_EASE_BONUS. */
export const SM2_INITIAL_EASE = 2.5;
export const SM2_MIN_EASE = 1.3;
export const SM2_MAX_EASE = 3.0;
export const SM2_EASE_BONUS = 0.1;
export const SM2_EASE_PENALTY = 0.2;

/** Fixed early intervals (days) before multiplication by ease kicks in (repetitions 1 and 2). */
export const SM2_SHORT_TERM_INTERVAL_DAYS = [1, 6] as const;

/** A next interval beyond this many days means the question has stuck — it graduates. */
export const REVIEW_GRADUATION_INTERVAL_DAYS = 90;

/** Intervals of the retired Leitner boxes (v3 schema), kept for the v4 record migration. */
export const LEGACY_LEITNER_INTERVAL_DAYS = [1, 3, 7] as const;

/** Upper bound on questions served in a single review drill. */
export const REVIEW_DRILL_DEFAULT_COUNT = 10;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function reviewItemId(bankId: string, questionId: string): string {
  return `${bankId}:${questionId}`;
}

/**
 * What one graded attempt does to a queue entry.
 * - Wrong (re)enters at a one-day interval, resets repetitions, and drops the ease factor.
 * - Correct advances the SM-2 schedule (1 day → 6 days → interval × ease) — but only if the
 *   question is already queued; correct answers never *create* entries, mistakes are what
 *   earn a retry.
 * - A next interval beyond REVIEW_GRADUATION_INTERVAL_DAYS graduates: returns null (remove
 *   from the queue — the student has demonstrably mastered the question).
 */
export function applyReviewResult(
  existing: ReviewItemRecord | undefined,
  correct: boolean,
  now: number,
  ref: {
    bankId: string;
    questionId: string;
    /** Overrides the `${bankId}:${questionId}` id (flashcards carry their own). */ id?: string;
  }
): ReviewItemRecord | null {
  // Tolerate legacy/foreign records missing SM-2 fields (e.g. written by a stale tab).
  const prevEase =
    typeof existing?.ease === 'number' && existing.ease > 0 ? existing.ease : SM2_INITIAL_EASE;
  const prevInterval =
    typeof existing?.intervalDays === 'number' && existing.intervalDays > 0
      ? existing.intervalDays
      : 1;
  const prevRepetitions =
    typeof existing?.repetitions === 'number' && existing.repetitions >= 0
      ? existing.repetitions
      : 0;

  if (correct) {
    if (!existing) return null;
    const ease = Math.min(SM2_MAX_EASE, Math.max(SM2_MIN_EASE, round2(prevEase + SM2_EASE_BONUS)));
    const repetitions = prevRepetitions + 1;
    const intervalDays =
      repetitions <= SM2_SHORT_TERM_INTERVAL_DAYS.length
        ? SM2_SHORT_TERM_INTERVAL_DAYS[repetitions - 1]
        : Math.round(prevInterval * ease);
    if (intervalDays > REVIEW_GRADUATION_INTERVAL_DAYS) return null;
    return {
      ...existing,
      ease,
      intervalDays,
      repetitions,
      dueAt: now + intervalDays * DAY_MS,
      lastResult: 'correct',
      lastAttemptedAt: now
    };
  }
  const ease = Math.max(SM2_MIN_EASE, round2(prevEase - SM2_EASE_PENALTY));
  return {
    id: ref.id ?? reviewItemId(ref.bankId, ref.questionId),
    bankId: ref.bankId,
    questionId: ref.questionId,
    ease,
    intervalDays: 1,
    repetitions: 0,
    dueAt: now + DAY_MS,
    lastResult: 'wrong',
    lastAttemptedAt: now,
    createdAt: existing?.createdAt ?? now
  };
}

/** A v3 Leitner record: box 1–3 retried after the fixed 1/3/7-day intervals. */
export interface LegacyLeitnerReviewItem extends Omit<
  ReviewItemRecord,
  'ease' | 'intervalDays' | 'repetitions'
> {
  box: number;
}

/**
 * Converts a v3 Leitner record (box 1–3 at fixed 1/3/7-day intervals) to the SM-2 shape,
 * preserving the due date: the Leitner position reads naturally as repetitions = box − 1.
 * Records already carrying SM-2 fields pass through untouched.
 */
export function migrateLeitnerReviewItem(
  raw: ReviewItemRecord | LegacyLeitnerReviewItem
): ReviewItemRecord {
  const box =
    'box' in raw && typeof raw.box === 'number' && raw.box >= 1
      ? Math.min(3, Math.floor(raw.box))
      : 0;
  if (box === 0) return raw as ReviewItemRecord;
  return {
    id: raw.id,
    bankId: raw.bankId,
    questionId: raw.questionId,
    ease: SM2_INITIAL_EASE,
    intervalDays: LEGACY_LEITNER_INTERVAL_DAYS[box - 1],
    repetitions: box - 1,
    dueAt: raw.dueAt,
    lastResult: raw.lastResult,
    lastAttemptedAt: raw.lastAttemptedAt,
    createdAt: raw.createdAt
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

  // Transactional so concurrent callers (exam finalize, chat checkpoints, lesson
  // progress) can never interleave the get/compute/put phases and lose an ease or
  // interval update. Joins the caller's transaction when one is already open.
  await db.transaction('rw', db.reviewItems, async () => {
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
      const correct = gradedItems.find((it) => it.questionId === questionId)?.isCorrect === true;
      const next = applyReviewResult(byId.get(key), correct, now, { bankId, questionId });
      if (next) puts.push(next);
      else if (byId.has(key)) deletes.push(key);
    }

    if (puts.length > 0) await db.reviewItems.bulkPut(puts);
    if (deletes.length > 0) await db.reviewItems.bulkDelete(deletes);
  });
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
  const topicById = new Map(
    questions.map((q) => [q.id, (q.topic || 'General').trim() || 'General'])
  );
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
export function playableDrillQuestions(
  questions: QuestionRecord[],
  reviewItems: ReviewItemRecord[],
  now: number
): QuestionRecord[] {
  const byId = new Map(questions.map((q) => [q.id, q]));
  return dueReviewItems(reviewItems, now)
    .map((r) => byId.get(r.questionId))
    .filter((q): q is QuestionRecord => Boolean(q) && !q!.reported && isQuestionHealthy(q!));
}

export function buildDrillItems(
  questions: QuestionRecord[],
  reviewItems: ReviewItemRecord[],
  now: number,
  max = REVIEW_DRILL_DEFAULT_COUNT
): InstantiatedExamItem[] {
  return playableDrillQuestions(questions, reviewItems, now)
    .slice(0, max)
    .map((q) => instantiateQuestionItem(q));
}
