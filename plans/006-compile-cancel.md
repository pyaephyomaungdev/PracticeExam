# Plan 006: Make the compile loop cancellable and prevent concurrent compiles

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on.
> Touch only the files listed as in scope. If any STOP condition occurs, stop
> immediately and report. Do not improvise around obstacles. Commit your work
> in the worktree following the plan's git workflow section. One override: SKIP
> any instruction to update `plans/README.md` — your reviewer maintains the
> index. Before reporting, audit every claim in your report against an actual
> tool result from this session. When finished, reply with exactly the report
> format at the end.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: none
- **Category**: bug
- **Planned at**: working tree 2026-11-01 (HEAD `35ea0a4` + uncommitted baseline)

## Why this matters

The compile loop issues paid OpenRouter batch calls (with up to 60s free-tier
pacing between them) and has **no cancellation of any kind** — no
AbortController, no cancel flag, and the Back/Cancel control is
`disabled={isCompiling}`. If the student closes the tab, navigates away, or
wants to stop, the loop keeps spending their (or the shared) key's money
 invisibly for up to `maxAllowedBatches` iterations, and then unexpectedly
navigates the browser to the bank page when it finishes. Because
`isCompiling` is per-mount state, re-entering `/create` while a compile is
running can start a second concurrent compile — double-spending and
interleaving writes to the same bank.

After this plan: a visible **Cancel** control stops the loop between batches
and during pacing; unmounting cancels too; a cancelled compile keeps whatever
complete batches it already wrote (they are persisted) but skips the final
bank-creation side effects; and a second compile cannot start while one is
running.

## Current state

- `src/components/GeneratorStudioView.tsx` — one component (~3,400 lines) holds the whole wizard.
  - The batch loop (around lines 1183–1300; search `maxAllowedBatches`):
    ```ts
    const maxAllowedBatches = Math.max(totalBatches + 4, Math.ceil(totalBatches * 2));
    ...
    for (let i = 0; i < maxAllowedBatches && compiledQuestions.length < safeQuestionCount; i++) {
      ...
      // Free models: pace requests to stay under OpenRouter's 1 req/min limit
      if (i > 0 && isFreeModel) {
        for (let remaining = FREE_TIER_INTERVAL_SEC; remaining > 0; remaining--) {
          setCompileProgress(...);
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
      ...
    ```
    A retry cooldown also sleeps (search `FREE_TIER_UPSTREAM_COOLDOWN_SEC`, ~line 1277–1286).
  - After the loop (search `onBankCreated`): writes the bank + questions to IndexedDB, then
    `setTimeout(() => onBankCreated(bankId), 700)` → navigates.
  - The Back/Cancel control (near line 1658): `onClick={step === 1 ? onCancel : () => setStep(1)}` with
    `disabled={isCompiling}` (verify — one of the two disabled sites is this control).
  - `getDecryptedOpenRouterApiKey()` is used per request; do not change key handling.
- `src/App.tsx` — `CreateBankRoute` mounts `GeneratorStudioView` with
  `onCancel={() => navigate(APP_HOME)}` and `onBankCreated={(id) => navigate(\`/banks/${id}\`)}`.
- There is no unmount cleanup effect for the compile (search `useEffect` returns in the file — none cancel the loop).
- Repo conventions: refs for cross-callback mutable state (see `ExamSessionView.tsx`
  `isSubmittingRef` pattern — a ref guards a busy flag so timers/closures see the truth).
  Conventional commits; colocated tests are NOT present for this component (no test file exists — do not create component tests; pure helpers you add may have tests).

## Commands you will need

| Purpose   | Command                                        | Expected |
|-----------|------------------------------------------------|----------|
| Install   | `npm install`                                  | exit 0   |
| Typecheck | `npx tsc --noEmit -p tsconfig.app.json`        | exit 0   |
| Tests     | `npx vitest run`                               | all pass |

## Scope

**In scope** (the only files you should modify):
- `src/components/GeneratorStudioView.tsx` (compile loop, cancel control, unmount effect)

**Out of scope** (do NOT touch, even though they look related):
- `worker/` (server side of compilation) — the server already tolerates client disconnects by returning errors.
- The cost estimator (`src/lib/aiPricing.ts`) and any UI copy besides the Cancel control.
- The translation/`safeFetchJson` helpers in `src/lib/utils.ts`.
- Any refactoring of the component's size/structure.

## Git workflow

- Branch: `advisor/006-compile-cancel`
- Commit per step; style: `fix(compile): make the batch loop cancellable` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Add the cancellation primitives

