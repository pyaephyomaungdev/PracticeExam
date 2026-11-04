# Plan 011: Test the worker's AI routes end to end (guards wired, limits enforced, streams shaped)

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
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: working tree 2026-11-01 (HEAD `35ea0a4` + uncommitted baseline)

## Why this matters

The worker is the only server surface — every AI feature (compile, tutor,
forge, translation, titles) plus the shared-key cost controls flow through
`worker/index.ts`. The extracted helpers (guards, sub-agent plumbing) have
tests, but the **route wiring** — origin checks, body limits, key handling,
status codes, stream framing — has zero coverage, so a regression in any
route's guard order or env handling surfaces only in production.

After this plan, every AI route has execution tests via Hono's runtime-free
`app.request()`: correct guard order, request-size limits, key-source rules
(shared vs BYOK), OpenRouter error mapping, and the SSE stream shape of the
tutor endpoint.

## Current state

- `worker/index.ts` (~650 lines) — Hono app. AI routes:
  - `POST /api/generate-questions` (:270) — shared-key rate limit (search
    `Shared proxy rate limit reached`), model allowlist guard, streaming or
    JSON response depending on the request (grep `stream=1` / `text/event-stream`).
  - `POST /api/translate-questions` (:308)
  - `POST /api/study-chat` (:339) — SSE streaming (`text/event-stream`), emits
    `data: {"type":"delta",...}` / `{"type":"done","costUsd":...}` events.
  - `POST /api/study-forge` (:378)
  - `POST /api/study-chat/title` (:587)
  - Guards come from `worker/tools/guards.ts` (`checkRateLimit`, origin
    checks — read how CORS/origin is enforced: search `Origin` / `cors`).
  - Key rule: shared key used ONLY when the client sends no
    `X-OpenRouter-Key`; a client key is forwarded as-is. Shared-key calls are
    restricted to `DEFAULT_ALLOWED_MODELS`/`ALLOWED_MODELS`.
- `worker/tools/orchestrator.ts` — called by the routes; heavy (network). For
  route tests, stub the orchestrator functions with `vi.mock` per module OR
  point the OpenRouter fetch at a stubbed URL if the base URL is injectable
  (grep `openrouter.ai/api` — if hardcoded, use `vi.mock` on
  `worker/tools/orchestrator.ts`).
- Existing exemplar: `worker/index.rooms.test.ts` (created by plan 001 — if
  present in your baseline it drives the app with `app.request()`; copy its
  setup). Fallback exemplar: `worker/tools/guards.test.ts` (75 tests, plain
  vitest).
- Env shape: `app.request(path, init)` with an env binding — read how
  `worker/index.ts` types `c.env` (`RATE_LIMITER?`, `OPENROUTER_API_KEY?`,
  `ALLOWED_MODELS?`) so test envs provide the right fields.

## Commands you will need

| Purpose   | Command                                  | Expected |
|-----------|------------------------------------------|----------|
| Install   | `npm install`                            | exit 0   |
| Typecheck | `npx tsc --noEmit -p tsconfig.node.json` | exit 0   |
| Tests     | `npx vitest run worker`                  | all pass |
| Suite     | `npx vitest run`                         | all pass |

## Scope

**In scope** (the only files you should modify):
- `worker/index.ai-routes.test.ts` (create)
- `worker/tools/orchestrator.ts` — ONLY if stubbing requires exporting
  something that is currently private; prefer `vi.mock` with the existing
  exports. Any change here must be additive (no behavior edits) and justified
  in NOTES.

**Out of scope** (do NOT touch):
- Any route behavior, guard logic, or orchestrator logic — tests only.
- `worker/index.rooms.test.ts` (exists / will exist — do not modify).

## Git workflow

- Branch: `advisor/011-worker-route-tests`
- Commit per logical group; style: `test(worker): cover AI route guards and stream shape` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Harness

