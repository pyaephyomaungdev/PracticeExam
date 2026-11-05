import type { QuestionBankRecord, QuestionRecord } from '../db/database';
import { downloadTextFile } from './download';

/** Downloads a bank and its questions as the schema-versioned JSON file that Import reads back. */
export function downloadBankJson(bank: QuestionBankRecord, questions: QuestionRecord[]): void {
  downloadTextFile(
    `${bank.code.toLowerCase()}-question-bank.json`,
    JSON.stringify({ schemaVersion: 1, bank, questions }, null, 2),
    'application/json'
  );
}

/**
 * Shared write paths for bank records. Both Home (import + room join) and BankView
 * (room join + delete) go through these, so the flows can never drift apart again —
 * previously the room-join save existed as two divergent non-transactional copies and
 * one delete path left review/flashcard rows orphaned (DEBT-01).
 */
import { db } from '../db/database';
import type { ParsedBankBundle } from './bankImport';

function mintRoomBankId(): string {
  return `bank-room-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Save banks received from a study room: every bundle gets a fresh bank id (the host
 * keeps their copy; a rejoin must never overwrite it) and a "(shared)" title suffix.
 * One transaction — a half-written shared bank is worse than a failed join.
 * Returns the first minted bank id so callers can open it, or null when nothing saved.
 */
export async function saveSharedBankBundles(bundles: ParsedBankBundle[]): Promise<string | null> {
  if (bundles.length === 0) return null;
  let firstNewBankId: string | null = null;
  await db.transaction('rw', db.questionBanks, db.questions, async () => {
    for (const bundle of bundles) {
      const newBankId = mintRoomBankId();
      if (!firstNewBankId) firstNewBankId = newBankId;
      await db.questionBanks.put({
        ...bundle.bank,
        id: newBankId,
        title: `${bundle.bank.title} (shared)`,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      await db.questions.bulkPut(
        bundle.questions.map((q) => ({
          ...q,
          id: `q-${newBankId}-${Math.random().toString(36).slice(2, 9)}`,
          bankId: newBankId
        }))
      );
    }
  });
  return firstNewBankId;
}

/**
 * Delete a bank and everything that belongs to it — questions, SM-2 review items,
 * flashcards, and exam sessions — in one transaction. Chat threads and generated
 * artifacts live in separate databases and stay the caller's responsibility
 * (deleteThreadsForBank / deleteArtifactsForBank).
 */
export async function deleteBankCascade(bankId: string): Promise<void> {
  await db.transaction(
    'rw',
    // Array form: Dexie's overload typing caps the spread form at 7 tables.
    [
      db.questionBanks,
      db.questions,
      db.reviewItems,
      db.flashcards,
      db.examSessions,
      db.learnerMemory
    ],
    async () => {
      await db.questionBanks.delete(bankId);
      await db.questions.where('bankId').equals(bankId).delete();
      await db.reviewItems.where('bankId').equals(bankId).delete();
      await db.flashcards.where('bankId').equals(bankId).delete();
      await db.examSessions.where('bankId').equals(bankId).delete();
      // learnerMemory is bankId-keyed tutor memory — the doc promises the cascade takes
      // "everything that belongs to it" (quality-round-7 #15).
      await db.learnerMemory.where('bankId').equals(bankId).delete();
    }
  );
}
