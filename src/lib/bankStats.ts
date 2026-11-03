import type { QuestionRecord } from '../db/database';
import { db } from '../db/database';

/**
 * Bank-level write helpers. Every read-modify-write on a bank record runs
 * inside a `rw` transaction so concurrent writers (exam translations, tutor
 * checkpoints, forge runs) can never clobber each other's increments.
 */

/**
 * Add one spend increment to the bank's running `actualCostUsd` total.
 * No-op when the bank record no longer exists (deleted mid-flight).
 */
export async function addBankCost(bankId: string, costUsd: number): Promise<void> {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return;
  await db.transaction('rw', db.questionBanks, async () => {
    const bank = await db.questionBanks.get(bankId);
    if (!bank) return;
    await db.questionBanks.put({
      ...bank,
      actualCostUsd: nextCostUsd(bank.actualCostUsd, costUsd),
      updatedAt: Date.now()
    });
  });
}

/**
 * Merge attempt statistics into a question record transactionally: reads the
 * CURRENT persisted record inside the transaction so a concurrent finalize
 * (which increments the same fields) can never be reverted by a stale copy.
 * `patchStats` receives the fresh record's stats and returns the new stats.
 */
export async function updateQuestionStats(
  questionId: string,
  patchStats: (q: QuestionRecord) => QuestionRecord['stats']
): Promise<void> {
  await db.transaction('rw', db.questions, async () => {
    const q = await db.questions.get(questionId);
    if (!q) return;
    await db.questions.put({ ...q, stats: patchStats(q) });
  });
}

/**
 * Pure accumulate for the spend ledger: treats a missing/negative stored total
 * as zero and ignores non-positive or non-finite deltas (callers never mean to
 * subtract or add garbage). Exported for unit testing — addBankCost applies it
 * inside its transaction.
 */
export function nextCostUsd(current: number | undefined, delta: number): number {
  if (!Number.isFinite(delta) || delta <= 0) return current ?? 0;
  const base = Number.isFinite(current) && (current ?? 0) > 0 ? (current as number) : 0;
  return base + delta;
}
