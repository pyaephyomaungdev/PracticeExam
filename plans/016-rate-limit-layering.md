# Plan 016 — Restore layered rate limiting (Cloudflare binding + in-memory hourly caps)

Written by improve audit 2026-11-03 against commit `52b012f`. Status: DONE (layered checks + layering regression test; all worker tests green)

## Why this matters

Plan 008 intended two rate-limit layers: per-IP Cloudflare RateLimiter binding (100 req/60s) AND
per-bucket hourly caps in memory (e.g. generate-questions 25/hour on the shared key). The code
implements **either/or**: when the `RATE_LIMITER` binding exists (it is enabled in wrangler.toml,
limit=100/period=60), the in-memory hourly caps never run — so production currently allows ~6,000
generation batches/hour/IP against the documented 25. This is a cost-abuse regression on the
shared OpenRouter key.

## Current state (verified)

- `worker/tools/guards.ts:145-153`:
  ```ts
  const limiter = c.env?.RATE_LIMITER;
  if (limiter && typeof limiter.limit === 'function') {
    const { success } = await limiter.limit({ key });
    if (success) return null;
  } else {
    const result = consumeRateLimit(memoryStore, key, opts.max, opts.windowMs, Date.now());
    ...
  }
  ```
- `wrangler.toml:11-19` — binding enabled; its comment claims the in-memory caps "remain enforced
  ... on top of this binding" (stale vs code).
- `worker/tools/guards.test.ts:198-212` — codifies the either/or behavior.
- Callers set per-bucket max/window (`worker/index.ts:283,307-311,358-363,490`).

## Steps

1. **Layer the checks** in `checkRateLimit` (guards.ts:145): always run the binding first (fast
   reject), then ALWAYS run `consumeRateLimit` for the bucket caps regardless of binding presence;
   return the first failure (prefer the binding's `retryAfterSec` when it fails, else the memory
   result's). Sketch:
   ```ts
   const limiter = c.env?.RATE_LIMITER;
   if (limiter && typeof limiter.limit === 'function') {
     const { success } = await limiter.limit({ key });
     if (!success) return rateLimitResponse(text, retryAfterSec);
   }
   const result = consumeRateLimit(memoryStore, key, opts.max, opts.windowMs, Date.now());
   if (!result.allowed) return rateLimitResponse(text, result.retryAfterSec);
   return null;
   ```
   (Keep the existing 429 Response construction; extract it or inline twice.)
2. **Update the test** `worker/tools/guards.test.ts:198-212`: with a fake limiter env, a request
   that passes the binding but exceeds the bucket cap must 429, and vice versa; with no binding,
   memory-only behavior unchanged. Also fix `wrangler.toml:11-15` comment if its wording disagrees
   with the restored layering (it currently describes layering — likely correct again once code
   matches; just re-read it).
3. **Verify**: `npx tsc -b`; `npm test` (worker route tests in `worker/index.ai-routes.test.ts`
   exercise rate limits — keep them green); `npm run build`.

## Done criteria

- New tests prove both layers bind independently; all existing worker tests pass.
- wrangler.toml comment matches behavior.

## Out of scope

Replacing the per-isolate memory store with DO/KV (SECURITY-04 next-tier item); changing the cap
numbers.

## Escape hatch

If the binding's `limit()` call cannot be cheaply called twice per request per the platform docs,
STOP and report.
