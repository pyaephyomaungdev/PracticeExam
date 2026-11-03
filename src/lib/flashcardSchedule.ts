/**
 * SM-2 scheduling for flashcards.
 *
 * The flashcards a student saves from chat (and the bank-derived cards they opt into) join the
 * same expanding-interval schedule as exam mistakes, so "review my cards" shows what is actually
 * due today instead of an unscheduled pile. The math is deliberately shared with the question
 * review queue via `applyReviewResult` — one scheduler, two kinds of content.
 *
 * Difference from questions: a graduated card is NEVER deleted (the student saved it on
 * purpose); its interval just caps at the graduation horizon, so mastered cards drift to
 * roughly once every three months instead of leaving the deck.
 */

import type { FlashcardRecord, ReviewItemRecord } from '../db/database';
import { db } from '../db/database';
import {
  DAY_MS,
  REVIEW_GRADUATION_INTERVAL_DAYS,
  SM2_INITIAL_EASE,
  applyReviewResult
} from './reviewQueue';

/** Stable id from the card's content: re-deriving or re-saving never duplicates a card. */
export function flashcardId(bankId: string, front: string, back: string): string {
  const text = `${bankId}::${front.trim().toLowerCase()}::${back.trim().toLowerCase()}`;
  // djb2 — short, stable, and collision-safe at flashcard-deck scale.
  let hash = 5381;
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  }
  return `fc-${(hash >>> 0).toString(36)}`;
}

export function makeFlashcardRecord(params: {
  bankId: string;
  front: string;
  back: string;
  topic?: string;
  source: FlashcardRecord['source'];
  questionId?: string;
  now?: number;
}): FlashcardRecord {
  const now = params.now ?? Date.now();
  return {
    id: flashcardId(params.bankId, params.front, params.back),
    bankId: params.bankId,
    front: params.front.trim(),
    back: params.back.trim(),
    topic: params.topic,
    source: params.source,
    ...(params.questionId ? { questionId: params.questionId } : {}),
    ease: SM2_INITIAL_EASE,
    intervalDays: 1,
    repetitions: 0,
    dueAt: now,
    lastResult: null,
    createdAt: now
  };
}

/**
 * Inserts cards that are not in the deck yet. Existing records (same deterministic id) are left
 * untouched, so re-deriving bank cards or re-saving a tutor deck never resets a schedule.
 * Returns how many were newly added.
 */
export async function ensureFlashcards(cards: FlashcardRecord[]): Promise<number> {
  if (cards.length === 0) return 0;
  const existing = await db.flashcards.bulkGet(cards.map((c) => c.id));
  const fresh = cards.filter((c, i) => !existing[i]);
  if (fresh.length === 0) return 0;
  await db.flashcards.bulkPut(fresh);
  return fresh.length;
}

/** One-time lift of the legacy localStorage chat decks into IndexedDB. */
export async function migrateLegacyChatFlashcards(bankId: string): Promise<void> {
  if (!bankId || typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(`pe-chat-flashcards:${bankId}`);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const records = parsed
      .filter((c: unknown) => {
        const card = c as { front?: unknown; back?: unknown };
        return typeof card?.front === 'string' && typeof card?.back === 'string';
      })
      .map((c: { front: string; back: string; topic?: string }) =>
        makeFlashcardRecord({
          bankId,
          front: c.front,
          back: c.back,
          topic: c.topic || 'Tutor Q',
          source: 'chat'
        })
      );
    await ensureFlashcards(records);
    // Imported (deterministic ids mean a re-import is a no-op), but keep the raw data as a
    // belt-and-braces backup rather than deleting the student's saved material.
  } catch {
    /* legacy data is unreadable — nothing to migrate */
  }
}

/** Cards due for review, most overdue first. */
export function dueFlashcards(cards: FlashcardRecord[], now: number): FlashcardRecord[] {
  return cards
    .filter((c) => c.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt);
}

/**
 * Applies one graded review. Mirrors the question scheduler but never graduates: a mastered
 * card's interval simply caps at the graduation horizon so it stays in the deck, spaced out.
 */
export function applyFlashcardResult(
  existing: FlashcardRecord,
  correct: boolean,
  now: number
): FlashcardRecord {
  const next = applyReviewResult(
    existing as unknown as ReviewItemRecord,
    correct,
    now,
    { bankId: existing.bankId, questionId: existing.id, id: existing.id }
  );
  if (!next) {
    // Graduated by the shared scheduler: pin the card at the horizon instead of dropping it.
    return {
      ...existing,
      ease: Math.min(3.0, Math.round((existing.ease + 0.1) * 100) / 100),
      intervalDays: REVIEW_GRADUATION_INTERVAL_DAYS,
      repetitions: existing.repetitions + 1,
      dueAt: now + REVIEW_GRADUATION_INTERVAL_DAYS * DAY_MS,
      lastResult: 'correct',
      lastAttemptedAt: now
    };
  }
  // The shared scheduler's 'wrong' branch constructs a bare record whose questionId holds the
  // card id (from the ref); restore the card's own content fields and keep its real questionId.
  return { ...existing, ...next, questionId: existing.questionId } as FlashcardRecord;
}

/** Persists one graded review (advisory: storage failures never break the review flow). */
export async function saveFlashcardReview(card: FlashcardRecord, correct: boolean, now = Date.now()): Promise<FlashcardRecord> {
  const next = applyFlashcardResult(card, correct, now);
  try {
    await db.flashcards.put(next);
  } catch {
    /* scheduling is advisory */
  }
  return next;
}
