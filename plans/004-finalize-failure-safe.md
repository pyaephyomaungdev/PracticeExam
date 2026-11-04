# Plan 004: Make exam finalization failure-safe and bulk the stats writes

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 35ea0a4..HEAD -- src/components/ExamSessionView.tsx`
> If the file changed since this plan was written, compare the "Current state"
> excerpts against the live code before proceeding; on a mismatch, treat it as
> a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug (with a small perf win folded in)
- **Planned at**: commit `35ea0a4`, 2026-11-01

## Why this matters

`handleFinalizeExam` — the single most important write in the app (grades,
per-question stats, session completion, navigation) — has no error path:

- The countdown calls it unawaited through a ref, and it never resets
  `isSubmitting`/`isSubmittingRef` on failure. Any IndexedDB failure (quota,
  private-mode abort, upgrade blocked) leaves an unhandled rejection, no user
  feedback, a permanently disabled Submit button, and an auto-submit timer
  that silently no-ops every second behind the `isSubmittingRef` guard. The
  student's paper is stuck until a manual reload.
- `onSessionCompleted(...)` (which triggers navigation) is invoked **inside**
  the Dexie transaction scope, so a throw there also rolls back the stats and
  session save.
- While touching it: finalization issues one sequential `get` + `put` per
  graded question (~100 round trips on a 50-question paper). Dexie's
  `bulkGet`/`bulkPut` inside the same transaction does it in two.

After this plan, a failed finalize surfaces an inline error, re-enables
Submit, and leaves the paper answerable; a successful finalize behaves exactly
as today.

## Current state

- `src/components/ExamSessionView.tsx` — `handleFinalizeExam` (line ~759; find it by name):
  ```ts
  const handleFinalizeExam = async (autoTriggered = false) => {
    if (isSubmitting || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);

    const gradedItems = items.map((it) => {
      const correct = gradeExamItem(it);
      return { ...it, isCorrect: correct };
    });
    const totalCorrect = gradedItems.filter((it) => it.isCorrect).length;

    // Update per-question statistics in IndexedDB
    await db.transaction('rw', db.questions, db.examSessions, async () => {
      for (const item of gradedItems) {
        const q = await db.questions.get(item.questionId);
        if (q) {
          await db.questions.put({ ...q, stats: { timesSeen: (q.stats?.timesSeen || 0) + 1, ... } });
        }
      }

      const completedRecord: ExamSessionRecord = { ...session, elapsedSec: autoTriggered ? session.timeLimitSec : elapsedSec, completedAt: Date.now(), status: 'completed', autoSubmitted: autoTriggered, score: totalCorrect, totalQuestions: gradedItems.length, items: gradedItems };

      await db.examSessions.put(completedRecord);
      onSessionCompleted(completedRecord);   // ← inside the transaction scope
    });
  };
  ```
  (no `try`/`catch`/`finally` anywhere; `isSubmitting`/`isSubmittingRef` are
  never reset on the failure path)
- The countdown effect (~line 609) calls `handleFinalizeExamRef.current(true)`
  when `remainingSec <= 0` — unawaited, fire-and-forget.
- Submit/exit UI: the pagination-bar submit and the rail submit both disable
  on `isSubmitting`; the page has no finalize error state today.
- Repo conventions: user-facing errors in this view use the existing
  `ConfirmModal` (`src/components/ui/ConfirmModal.tsx`) for blocking messages;
  the view already imports it. State variables live at the top of the
  component; keep that placement.

## Commands you will need

| Purpose   | Command | Expected on success |
|-----------|---------|---------------------|
| Install   | `npm install` | exit 0 |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json` | exit 0 |
| Tests     | `npx vitest run` | all pass (785+ baseline) |

## Scope

**In scope** (the only files you should modify):
- `src/components/ExamSessionView.tsx` (`handleFinalizeExam` + one small error UI)

**Out of scope** (do NOT touch, even though they look related):
- The countdown effect's auto-submit trigger (its guard interplay with `isSubmittingRef` is subtle; it works once finalize is failure-safe).
- `src/components/ExamReviewView.tsx`, grading logic, Dexie schema.
- Extracting components or any refactor beyond the function body + error state.

## Git workflow