Inside `GeneratorStudioView` (next to the existing `isCompiling` state):

```ts
const compileCancelledRef = useRef(false);
const [compileCancelled, setCompileCancelled] = useState(false); // optional, for button state
```

Add an unmount effect near the other effects:

```ts
useEffect(() => {
  return () => {
    compileCancelledRef.current = true;   // leaving the page stops the spend
  };
}, []);
```

Add a `cancelCompile` callback:

```ts
const cancelCompile = useCallback(() => {
  compileCancelledRef.current = true;
}, []);
```

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0 (unused-variable warnings are fine only if the tsconfig tolerates them; wire them up in Step 2 immediately).

### Step 2: Check cancellation at every wait boundary

In the batch loop, bail out as early as possible:

- At the top of each `for` iteration: `if (compileCancelledRef.current) break;`
- Inside the free-tier pacing loop: after each 1s sleep, `if (compileCancelledRef.current) break;` — and after the pacing loop, `if (compileCancelledRef.current) break;` (out of the outer loop too).
- Inside the retry-cooldown loop (~line 1277–1286): same per-second check.
- Immediately before each `safeFetchJson` batch call: `if (compileCancelledRef.current) break;`
- After the loop and before any IndexedDB write: `if (compileCancelledRef.current) { /* skip everything below */ }`.

Guard the post-loop side effects: when cancelled, **skip** the final bank
record write only if **no** batch completed — if some batches completed and
were already persisted to IndexedDB during the loop, keep them (find where
partial questions are persisted per batch; if persistence happens only at the
end, keep the existing single write but still skip `onBankCreated` navigation
and show a log line `Compile cancelled — nothing was charged for remaining
batches.` in `setCompileLogs`).

Also add a `console.warn` in the unmount path is NOT needed — silence is fine.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 3: Enable a visible Cancel control

Find the Back/Cancel control that is disabled while compiling (~line 1658) and
rework it: while `isCompiling`, it becomes an enabled **Cancel** button that
calls `cancelCompile()` (icon `X` is already imported; label "Cancel compile");
after cancellation it returns to the normal Back behavior. Keep the pre-compile
behavior identical (Back/Cancel between steps unchanged). If a second
disabled site (`~line 3332`) is a different control (e.g. the final Create
button), leave it disabled during compile as today.

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0.

### Step 4: Prevent a second concurrent compile

Above the component, add a module-level guard:

```ts
let compileInFlight = false;
```

- At the start of the compile entry point (where `setIsCompiling(true)` is
  called): if `compileInFlight` is true, set an error message
  ("A compilation is already running in another tab or view — reload that page to stop it first.")
  via the existing `errorMsg` state and return. Otherwise set it true.
- In the loop's `finally` (or wherever the compile path ends — success, error,
  or cancel): `compileInFlight = false;`

**Verify**: `npx tsc --noEmit -p tsconfig.app.json` → exit 0; `npx vitest run` → all pass.

## Test plan

- No new component tests (none exist for this file; the pure logic here is stateful React — manual verification below is the gate).
- Verification: `npx vitest run` → all pass (baseline 778+).
- Manual smoke (describe in your report what you observed in code, not runtime): cancel paths break the loop BEFORE the next paid fetch; pacing sleep loop exits within ~1s of cancel.

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json` exits 0
- [ ] `npx vitest run` exits 0
- [ ] `grep -n "compileCancelledRef" src/components/GeneratorStudioView.tsx` shows at least 5 usage sites (unmount, top-of-iteration, pacing, cooldown, pre-fetch)
- [ ] `grep -n "compileInFlight" src/components/GeneratorStudioView.tsx` shows the module-level guard set and cleared
- [ ] The Back/Cancel control is no longer unconditionally `disabled={isCompiling}` — grep confirms a cancel path while compiling
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` status row NOT touched (reviewer maintains it)

## STOP conditions

Stop and report back (do not improvise) if:

- The batch loop no longer matches the excerpt shape (e.g. already refactored).
- Partial-batch persistence happens ONLY at the end and cancelling mid-loop would lose paid questions — report the exact persistence flow instead of inventing one.
- The two `disabled={isCompiling}` sites are structurally different than described and a cancel control can't be added without redesigning the footer.
- Cancelling would leave a half-written bank record in IndexedDB (report where the write happens).

## Maintenance notes

- If a "resume compile" feature is ever added, the cancelled-compile bookkeeping here is the integration point.
- Reviewers: confirm the cancel checks happen BEFORE each paid fetch, not after.
