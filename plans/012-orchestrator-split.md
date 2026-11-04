# Plan 012: Split orchestrator.ts into focused modules (behavior-preserving)

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on.
> Touch only the files listed as in scope. If any STOP condition occurs, stop
> immediately and report. Do not improvise around obstacles. Commit your work
> in the worktree following the plan's git workflow section. One override: SKIP
> any instruction to update `plans/README.md`. Before reporting, audit every
> claim in your report against an actual tool result from this session. When
> finished, reply with exactly the report format at the end.

## Status

- **Priority**: P3
- **Effort**: M
- **Risk**: MED (mechanical, but import rewiring is tedious — the worker's existing tests are the safety net)
- **Depends on**: none (run AFTER plan 011 lands if possible — more tests = safer split; not a hard dependency)
- **Category**: tech-debt
- **Planned at**: working tree 2026-11-01 (HEAD `35ea0a4` + uncommitted baseline)

## Why this matters

`worker/tools/orchestrator.ts` is 1,080 lines mixing six concerns: model-id
normalization, tool resolution, question-JSON salvage/normalization, OpenRouter
tool-call plumbing, the retry loop, and two sub-agents (vision OCR, question
translation). Any routing or retry change requires re-reading the whole
pipeline, and the file keeps growing. The worker's tool tests already cover
the behavior — the split is mechanical and safe if **no code changes ride
along**.

After this plan: `orchestrator.ts` is a small composer (~200 lines), with the
concerns in four new modules behind stable import paths, and every existing
test passes byte-identically.

## Current state

- `worker/tools/orchestrator.ts` — 1,080 lines. Key exports (verify against
  the file; line numbers approximate):
  - `normalizeOpenRouterModelId` (:89)
  - `resolveActiveTools` (:112)
  - `safeParseQuestionsJson` (:124)
  - `buildOpenRouterDeferredTools` (:253)
  - `runVisionOcrSubAgent` (:517)
  - `runQuestionTranslationSubAgent` (:551)
  - `runOrchestratedQuestionGeneration` (:704)
  - a private retry loop (:389) — stays with the client/composer
- Consumers: `worker/index.ts` imports several of these (grep to list the
  exact import statements); `worker/tools/orchestrator.test.ts` (and other
  `worker/tools/*.test.ts`) import the tested functions.
- `worker/index.rooms.test.ts` may also exist (plan 001).
- Conventions: modules in `worker/tools/`, colocated tests, plain vitest.

## Commands you will need

| Purpose   | Command                                  | Expected |
|-----------|------------------------------------------|----------|
| Install   | `npm install`                            | exit 0   |
| Typecheck | `npx tsc --noEmit -p tsconfig.node.json` | exit 0   |
| Tests     | `npx vitest run worker`                  | all pass |
| Suite     | `npx vitest run`                         | all pass |

## Scope

**In scope** (the only files you should modify):
- `worker/tools/orchestrator.ts` (shrinks to the composer + re-exports)
- `worker/tools/openrouterClient.ts` (create)
- `worker/tools/questionNormalizer.ts` (create)
- `worker/tools/subAgents.ts` (create)
- `worker/index.ts` and `worker/tools/*.test.ts` — import path updates ONLY
  (or leave them importing from `orchestrator.ts` if you keep re-exports there — see Step 4)

**Out of scope** (do NOT touch):
- ANY function body, constant, error message, or retry behavior — byte-identical moves only.
- `worker/index.rooms.test.ts`, route handlers, `guards.ts`.
- Renaming exported symbols.

## Git workflow

- Branch: `advisor/012-orchestrator-split`
- One commit per module extraction; style: `refactor(worker): extract openrouter client from orchestrator` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Extract the OpenRouter client

Move the retry/fetch/tool-call plumbing (the private retry loop and its
helpers, plus `buildOpenRouterDeferredTools` if it belongs to the client
concern) into `worker/tools/openrouterClient.ts`. Copy code byte-identically;
add only the `import`/`export` lines the move requires. In
`orchestrator.ts`, import what remains needs from the new module.

**Verify**: `npx tsc --noEmit -p tsconfig.node.json` → exit 0; `npx vitest run worker` → all pass.

### Step 2: Extract the question normalizer

Move `safeParseQuestionsJson` and its salvage helpers (and `resolveActiveTools`
if it is only used by normalization — check callers first; if the composer
uses it too, leave it in orchestrator) into `worker/tools/questionNormalizer.ts`.

**Verify**: same as Step 1.

### Step 3: Extract the sub-agents

Move `runVisionOcrSubAgent` and `runQuestionTranslationSubAgent` into
`worker/tools/subAgents.ts` (they may import from `openrouterClient` — wire
those imports).

**Verify**: same as Step 1.

### Step 4: Keep import stability

Choose ONE and apply consistently:
- (a) `orchestrator.ts` re-exports everything it used to export
  (`export { normalizeOpenRouterModelId, ... } from './...'`) so
  `worker/index.ts` and existing tests keep importing from `orchestrator` —
  zero consumer edits; or
- (b) update all consumers to the new module paths (cleaner, more edits).

Prefer (a) unless the reviewer instructed (b). The composer
`runOrchestratedQuestionGeneration` stays physically in `orchestrator.ts`.

**Verify**: `npx tsc --noEmit -p tsconfig.node.json` → exit 0; `npx vitest run` → all pass; `wc -l worker/tools/orchestrator.ts` is materially smaller (target ≤ ~300 lines including re-exports).

## Test plan

- No new tests — the existing `worker/tools/*.test.ts` suite IS the safety net (behavior-preserving move). Run the full suite twice.
- Verification: `npx vitest run` → all pass, twice.

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.node.json` exits 0
- [ ] `npx vitest run` exits 0 twice
- [ ] `wc -l worker/tools/orchestrator.ts` ≤ ~400 lines
- [ ] The three new module files exist; every moved function is byte-identical to its source (`git diff -M` shows renames/moves, not rewrites — verify with `git diff --color-moved=dimmed-zebra 35ea0a4...HEAD -- worker/tools/ | grep -c "^-"` staying modest relative to `+`)
- [ ] No files outside the in-scope list modified beyond import paths (`git status`)
- [ ] `plans/README.md` NOT touched

## STOP conditions

Stop and report back (do not improvise) if:

- A moved function references module-private state in `orchestrator.ts` that can't move (circular dependency between the new modules) — report the cycle.
- Any existing test fails after a move (proves the move wasn't byte-identical — find and fix the copy error ONCE; a second failure = STOP).
- The composer calls the sub-agents through a pattern that makes extraction change timing (e.g. shared mutable cache) — report.

## Maintenance notes

- Future tool additions go in the module they belong to; the composer only orchestrates.
- Reviewers: spot-check two moved functions against their original bodies — byte-identical is the bar.
