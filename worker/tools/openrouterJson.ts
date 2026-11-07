/**
 * One resilient OpenRouter chat call for the features that need JSON back.
 *
 * Why this exists: `provider: { require_parameters: true }` tells OpenRouter to route only to
 * providers that accept *every* parameter in the request. Free and small models frequently do not
 * support `response_format` or usage accounting, so the request fails outright with
 * HTTP 404 "No endpoints found that can handle the requested parameters" — even though the model
 * itself would have answered happily.
 *
 * The call therefore degrades step by step, keeping the strongest contract that actually works:
 *   1. json_object + require_parameters  (strictest: real JSON guarantee)
 *   2. json_object, no require_parameters (routing allowed to loosen)
 *   3. no response_format                 (rely on the prompt + our JSON salvage parser)
 *
 * A `max_tokens` rejection also drops the limit, because some providers cap it much lower.
 */

import { HttpError } from './guards';

export type OpenRouterStrictness = 'strict' | 'no_require' | 'no_format';

/**
 * The contract level that last worked for a model, per isolate.
 *
 * Free models are the ones that need the ladder at all, and they are also the ones with a 50/day
 * request cap — so remembering the answer is what makes a multi-step free-tier run possible.
 */
const KNOWN_JSON_CONTRACTS = new Map<string, { strictness: OpenRouterStrictness }>();

/** Exposed for tests: forget what was learned about a model. */
export function resetJsonContracts(model?: string): void {
  if (model === undefined) KNOWN_JSON_CONTRACTS.clear();
  else KNOWN_JSON_CONTRACTS.delete(model);
}

export interface OpenRouterJsonRequest {
  apiKey: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  /** Shown in the OpenRouter dashboard so spend can be attributed. */
  appTitle: string;
}

export interface OpenRouterJsonResult {
  content: string;
  modelUsed: string;
  costUsd: number;
  /** Which contract level succeeded — useful for logging and for telling the user why. */
  strictness: OpenRouterStrictness;
  /** True when the request had to be relaxed at all. */
  degraded: boolean;
}

/** Detects the "this model/provider cannot accept those parameters" family of failures. */
export function isParameterRejection(status: number, body: string): boolean {
  if (status === 404) return true;
  if (status !== 400) return false;
  const lower = body.toLowerCase();
  return (
    lower.includes('no endpoints found') ||
    lower.includes('requested parameters') ||
    lower.includes('response_format') ||
    lower.includes('max_tokens') ||
    lower.includes('unsupported parameter') ||
    lower.includes('not supported')
  );
}

/** Detects a max_tokens-specific complaint so we can retry with a lower budget. */
export function isMaxTokensRejection(body: string): boolean {
  return /max_tokens/i.test(body);
}

/* -------------------------------------------------------------------------- */
/* Upstream failures                                                          */
/* -------------------------------------------------------------------------- */

/** Whose OpenRouter key a request ran on: the student's own or the operator's shared key. */
export type OpenRouterKeySource = 'own' | 'shared';

const SHARED_KEY_UNAVAILABLE =
  'The shared AI key is unavailable right now. Add your own OpenRouter key in Settings to keep going.';

/**
 * Fixed wording for statuses that mean the same thing on every route. Key failures assume the
 * student's own key; see `OpenRouterError.forKeySource`.
 */
const UPSTREAM_COPY: Record<number, { status: number; message: string }> = {
  429: { status: 429, message: 'The AI service is busy — wait a moment and try again.' },
  401: { status: 401, message: 'Your OpenRouter key was rejected — check it in Settings.' },
  403: { status: 401, message: 'Your OpenRouter key was rejected — check it in Settings.' },
  402: { status: 402, message: 'Your OpenRouter account is out of credits.' },
  // Also stands for a timeout or network failure, which has no upstream status.
  504: { status: 504, message: 'The AI service did not respond in time. Try again in a moment.' }
};

/** 401/403: the key was rejected. 402: the account behind it is out of credits. */
function isKeyFailure(upstreamStatus: number): boolean {
  return upstreamStatus === 401 || upstreamStatus === 402 || upstreamStatus === 403;
}

/**
 * A failed OpenRouter call, worded for the student. The provider's response body never goes into
 * the message: it can carry routing metadata and raw upstream text.
 *
 * `status` and `message` assume the student's own key. On the shared key a key failure is the
 * operator's problem, so routes that used it re-map with `forKeySource('shared')`.
 */
export class OpenRouterError extends HttpError {
  readonly upstreamStatus: number;
  /** Upstream `Retry-After`, passed on to the client with a 429. */
  readonly retryAfter?: string;

  constructor(status: number, message: string, upstreamStatus: number, retryAfter?: string | null) {
    super(status, message);
    this.name = 'OpenRouterError';
    this.upstreamStatus = upstreamStatus;
    this.retryAfter = retryAfter || undefined;
  }

  forKeySource(keySource: OpenRouterKeySource): { status: number; message: string } {
    if (keySource === 'shared' && isKeyFailure(this.upstreamStatus)) {
      return { status: 503, message: SHARED_KEY_UNAVAILABLE };
    }
    return { status: this.status, message: this.message };
  }
}

