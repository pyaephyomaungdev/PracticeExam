/**
 * One definition of "this model costs nothing", shared by every caller.
 *
 * Why this is a module instead of `id.endsWith(':free')` repeated inline: OpenRouter does not
 * only mark free models with the `:free` suffix. Zero-priced router and preview endpoints
 * (`openrouter/free`, `stealth/*`, `google/lyria-*`) are billed at $0 with no suffix at all.
 * Checking only the suffix made those look paid, which quietly sent them down the paid path:
 * multi-agent fan-out on a free model, 60-second pacing skipped, and "Free" badges missing.
 */

/** Suffix OpenRouter appends to the free variant of a paid model. */
export const FREE_MODEL_SUFFIX = ':free';

/**
 * Zero-priced endpoints whose id carries no `:free` suffix.
 *
 * Deliberately an exact allowlist, not a prefix rule: `stealth/*` is a rotating preview slot and
 * a prefix match would silently start treating a future paid model as free.
 */
const UNSUFFIXED_FREE_MODEL_IDS = new Set(['openrouter/free']);

/** True when the given model id is a free (zero-cost) OpenRouter endpoint. */
export function isFreeModelId(modelId: string | null | undefined): boolean {
  if (!modelId) return false;
  const id = modelId.trim().toLowerCase();
  if (!id) return false;
  return id.endsWith(FREE_MODEL_SUFFIX) || UNSUFFIXED_FREE_MODEL_IDS.has(id);
}

/**
 * Free models are the only path that works with a shared key and no spending, so they are also
 * the path most likely to be rate-limited. Naming the limits in one place keeps the UI copy, the
 * worker's pacing and its error messages from drifting apart.
 */
export const FREE_MODEL_LIMITS = {
  /** OpenRouter free-tier requests per minute, per account. */
  requestsPerMinute: 20,
  /** Requests per day below the lifetime-credit threshold. */
  requestsPerDay: 50,
  /** Requests per day once 10+ credits have been purchased all-time. */
  requestsPerDayWithCredits: 1000,
  /**
   * Minimum spacing the compiler uses between batches on a free model.
   *
   * 20/min is one request every 3s, but a batch is a long generation, so 4s leaves headroom for
   * the extra request a retry costs. The old 60s figure assumed a 1 req/min limit that
   * OpenRouter does not impose — it turned a 10-batch compile into a nine-minute wait.
   */
  minSpacingMs: 4000
} as const;
