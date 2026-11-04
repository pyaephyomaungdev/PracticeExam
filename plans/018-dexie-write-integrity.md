# Plan 018 — Dexie write integrity: transactions for stats/costs/queue, bulk persist for translations

Written by improve audit 2026-11-03 against commit `52b012f`. Status: DONE (addBankCost + updateQuestionStats helpers; cost/stats/queue writes transactional; translations bulk persist)

## Why this matters

Four read-modify-write patterns on IndexedDB can lose updates under concurrency (a flag toggle
landing during exam finalize, two chat checkpoints, concurrent cost writes):
- Whole-record `get → put({...record, stats})` outside any transaction at
  `ExamSessionView.tsx:828-834` (flag toggle), `:571-582` (translations persist), and
  `StudyChatPanel.tsx:1774-1786` (checkpoint stats) can revert `timesSeen`/`timesCorrect` written
  by the finalize transaction (`:891-920`).
- `updateReviewQueueAfterExam` (`src/lib/reviewQueue.ts:212-230`) does `bulkGet → compute →
  bulkPut/bulkDelete` with no transaction; the exam path wraps it (`:938`) but chat
  (`StudyChatPanel.tsx:1791`) and lesson callers invoke it bare.
- `actualCostUsd` get→put is re-implemented at 6+ sites (ExamSessionView:586-593,
  ForgeStudioPanel:231, StudyChatPanel:1162 and :1618, StudyWorkspaceView:699,
  GeneratorStudioView:1700-1722) — drift + lost increments.
- Translation persist loops get+put per question sequentially (`ExamSessionView.tsx:571-582`).

## Steps

1. **Shared helpers** in `src/lib/` (new `bankCost.ts` or extend an existing bank lib — check
   where bank RMW helpers live; `bankImport.ts` is the import path, `bankFile.ts` the file layer;
   a neutral home is a new `src/lib/bankStats.ts`):
   ```ts
   export async function addBankCost(db: AppDB, bankId: string, costUsd: number): Promise<void> {
     await db.transaction('rw', db.questionBanks, async () => {
       const bank = await db.questionBanks.get(bankId);
       if (!bank) return;
       await db.questionBanks.put({ ...bank, actualCostUsd: (bank.actualCostUsd ?? 0) + costUsd });
     });
   }
   ```
   Replace all 6 sites (delete the local duplications). The exam finalize path already runs inside
   a transaction — Dexie nests fine; the helper's transaction joins the caller's.
2. **Question-stat patches**: convert the flag toggle and chat checkpoint sites to field updates
   instead of whole-record puts. Dexie 4 supports `db.questions.update(id, { flagged: next })` for
   plain fields — but the stats path needs read-modify-write; wrap those in
   `db.transaction('rw', db.questions, async () => { const q = await db.questions.get(id); ... put })`.
   Do NOT change what is written, only the transactional boundary. The translations persist site
   becomes: one `db.transaction('rw', db.questions, ...)` containing a single `bulkGet` of all
   `qId`s, then `bulkPut` of the merged records (fixes the N+1 too).
3. **Review queue**: wrap the body of `updateReviewQueueAfterExam` (reviewQueue.ts:212-230) in
   `db.transaction('rw', db.reviewItems, ...)`. Nested calls from the exam finalize join the outer
   transaction (Dexie semantics — verify with the existing exam-path tests).
4. **Tests**: extend `src/lib/reviewQueue.test.ts` with a concurrency-shaped test if feasible
   (two sequential `updateReviewQueueAfterExam` calls inside/outside transactions behave
   identically to before — the guarantee is serialization, hard to unit-test truly concurrently;
   at minimum assert the transaction wrapper doesn't change outcomes: existing tests must stay
   green). Add a small unit test for `addBankCost` (accumulates twice → 2×; missing bank → no-op).
5. **Verify**: `npx tsc -b`; `npm test`; `npm run build`; manual: flag a question during a running
   exam, submit, confirm stats don't regress (dev server).

## Done criteria

- No whole-record stats put outside a transaction in the four cited sites; one cost helper with
  zero duplicated RMW copies (grep `actualCostUsd` — only the helper writes it); translations
  persist in one transaction; all tests green.

## Out of scope

Reworking the finalize transaction itself (plan 013 owns it); chatStore write queue (already
serialized); lessonProgress.ts:22-38 (same pattern — include it in step 2's sweep if trivial,
else record).

## Escape hatch

If `db.transaction` nesting with the finalize path produces "caller provided transaction but
additional tables" errors (table-set mismatch), extend the finalize transaction's table list in
the same change — do not silently drop the outer transaction.
