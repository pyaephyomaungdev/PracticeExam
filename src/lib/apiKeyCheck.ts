/**
 * Verifying an OpenRouter API key before it is trusted.
 *
 * Why this exists: the settings screen used to accept any string. `encryptOpenRouterKey` encrypts
 * whatever it is given, so `abc` was stored, badged as a saved key, and every AI call then failed
 * with a provider error far from the input that caused it. A key that cannot work should be
 * reported at the moment it is typed, not three screens later.
 *
 * The check is one authenticated request to `GET /api/v1/key`, which is the documented way to
 * confirm credentials and is free. It also returns the account's credit state, which is exactly
 * what a free-tier student needs to see before choosing a model.
 */

export type ApiKeyVerdict =
  /** OpenRouter accepted the key. `label`/`usage` describe the account when reported. */
  | {
      status: 'valid';
      label: string;
      /** Remaining credits in USD, or null when the key is unlimited/unknown. */
      creditRemaining: number | null;
      /** True when the account has free-tier request caps rather than paid headroom. */
      isFreeTier: boolean;
      /** Free-model requests left today, when OpenRouter reports it. */
      freeRequestsRemaining: number | null;
      freeRequestsLimit: number | null;
    }
  /** OpenRouter rejected the key itself. */
  | { status: 'invalid'; message: string }
  /** The key could not be checked (offline, blocked, rate-limited). Not the key's fault. */
  | { status: 'unverified'; message: string };

/** Shape of `GET /api/v1/key`, trimmed to the fields this app reads. */
interface OpenRouterKeyResponse {
  data?: {
    label?: string | null;
    limit?: number | null;
    limit_remaining?: number | null;
    usage?: number | null;
    is_free_tier?: boolean;
    free_model_daily_requests?: {
      used?: number;
      limit?: number;
      remaining?: number;
    } | null;
  };
}

/**
 * Cheap structural check, so an obvious typo is caught without a network round-trip.
 *
 * Deliberately loose: it only rejects what OpenRouter itself would reject as malformed, so a
 * future key format is not blocked by a stale regex.
 */
export function looksLikeOpenRouterKey(raw: string): boolean {
  return /^sk-or-[A-Za-z0-9_-]{16,}$/.test(raw.trim());
}

/** Best-effort message extraction from an OpenRouter error body. */
function errorMessageFrom(body: string): string {
  try {
    const parsed = JSON.parse(body);
    const message = parsed?.error?.message;
    if (typeof message === 'string' && message.trim()) return message.trim();
  } catch {
    /* fall through to the raw slice */
  }
  return body.slice(0, 200);
}

/**
 * Checks a key against OpenRouter.
 *
 * Never throws: a network problem must not be reported as "your key is wrong", because the
 * student would then replace a perfectly good key.
 */
export async function verifyOpenRouterKey(
  rawKey: string,
  options: { signal?: AbortSignal } = {}
): Promise<ApiKeyVerdict> {
  const key = rawKey.trim();
  if (!key) return { status: 'invalid', message: 'Enter an API key first.' };
  if (!looksLikeOpenRouterKey(key)) {
    return {
      status: 'invalid',
      message: 'That does not look like an OpenRouter key — they start with "sk-or-".'
    };
  }

  let response: Response;
  try {
    response = await fetch('https://openrouter.ai/api/v1/key', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${key}`,
        'HTTP-Referer': 'https://practiceexam.pages.dev',
        'X-Title': 'PracticeExam Platform'
      },
      signal: options.signal ?? AbortSignal.timeout(15_000)
    });
  } catch (err) {
    // Offline, blocked by an extension, or timed out. The key may well be fine.
    return {
      status: 'unverified',
      message: `Could not reach OpenRouter to check the key (${
        err instanceof Error ? err.message : 'network error'
      }).`
    };
  }

  if (response.ok) {
    const json = (await response.json().catch(() => ({}))) as OpenRouterKeyResponse;
    const data = json.data ?? {};
    const remaining =
      typeof data.limit_remaining === 'number'
        ? data.limit_remaining
        : // No per-key limit means the account balance applies, which this endpoint does not
          // expose; reporting `null` is honest, reporting 0 would look like an empty account.
          null;
    const free = data.free_model_daily_requests ?? null;
    return {
      status: 'valid',
      label: (data.label || '').trim(),
      creditRemaining: remaining,
      // `is_free_tier` means "has never purchased credits", which is the state that limits free
      // models to 50 requests/day.
      isFreeTier: data.is_free_tier === true,
      freeRequestsRemaining: typeof free?.remaining === 'number' ? free.remaining : null,
      freeRequestsLimit: typeof free?.limit === 'number' ? free.limit : null
    };
  }

  const body = await response.text().catch(() => '');
  const message = errorMessageFrom(body);

  if (response.status === 401 || response.status === 403) {
    /**
     * 401 covers two different causes and the wording matters: a revoked/mistyped key is the
     * student's to fix, while a key with no credits is a different action (top up).
     */
    if (/insufficient|credit|quota|balance/i.test(message)) {
      return {
        status: 'valid',
        label: '',
        creditRemaining: 0,
        isFreeTier: false,
        freeRequestsRemaining: null,
        freeRequestsLimit: null
      };
    }
    return {
      status: 'invalid',
      message: /user not found/i.test(message)
        ? 'OpenRouter does not recognise this key — it may be revoked or copied incompletely.'
        : message || 'OpenRouter rejected this key.'
    };
  }

  if (response.status === 429) {
    return {
      status: 'unverified',
      message:
        'OpenRouter is rate-limiting the check right now. The key was saved — try again shortly.'
    };
  }

  return { status: 'unverified', message: `Could not confirm the key (HTTP ${response.status}).` };
}

/** One line summarising a successful check, for the settings screen. */
export function describeKeyCheck(verdict: Extract<ApiKeyVerdict, { status: 'valid' }>): string {
  const parts: string[] = [];
  if (verdict.label) parts.push(`Account: ${verdict.label}`);
  if (verdict.creditRemaining !== null) {
    parts.push(`$${verdict.creditRemaining.toFixed(2)} credit left`);
  }
  if (verdict.isFreeTier) {
    parts.push(
      verdict.freeRequestsRemaining !== null && verdict.freeRequestsLimit !== null
        ? `free tier — ${verdict.freeRequestsRemaining}/${verdict.freeRequestsLimit} free requests left today`
        : 'free tier — 20 requests/minute, 50/day on free models'
    );
  }
  return parts.join(' · ');
}
