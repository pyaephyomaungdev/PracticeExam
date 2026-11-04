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
 * Calls OpenRouter and returns the assistant text. Throws on unrecoverable failure with a message
 * that names the model, so the UI can show something actionable.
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

  let lastError = '';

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
        throw new Error(
          `Could not reach OpenRouter (${err instanceof Error ? err.message : 'network error'}).`
        );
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
      lastError = extractErrorMessage(body);
      const status = response.status;

      // Auth problems will not improve by retrying.
      if (status === 401 || status === 403) {
        throw new Error(`OpenRouter rejected your API key (${status}). Check the key in Settings.`);
      }

      if (isParameterRejection(status, body)) {
        // Drop max_tokens first if that is what it complained about, then relax the contract.
        if (isMaxTokensRejection(body) && budget !== tokenBudgets[tokenBudgets.length - 1]) {
          continue;
        }
        break; // move to the next (looser) contract level
      }

      // Rate limits and transient server errors: one short retry, then give up.
      if (status === 429 || (status >= 502 && status <= 504)) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      throw new Error(`OpenRouter error (${status}): ${lastError}`);
    }
  }

  throw new Error(
    `No provider could serve "${req.model}" for this request. ${lastError || 'Try another model.'}`
  );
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
