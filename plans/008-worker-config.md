# Plan 008: One model allowlist, a durable rate limit, and an unspoofable client key

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving on.
> Touch only the files listed as in scope. If any STOP condition occurs, stop
> immediately and report. Do not improvise around obstacles. Commit your work
> in the worktree following the plan's git workflow section. One override: SKIP
> any instruction to update `plans/README.md`. Before reporting, audit every
> claim in your report against an actual tool result from this session. When
> finished, reply with exactly the report format at the end.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security / tech-debt
- **Planned at**: working tree 2026-11-01 (HEAD `35ea0a4` + uncommitted baseline)

## Why this matters

Three worker/config defects in the same files:

1. **The model allowlist exists in three hand-synced copies that have already
   drifted.** `wrangler.toml:7` (6 models, includes
   `gemini-2.0-flash-lite-preview-02-05:free`), `vite.config.ts:47-50` (the
   same 6 inlined as the dev fallback), and `worker/index.ts:56`
   `DEFAULT_ALLOWED_MODELS` (a DIFFERENT 5-model list that includes
   `gemini-2.5-flash-lite` but lacks the other two). A Pages deploy without the
   var serves the worker's 5-model default; a Worker deploy serves 6; `npm run
   dev` serves a third list. Adding/retiring a model needs three edits.
2. **The shared-key rate limit is not durable.** `guards.ts` uses the Cloudflare
   `RATE_LIMITER` binding only when present; `wrangler.toml:16-21` has the
   `[[ratelimits]]` block **commented out**, so deployed workers fall back to a
   per-isolate in-memory counter — the "25 batches/hour" shared-key cap does
   not actually bound aggregate usage.
3. **`getClientKey` trusts a spoofable `X-Forwarded-For`.** On non-Cloudflare
   mounts (vite dev proxying, self-hosted Hono) any client can rotate that
   header and bypass every per-IP limit.

After this plan: one canonical allowlist in the worker (imported by the dev
middleware; wrangler var remains a deploy-time override), the rate-limit
binding enabled in `wrangler.toml` (applies on next deploy) with the in-memory
limiter kept as a second layer, and the identity fallback clamped to
unspoofable inputs.

## Current state

- `worker/index.ts` ~line 56:
  ```ts
  export const DEFAULT_ALLOWED_MODELS = [ ...5 ids... ];
  ```
  and the guard reads `env.ALLOWED_MODELS` (comma-separated string) falling
  back to that default (grep `ALLOWED_MODELS`).
- `vite.config.ts:46-50` — dev middleware fallback:
  ```ts
  ALLOWED_MODELS:
    process.env.ALLOWED_MODELS ||
    "google/gemini-2.5-flash,google/gemini-2.0-flash-001,deepseek/deepseek-chat,meta-llama/llama-3.3-70b-instruct,openai/gpt-4o-mini,google/gemini-2.0-flash-lite-preview-02-05:free"
  ```
  (already imports `app` from `./worker/index` — verify).
- `wrangler.toml:7` — `ALLOWED_MODELS = "..."` (6 ids); lines ~14–22 — commented `[[ratelimits]]` block with a comment explaining the fixed-window caveat (10s/60s periods).
- `worker/tools/guards.ts`:
  ```ts
  export function getClientKey(c: Pick<RateLimitContext, 'req'>): string {
    const cf = c.req.header('CF-Connecting-IP')?.trim();
    if (cf) return cf;
    const forwarded = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim();
    if (forwarded) return forwarded;
    return 'local';
  }
  ```
  and `checkRateLimit` uses `c.env?.RATE_LIMITER` when it exists, else
  `consumeRateLimit(memoryStore, ...)`.
- Tests: `worker/tools/guards.test.ts` (75 tests) — extends here.
- Conventions: worker unit tests are plain vitest; config files are hand-edited.

## Commands you will need

| Purpose   | Command                                     | Expected |
|-----------|---------------------------------------------|----------|
| Install   | `npm install`                               | exit 0   |
| Typecheck | `npx tsc --noEmit -p tsconfig.node.json`    | exit 0 (worker + config) |
| Tests     | `npx vitest run worker`                     | all pass |
| Suite     | `npx vitest run`                            | all pass |

## Scope

**In scope** (the only files you should modify):
- `worker/index.ts` (export the canonical list; keep env-var override)
- `worker/tools/guards.ts` (client-key clamp)
- `worker/tools/guards.test.ts` (extend)
- `vite.config.ts` (import the canonical list)
- `wrangler.toml` (enable the rate-limit binding; keep `ALLOWED_MODELS` as an override comment)

**Out of scope** (do NOT touch):
- Any route handler logic, CORS, or room code (other plans cover those).
- `worker/tools/orchestrator.ts`.
- Deploying anything — the binding takes effect on the operator's next `wrangler deploy`.

## Git workflow

- Branch: `advisor/008-worker-config`
- Commit per step; style: `fix(worker): single-source model allowlist and enable durable rate limiting` (conventional commits)
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Canonical allowlist

In `worker/index.ts`: make `DEFAULT_ALLOWED_MODELS` the union of today's three
lists (all distinct ids from wrangler.toml's 6 + the worker's 5 — 7 ids total,
deduplicated), each id on its own line, and export a helper:

```ts
/** The canonical shared-key allowlist. `ALLOWED_MODELS` (wrangler var / env) overrides it. */
export function resolveAllowedModels(configured?: string): Set<string> {
  const raw = configured?.trim();
  if (!raw) return new Set(DEFAULT_ALLOWED_MODELS);
  return new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
}
```

Update the guard site(s) to use `resolveAllowedModels(env.ALLOWED_MODELS)`.
In `vite.config.ts`: replace the inlined 6-model string with
`DEFAULT_ALLOWED_MODELS.join(',')` imported from `./worker/index` (the app is
already imported there — extend that import).

**Verify**: `npx tsc --noEmit -p tsconfig.node.json` → exit 0; `grep -n "gemini-2.0-flash-lite-preview" vite.config.ts` → no matches (the literal is gone).

### Step 2: Enable the durable limiter

In `wrangler.toml`: uncomment the `[[ratelimits]]` block and set it to
`simple = { limit = 100, period = 60 }` (100/min ≈ the intended 25-batches-per-
hour pacing with headroom for other endpoints), keeping/refreshing the comment
that the per-bucket hourly caps in `worker/index.ts` remain enforced by the
in-memory layer on top. Do NOT change any other var.

**Verify**: `grep -n "ratelimits" wrangler.toml` shows an UNcommented block.

### Step 3: Clamp the client identity

In `worker/tools/guards.ts` `getClientKey`: drop the `X-Forwarded-For` branch.
New behavior: `CF-Connecting-IP` when present (trimmed, capped at 64 chars),
else the shared `'local'` bucket. Keep the function signature.

**Verify**: `npx tsc --noEmit -p tsconfig.node.json` → exit 0.

### Step 4: Tests

Extend `worker/tools/guards.test.ts`:

- `getClientKey` prefers `CF-Connecting-IP`; ignores a spoofed
  `X-Forwarded-For` when `CF-Connecting-IP` is present; returns `'local'` when
  neither header exists (the old test may assert the forwarded branch — update it);
- caps absurdly long `CF-Connecting-IP` values at 64 chars;
- `resolveAllowedModels`: undefined/empty → the 7-model default; a custom
  comma string → exactly that set; whitespace entries filtered.

**Verify**: `npx vitest run worker` → all pass; `npx vitest run` → all pass.

## Test plan

- New: identity preference/clamp tests; allowlist resolution tests; (binding wiring itself is config — covered by the wrangler.toml check).
- Verification: `npx vitest run` → all pass (baseline 778+ plus new).

## Done criteria

- [ ] `npx tsc --noEmit -p tsconfig.app.json && npx tsc --noEmit -p tsconfig.node.json` exit 0
- [ ] `npx vitest run` exits 0 with the new tests passing
- [ ] `grep -n "X-Forwarded-For" worker/tools/guards.ts` returns no matches
- [ ] `grep -n "flash-lite-preview" vite.config.ts` returns no matches; `grep -n "DEFAULT_ALLOWED_MODELS" vite.config.ts` matches (imported)
- [ ] `[[ratelimits]]` uncommented in `wrangler.toml`
- [ ] No files outside the in-scope list modified (`git status`)
- [ ] `plans/README.md` NOT touched

## STOP conditions

Stop and report back (do not improvise) if:

- `vite.config.ts` does not import from `./worker/index` (different bundling path — importing may pull worker-only APIs into the client config; report what the file actually does).
- The rate-limit env binding is read somewhere other than `guards.ts` `checkRateLimit`.
- Uncommenting `[[ratelimits]]` is invalid per the wrangler version's schema (check the comment's own caveats) — report instead of guessing.

## Maintenance notes

- The fixed-window binding (10s/60s periods) is a coarse outer cap; the in-memory hourly per-bucket caps stay as the fine layer. If Cloudflare later supports hourly windows, revisit.
- When a model is added/retired: edit ONLY `DEFAULT_ALLOWED_MODELS` in `worker/index.ts` (deploy-time override still available via the var).