Create `worker/index.ai-routes.test.ts`. Import `app` from `./index` the same
way `worker/index.rooms.test.ts` does (read it first; if it does not exist in
your baseline, import the Hono `app` export directly — check what
`worker/index.ts` exports; if it only default-exports nothing, export the app
additively: `export { app }` is allowed as the single additive change, noted
in NOTES). Set up `vi.mock` for `./tools/orchestrator` so each test controls
what the AI call returns:

```ts
vi.mock('./tools/orchestrator', () => ({
  runOrchestratedQuestionGeneration: vi.fn(),
  runVisionOcrSubAgent: vi.fn(),
  runQuestionTranslationSubAgent: vi.fn(),
  // include every export the routes import, mapped to vi.fn()
}));
```

Read the actual import list at the top of `worker/index.ts` and mock exactly
those names (a missing export breaks the import at runtime).

**Verify**: a first trivial test — `app.request('/api/models')` returns 200 — passes: `npx vitest run worker/index.ai-routes.test.ts`.

### Step 2: Cover the shared contracts (per AI route)

For each of `generate-questions`, `translate-questions`, `study-chat`,
`study-forge`, `study-chat/title`:

- **Oversized body → 413** (find the route's size limit constant; send a body
  over it; assert status 413 and the route's own error message).
- **Missing/invalid JSON body → 400** with a JSON `{ error }` shape.
- **Origin/CORS guard** (however `checkOrigin`-style enforcement works — read
  it): a disallowed Origin → the guard's rejection status; same-origin → pass.
- **Key rules**: with no `X-OpenRouter-Key`, the shared key path is used and
  the model allowlist applies (a disallowed model → 400/403 with the allowlist
  message; an allowed model → orchestrator called with the shared env key);
  with `X-OpenRouter-Key`, the client key is forwarded to the orchestrator
  call (assert the mocked call's argument) even for non-allowlisted models.
- **Shared-key rate limit**: pre-exhaust the in-memory counter (call the route
  until 429, or push entries via the exported `consumeRateLimit` if simpler —
  read `guards.ts`) then assert 429 with the "25 batches/hour" message on
  `generate-questions`.

### Step 3: Cover the tutor stream shape

For `POST /api/study-chat?stream=1` with a mocked orchestrator/stream:
assert `content-type` includes `text/event-stream`, and the body (read the
full text) contains `data: {"type":"delta"` frames and a terminating
`{"type":"done"` frame; when the mocked stream throws, the endpoint emits an
`{"type":"error"` frame instead of crashing (read the route's catch block to
match its exact behavior — mirror what the client parser
(`src/components/StudyChatPanel.tsx` stream reader) expects).

**Verify**: `npx vitest run worker/index.ai-routes.test.ts` → all pass.

### Step 4: Full suite

**Verify**: `npx vitest run` → all pass; `npx tsc --noEmit -p tsconfig.node.json` → exit 0.

## Test plan

- New: ~15–25 route tests as above. These are the regression guards for guard-order and env-wiring mistakes.
- Verification: `npx vitest run` → all pass (baseline 778+ plus new).

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.node.json` exits 0
- [ ] `npx vitest run` exits 0 with the new route tests passing
- [ ] Every AI route listed above has at least: size-limit test, invalid-body test, origin-guard test, key-rule test
- [ ] The tutor stream test asserts delta/done/error frame shapes
- [ ] No behavior change in any non-test file (`git status` — only the test file, plus at most an additive `export { app }`)
- [ ] `plans/README.md` NOT touched

## STOP conditions

Stop and report back (do not improvise) if:

- `app.request()` cannot drive routes that read `c.env` bindings without a real Workers runtime (report what you tried; the rooms test file may already solve this — copy it).
- The orchestrator imports are not mockable (e.g. the routes inline fetch instead of calling orchestrator functions) — report the actual call structure; do not mock `fetch` globally unless that is the only seam.
- Route behaviors differ substantially from the descriptions (guard order, status codes).

## Maintenance notes

- When a new AI route is added, mirror this file's per-route checklist (size limit, body, origin, key rules).
- Reviewers: confirm the tests assert GUARD ORDER (e.g. size limit before OpenRouter spend), not just status codes.