- Branch: `advisor/004-finalize-failure-safe`
- Commit per step; style: `fix(exam): make finalization failure-safe and bulk stats writes` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Bulk the stats writes

Replace the per-item loop inside the transaction with:

```ts
const questionIds = gradedItems.map((it) => it.questionId);
const questions = await db.questions.bulkGet(questionIds);
const updated = questions
  .map((q, i) => {
    if (!q) return null;
    const item = gradedItems[i];
    return {
      ...q,
      stats: {
        timesSeen: (q.stats?.timesSeen || 0) + 1,
        timesCorrect: (q.stats?.timesCorrect || 0) + (item.isCorrect ? 1 : 0),
        timesWrong: (q.stats?.timesWrong || 0) + (item.isCorrect ? 0 : 1),
        lastAttemptedAt: Date.now(),
        bookmarked: item.flagged
      }
    };
  })
  .filter((q): q is NonNullable<typeof q> => q !== null);
if (updated.length > 0) await db.questions.bulkPut(updated);
```

Keep the exact same stats fields/semantics as the current loop.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0; `npx vitest run` → all pass.

### Step 2: Move `onSessionCompleted` out of the transaction

Capture the record, commit the transaction, then navigate:

```ts
let completedRecord: ExamSessionRecord | null = null;
await db.transaction('rw', db.questions, db.examSessions, async () => {
  ...bulk stats...
  completedRecord = { ...session, ... };
  await db.examSessions.put(completedRecord);
});
if (completedRecord) onSessionCompleted(completedRecord);
```

TypeScript note: with `strict` null checks the compiler may need the variable
typed as `ExamSessionRecord | null` and a non-null assertion or a local
`const record = completedRecord;` after the transaction — write it however
compiles cleanly without `any`.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 3: Add the failure path

Wrap the transaction in `try`/`catch`/`finally`:

- `catch (err)`: set a new state `finalizeError` to a human message (plain
  language, names the recovery): e.g. `"Your answers could not be saved — your
  storage may be full or blocked. Your paper is still open; try submitting
  again."` Include nothing technical beyond `String(err)` in a
  `console.error` (console only, not UI).
- `finally`: always `isSubmittingRef.current = false; setIsSubmitting(false);`
  (on success, `onSessionCompleted` navigates away first — resetting state
  after navigation is harmless).
- Render the error: when `finalizeError` is set, show a one-line crimson
  banner above the bottom pagination bar (match the booklet world: `1px solid
  #B91C1C` border on `#FEF2F2`, `text-[#B91C1C]`, mono label "SUBMIT FAILED" —
  see the existing crimson banner pattern in the answer-sheet rail for the
  class vocabulary). Clear `finalizeError` when the user changes any answer or
  navigates questions (simplest: clear it at the start of the next
  `handleFinalizeExam` call and on answer selection).

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0; `npx vitest run` → all pass.

## Test plan

- Existing suite must stay green (this component has no execution tests today — adding them is out of scope here; a follow-up plan covers component coverage).
- Manual smoke (note in PR description): submit a paper; simulate failure by
  temporarily breaking the transaction (revert before committing).
- Verification: `npx vitest run` → all pass.

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json` exits 0
- [ ] `npx vitest run` exits 0
- [ ] `grep -n "bulkPut" src/components/ExamSessionView.tsx` matches (loop replaced)
- [ ] `grep -n "onSessionCompleted(completedRecord)" src/components/ExamSessionView.tsx` shows it outside the `db.transaction(...)` call
- [ ] `grep -n "finally" src/components/ExamSessionView.tsx` shows the reset in `handleFinalizeExam`
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report back (do not improvise) if:

- `handleFinalizeExam` no longer matches the excerpt shape (e.g. a prior plan already refactored it).
- `db.questions.bulkGet` is unavailable on the installed Dexie version (check `node_modules/dexie` exports) — report the version.
- Moving `onSessionCompleted` out of the transaction changes typing in a way that can't be resolved without `any`.

## Maintenance notes

- The auto-submit path now surfaces errors instead of silently no-opping — if a future change adds "retry auto-submit" behavior, it must respect the `isSubmittingRef` reset in `finally`.
- Reviewers: confirm the stats fields in the `bulkPut` mapping are byte-identical to the old per-item loop (semantics preserved).