/**
 * The error for a failed OpenRouter response. Statuses without fixed wording become a 502 that
 * names the upstream status, never the body.
 */
export function openRouterError(
  upstreamStatus: number,
  model: string,
  retryAfter?: string | null
): OpenRouterError {
  const { status, message } = UPSTREAM_COPY[upstreamStatus] ?? {
    status: 502,
    message: `The AI service could not complete the request for '${model}' (error ${upstreamStatus}). Try again, or pick another model.`
  };
  return new OpenRouterError(status, message, upstreamStatus, retryAfter);
}

/** Logs an upstream failure for the operator. This text must never reach the client. */
export function logUpstreamFailure(model: string, status: number, body: string): void {
  console.warn(`OpenRouter ${status} for '${model}': ${extractErrorMessage(body)}`);
}

function buildPayload(
  req: OpenRouterJsonRequest,
  strictness: OpenRouterStrictness,
  maxTokens: number
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    model: req.model,
    messages: [
      { role: 'system', content: req.systemPrompt },
      { role: 'user', content: req.userPrompt }
    ],
    temperature: req.temperature ?? 0.4,
    max_tokens: maxTokens,
    usage: { include: true }
  };

  if (strictness !== 'no_format') {
    payload.response_format = { type: 'json_object' };
  }
  if (strictness === 'strict') {
    payload.provider = { require_parameters: true };
  }
  return payload;
}

/**
 * Calls OpenRouter and returns the assistant text. Throws an `OpenRouterError` on unrecoverable
 * failure; its message is safe to show the student.
 */
export async function callOpenRouterJson(
  req: OpenRouterJsonRequest
): Promise<OpenRouterJsonResult> {
  const ladder: OpenRouterStrictness[] = ['strict', 'no_require', 'no_format'];
  // Start at the requested budget, then halve it if the provider rejects the size.
  const tokenBudgets = Array.from(
    new Set([req.maxTokens ?? 8000, Math.floor((req.maxTokens ?? 8000) / 2), 4096])
  ).filter((n) => n >= 1024);

  /**
   * Start where this model last succeeded.
   *
   * Re-running the whole ladder on every call spends the free tier's 50 daily requests on
   * rediscovering the same facts (translation, forge and titles each call this). The first call
   * still negotiates; later ones go straight to the contract that worked.
   */
  const known = KNOWN_JSON_CONTRACTS.get(req.model);
  const effectiveLadder = known ? ladder.slice(ladder.indexOf(known.strictness)) : ladder;

  let lastBody = '';
  let lastStatus = 0;
  let lastRetryAfter: string | null = null;
  let retriedTransient = false;

  for (const strictness of effectiveLadder) {
    for (const budget of tokenBudgets) {
      let response: Response;
      try {
        response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${req.apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://practiceexam.pages.dev',
            'X-Title': req.appTitle
          },
          body: JSON.stringify(buildPayload(req, strictness, budget)),
          signal: AbortSignal.timeout(120_000)
        });
      } catch (err) {
        console.warn(`OpenRouter request for '${req.model}' failed:`, err);
        throw openRouterError(504, req.model);
      }

      if (response.ok) {
        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          model?: string;
          usage?: { cost?: number };
        };
        KNOWN_JSON_CONTRACTS.set(req.model, { strictness });
        return {
          content: data.choices?.[0]?.message?.content ?? '',
          modelUsed: data.model || req.model,
          costUsd: Number(data.usage?.cost) || 0,
          strictness,
          degraded: strictness !== 'strict'
        };
      }

      const body = await response.text();
      const status = response.status;
      lastBody = body;
      lastStatus = status;
      lastRetryAfter = response.headers.get('Retry-After');

      // Key and credit problems will not improve by retrying.
      if (isKeyFailure(status)) {
        logUpstreamFailure(req.model, status, body);
        throw openRouterError(status, req.model);
      }

      if (isParameterRejection(status, body)) {
        // Drop max_tokens first if that is what it complained about, then relax the contract.
        if (isMaxTokensRejection(body) && budget !== tokenBudgets[tokenBudgets.length - 1]) {
          continue;
        }
        break; // move to the next (looser) contract level
      }

      // Rate limits and transient server errors: one short retry, then give up.
      if (isTransientStatus(status) && !retriedTransient) {
        retriedTransient = true;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      logUpstreamFailure(req.model, status, body);
      throw openRouterError(status, req.model, lastRetryAfter);
    }
  }

  logUpstreamFailure(req.model, lastStatus, lastBody);
  // The retry above can land on the last rung; a rate limit there is still a rate limit.
  if (isTransientStatus(lastStatus)) {
    throw openRouterError(lastStatus, req.model, lastRetryAfter);
  }
  throw new OpenRouterError(
    502,
    `No provider could serve "${req.model}" for this request. Try another model.`,
    lastStatus
  );
}

function isTransientStatus(status: number): boolean {
  return status === 429 || (status >= 502 && status <= 504);
}

function extractErrorMessage(body: string): string {
  const slice = body.slice(0, 400);
  try {
    const parsed = JSON.parse(body);
    return parsed?.error?.message || parsed?.error?.metadata?.raw || slice;
  } catch {
    return slice;
  }
}
