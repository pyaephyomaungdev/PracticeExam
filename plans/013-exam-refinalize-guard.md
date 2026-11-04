# Plan 013 — Stop completed exam sessions from re-finalizing (double-counted stats, reset SM-2 queue)

Written by improve audit 2026-11-03 against commit `52b012f` (uncommitted token-migration working tree).
Status: DONE (executed 2026-11-03; tsc clean, 1096 tests green)

## Why this matters

Revisiting a finished timed paper (browser Back after submit, stale tab) silently re-grades and
re-writes it: question stats get `timesSeen`/`timesWrong` incremented a second time, review-queue
entries reset to `dueAt = now + 1d` (SM-2 schedule corrupted), learner-memory misconceptions record
twice, and practice-mode papers re-open as live exams. Root cause: `handleFinalizeExam` guards only
`isSubmitting`, never `session.status`; the timer effect fires finalize whenever `remaining <= 0`,
and a completed timed session initializes `remainingSec` to 0, so auto-submit fires ~1s after mount.
Browser Back after the submit-push lands on the live session route because `ExamSessionRoute` never
redirects completed sessions.

## Current state (verified)

- `src/components/ExamSessionView.tsx:871-875` — `handleFinalizeExam` starts with
  `if (isSubmitting || isSubmittingRef.current) return;` — no status check. The graded write
  transaction is at `:891-920`.
- `src/components/ExamSessionView.tsx:719-735` — timer effect:
  `if (remaining <= 0) { handleFinalizeExamRef.current(true); }` — no status check.
- `src/components/ExamSessionView.tsx:191-197` — `remainingSec` initializes from
  `session.mode === 'timed' ? Math.max(0, session.timeLimitSec - elapsedAtMount) : ...` (0 for a
  finished paper).
- `src/App.tsx:431-433` — `ExamSessionRoute` renders any session record; no redirect on
  `status === 'completed'`.
- `src/App.tsx:519-530` — `handleRetake` spreads `{...session, id, ...}` and resets
  `status/score/elapsedSec/...` but not `autoSubmitted` (companion hygiene bug).
- `src/lib/reviewQueue.ts:106-118` — wrong answers get `dueAt = now + 1d` on every finalize call.

## Steps

1. **Guard the finalize entry point.** In `handleFinalizeExam` (ExamSessionView.tsx:871), after the
   `isSubmitting` guard add: `if (session.status === 'completed') return;` (read `session` from
   props/state exactly as the transaction code below does). This makes every entry point safe:
   manual submit, timer auto-submit, retry clicks.
2. **Redirect completed sessions.** In `src/App.tsx` `ExamSessionRoute` (~:431): after loading the
   session, if `session.status === 'completed'`, `<Navigate to={`/exams/${session.id}/review`} replace />`
   instead of rendering the live view. Preserve the existing loading state. (Keep the in_progress
   resume path untouched.)
3. **Retake hygiene.** In `handleRetake` (App.tsx:519-530) add `autoSubmitted: false` to the new
   session record.
4. **Characterization tests** (new file `src/lib/examFinalize.test.ts` or colocate in
   `src/components/`): the finalize transaction lives in the component, so lock the *guard* via the
   pure pieces: extract a tiny pure helper `shouldFinalize(session: {status}, isSubmitting)` into
   `src/lib/` OR (preferred, matches repo convention of testing lib logic) extract the
   stats-increment + review-queue block of the finalize transaction into
   `src/lib/examFinalize.ts` as `applyExamResult(db, {session, gradedItems})` and move the
   component's `:891-938` block to call it. Then write vitest cases against a fake Dexie
   (pattern: `src/lib/reviewQueue.test.ts` uses in-memory Dexie): (a) completed session → no stats
   change; (b) in_progress session → increments once; (c) two calls → second is a no-op.
5. **Verify**: `npx tsc -b` clean; `npm test` green (all prior tests + new ones);
   `npm run build` succeeds. Manual: run dev server, finish a timed paper (set 1 minute), submit,
   press browser Back — the session page must redirect to review, and the review score must not
   double.

## Done criteria

- `npm test` passes including new finalize tests proving double-finalize is a no-op.
- Browser Back on a completed timed session lands on the review route.
- No change to in_progress finalize behavior (plan 004 failure-safe holds).

## Out of scope

Full grading test coverage for all 5 question types (next-tier TESTS-01 broader item); timer
extraction (PERF-04, deferred — do not restructure the timer effect beyond the guard).

## Escape hatch

If `session.status` can be something other than `'in_progress' | 'completed'` (check
`src/db/database.ts` ExamSession type), STOP and report instead of guessing the guard.
