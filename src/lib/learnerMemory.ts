/**
 * Persistent learner memory (one record per question bank).
 *
 * Every wrong exam answer carries a lesson: the specific trap the student fell into. Rather
 * than letting that lesson die with the exam review screen, it is distilled into a short
 * misconception note and kept in IndexedDB so the tutor can recall it in every future chat —
 * the rolling thread summary only spans one conversation, this spans all of them.
 *
 * Raw entries accumulate for free (deterministic, no model call). When enough pile up, an
 * optional AI condensation merges them into a compact summary; condensation is best-effort
 * and never blocks the student.
 */

import type { LearnerMemoryRecord, MisconceptionEntry, QuestionRecord } from '../db/database';
import { db } from '../db/database';

/** Hard cap on raw entries per bank; oldest entries are evicted first. */
export const MAX_RAW_MISCONCEPTIONS = 60;

/** Uncondensed entries past this count trigger the (optional) AI condensation. */
export const CONDENSE_THRESHOLD = 20;

/** How many recent notes ride along with the summary in the tutor context. */
export const MAX_CONTEXT_NOTES = 8;

const NOTE_MAX_CHARS = 240;

export function learnerMemoryId(bankId: string): string {
  return bankId;
}

/**
 * Distils one wrong answer into a misconception note, or returns null when the question
 * carries nothing worth remembering (no matching distractor analysis, no remark).
 *
 * Preference order: the distractor analysis entry matching the student's actual pick (its
 * misconception label, then its explanation), then the answer remark. This keeps the note
 * about *why the wrong answer is tempting*, which is what a tutor needs.
 */
export function noteForWrongAnswer(
  question: QuestionRecord,
  userAnswer?: string | string[]
): string | null {
  const picks = (Array.isArray(userAnswer) ? userAnswer : [userAnswer]).filter(
    (p): p is string => typeof p === 'string' && p.trim().length > 0
  );

  if (picks.length > 0 && Array.isArray(question.distractorAnalysis)) {
    for (const picked of picks) {
      const match = question.distractorAnalysis.find(
        (d) => d.option.trim().toLowerCase() === picked.trim().toLowerCase()
      );
      const note = (match?.misconception || match?.explanation || '').trim();
      if (note) return note.slice(0, NOTE_MAX_CHARS);
    }
  }

  const remark = (question.answerRemark || '').trim();
  if (remark) return remark.slice(0, NOTE_MAX_CHARS);
  return null;
}

/**
 * Pure merge of new misconception entries into an existing list.
 *
 * Deduplicates on topic + note (the same trap keeps resurfacing; one entry is enough) with
 * the newest timestamp winning, then evicts the oldest beyond the cap. Exported so the
 * eviction rules can be tested without IndexedDB.
 */
export function mergeMisconceptions(
  existing: MisconceptionEntry[],
  additions: MisconceptionEntry[]
): MisconceptionEntry[] {
  const byKey = new Map<string, MisconceptionEntry>();
  const keyOf = (e: MisconceptionEntry) =>
    `${e.topic.trim().toLowerCase()}|${e.note.trim().toLowerCase()}`;

  // Existing entries first so additions win timestamp conflicts.
  for (const entry of existing) byKey.set(keyOf(entry), entry);
  for (const entry of additions) {
    const prev = byKey.get(keyOf(entry));
    byKey.set(
      keyOf(entry),
      prev ? { ...prev, updatedAt: Math.max(prev.updatedAt, entry.updatedAt) } : entry
    );
  }

  const merged = Array.from(byKey.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  return merged.slice(0, MAX_RAW_MISCONCEPTIONS);
}

/**
 * Records the misconception notes implied by one graded exam into the bank's memory.
 * Safe to call with an empty list; never throws on storage failure (memory is advisory).
 */
export async function updateLearnerMemoryAfterExam(
  bankId: string,
  graded: ReadonlyArray<{
    questionId: string;
    isCorrect?: boolean;
    userAnswer?: string | string[];
  }>,
  questionsById: Map<string, QuestionRecord>,
  now = Date.now()
): Promise<void> {
  const additions: MisconceptionEntry[] = [];
  for (const item of graded) {
    if (item.isCorrect !== false) continue;
    const question = questionsById.get(item.questionId);
    if (!question) continue;
    const note = noteForWrongAnswer(question, item.userAnswer);
    if (!note) continue;
    additions.push({
      topic: (question.topic || 'General').trim() || 'General',
      note,
      questionId: question.id,
      updatedAt: now
    });
  }
  if (additions.length === 0) return;

  try {
    const record = await db.learnerMemory.get(bankId);
    await db.learnerMemory.put({
      bankId,
      misconceptions: mergeMisconceptions(record?.misconceptions ?? [], additions),
      summary: record?.summary,
      condensedCount: record?.condensedCount ?? 0,
      updatedAt: now
    });
  } catch {
    /* learner memory is advisory — never fail the exam submission over it */
  }
}

/** The memory slice the tutor chat needs: condensed summary plus the most recent raw notes. */
export function buildLearnerMemoryContext(record: LearnerMemoryRecord | undefined): {
  summary?: string;
  recentNotes: string[];
} {
  if (!record) return { recentNotes: [] };
  const recentNotes = [...record.misconceptions]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_CONTEXT_NOTES)
    .map((e) => `${e.topic}: ${e.note}`);
  return { summary: record.summary, recentNotes };
}

/** Pending (not yet condensed) raw entries, oldest first — the condense call's input. */
export function pendingMisconceptions(record: LearnerMemoryRecord): MisconceptionEntry[] {
  const condensed = record.condensedCount ?? 0;
  // Entries are stored newest-first; the pending tail is the oldest slice.
  return record.misconceptions.slice(condensed).reverse();
}

/**
 * Best-effort AI condensation of accumulated misconceptions into a compact summary.
 *
 * Silently does nothing when there is no key, fewer than CONDENSE_THRESHOLD pending entries,
 * or the network/model fails — raw entries keep accumulating either way and a later attempt
 * will succeed. Returns true when the record was updated.
 */
export async function condenseLearnerMemory(
  bankId: string,
  apiKey: string,
  model?: string
): Promise<boolean> {
  if (!apiKey.trim()) return false;
  const record = await db.learnerMemory.get(bankId);
  if (!record) return false;

  const pending = pendingMisconceptions(record);
  if (pending.length < CONDENSE_THRESHOLD) return false;

  const response = await fetch('/api/learner-memory/condense', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-OpenRouter-Key': apiKey },
    body: JSON.stringify({
      previousSummary: record.summary,
      entries: pending.map((e) => ({ topic: e.topic, note: e.note })),
      ...(model ? { model } : {})
    })
  });
  if (!response.ok) return false;

  const data = (await response.json()) as { summary?: string };
  const summary = data?.summary?.trim();
  if (!summary) return false;

  const fresh = await db.learnerMemory.get(bankId);
  if (!fresh) return false;
  await db.learnerMemory.put({
    ...fresh,
    summary,
    condensedCount: fresh.misconceptions.length,
    updatedAt: Date.now()
  });
  return true;
}

/** Clears a bank's memory entirely (the UI's "reset" action). */
export async function clearLearnerMemory(bankId: string): Promise<void> {
  await db.learnerMemory.delete(bankId);
}

/** Removes one misconception entry by its identity (topic + note). */
export async function deleteMisconception(
  bankId: string,
  entry: MisconceptionEntry
): Promise<void> {
  const record = await db.learnerMemory.get(bankId);
  if (!record) return;
  const keyOf = (e: MisconceptionEntry) =>
    `${e.topic.trim().toLowerCase()}|${e.note.trim().toLowerCase()}`;
  const target = keyOf(entry);
  const remaining = record.misconceptions.filter((e) => keyOf(e) !== target);
  await db.learnerMemory.put({
    ...record,
    misconceptions: remaining,
    // A shrunken raw list invalidates the condensed-prefix bookkeeping; recompute it.
    condensedCount: Math.min(record.condensedCount ?? 0, remaining.length),
    updatedAt: Date.now()
  });
}
