import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  callOpenRouterJson,
  isMaxTokensRejection,
  isParameterRejection,
  resetJsonContracts
} from './openrouterJson';

describe('isParameterRejection', () => {
  it('treats 404 as a parameter/routing rejection', () => {
    expect(isParameterRejection(404, '')).toBe(true);
  });

  it('recognises the exact OpenRouter message that broke free models', () => {
    expect(
      isParameterRejection(
        404,
        '{"error":{"message":"No endpoints found that can handle the requested parameters."}}'
      )
    ).toBe(true);
  });

  it('recognises 400s about response_format or max_tokens', () => {
    expect(isParameterRejection(400, 'response_format is not supported')).toBe(true);
    expect(isParameterRejection(400, 'unsupported parameter: max_tokens')).toBe(true);
    expect(isParameterRejection(400, 'No endpoints found')).toBe(true);
  });

  it('does not swallow unrelated 400s', () => {
    expect(isParameterRejection(400, 'context length exceeded')).toBe(false);
    expect(isParameterRejection(400, 'invalid message role')).toBe(false);
  });

  it('ignores non-400/404 statuses', () => {
    expect(isParameterRejection(429, 'max_tokens')).toBe(false);
    expect(isParameterRejection(500, 'max_tokens')).toBe(false);
  });
});

describe('isMaxTokensRejection', () => {
  it('matches max_tokens complaints', () => {
    expect(isMaxTokensRejection('max_tokens is too large')).toBe(true);
    expect(isMaxTokensRejection('MAX_TOKENS unsupported')).toBe(true);
  });

  it('ignores other errors', () => {
    expect(isMaxTokensRejection('no endpoints found')).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/* Ladder behaviour                                                           */
/* -------------------------------------------------------------------------- */

const okResponse = (content: string) =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
      model: 'test/model',
      usage: { cost: 0.001 }
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );

const errResponse = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });

describe('callOpenRouterJson degradation ladder', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('succeeds on the first try when the provider accepts everything', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await callOpenRouterJson({
      apiKey: 'k',
      model: 'm',
      systemPrompt: 's',
      userPrompt: 'u',
      appTitle: 'T'
    });

    expect(result.strictness).toBe('strict');
    expect(result.degraded).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(payload.provider).toEqual({ require_parameters: true });
    expect(payload.response_format).toEqual({ type: 'json_object' });
  });

  it('retries without require_parameters when the first attempt 404s', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        errResponse(404, 'No endpoints found that can handle the requested parameters.')
      )
      .mockResolvedValueOnce(okResponse('{"ok":true}'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await callOpenRouterJson({
      apiKey: 'k',
      model: 'free/model',
      systemPrompt: 's',
      userPrompt: 'u',
      appTitle: 'T'
    });

    expect(result.strictness).toBe('no_require');
    expect(result.degraded).toBe(true);
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(second.provider).toBeUndefined();
    // The JSON contract is still requested at this level.
    expect(second.response_format).toEqual({ type: 'json_object' });
  });

  it('drops response_format as the last resort', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errResponse(404, 'No endpoints found'))
      .mockResolvedValueOnce(errResponse(400, 'response_format is not supported'))
      .mockResolvedValueOnce(okResponse('text with json'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await callOpenRouterJson({
      apiKey: 'k',
      model: 'tiny/model',
      systemPrompt: 's',
      userPrompt: 'u',
      appTitle: 'T'
    });

    expect(result.strictness).toBe('no_format');
    const third = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(third.response_format).toBeUndefined();
    expect(third.provider).toBeUndefined();
  });

  it('does not retry on an invalid API key', async () => {
    const fetchMock = vi.fn().mockResolvedValue(errResponse(401, 'Invalid key'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      callOpenRouterJson({
        apiKey: 'bad',
        model: 'm',
        systemPrompt: 's',
        userPrompt: 'u',
        appTitle: 'T'
      })
    ).rejects.toThrow(/rejected your API key/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives a model-named error when every contract level fails', async () => {
    // Each attempt needs its own Response: a body can only be read once.
    const fetchMock = vi
      .fn()
      .mockImplementation(async () => errResponse(404, 'No endpoints found'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      callOpenRouterJson({
        apiKey: 'k',
        model: 'ghost/model',
        systemPrompt: 's',
        userPrompt: 'u',
        appTitle: 'T'
      })
    ).rejects.toThrow(/ghost\/model/);
  });

  it('reports the cost so callers can accumulate spend', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse('{}')));
    const result = await callOpenRouterJson({
      apiKey: 'k',
      model: 'm',
      systemPrompt: 's',
      userPrompt: 'u',
      appTitle: 'T'
    });
    expect(result.costUsd).toBeCloseTo(0.001);
  });
});

/**
 * Free-tier accounts get 50 requests/day, so re-negotiating the contract on every call is not a
 * minor inefficiency — it is what makes a multi-step free run run out of requests.
 */
describe('callOpenRouterJson contract memory', () => {
  beforeEach(() => {
    // The ladder tests above use the same model id; clear the per-isolate memory so this suite
    // starts from a clean slate instead of inheriting their result.
    resetJsonContracts();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetJsonContracts();
  });

  it('goes straight to the relaxed contract the model accepted last time', async () => {
    const first = vi
      .fn()
      .mockResolvedValueOnce(errResponse(404, 'No endpoints found'))
      .mockImplementationOnce(async () => okResponse('{"ok":true}'));
    vi.stubGlobal('fetch', first);

    const relaxed = await callOpenRouterJson({
      apiKey: 'k',
      model: 'free/model',
      systemPrompt: 's',
      userPrompt: 'u',
      appTitle: 'T'
    });
    expect(relaxed.strictness).toBe('no_require');
    expect(first).toHaveBeenCalledTimes(2);

    // Second call: the model is known to reject require_parameters, so no wasted 404.
    const second = vi.fn().mockResolvedValue(okResponse('{"ok":true}'));
    vi.stubGlobal('fetch', second);
    const again = await callOpenRouterJson({
      apiKey: 'k',
      model: 'free/model',
      systemPrompt: 's',
      userPrompt: 'u',
      appTitle: 'T'
    });

    expect(again.strictness).toBe('no_require');
    expect(second).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(second.mock.calls[0][1].body);
    expect(payload.provider).toBeUndefined();
  });

  it('keeps the memory per model, not global', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse('{}')));
    await callOpenRouterJson({
      apiKey: 'k',
      model: 'good/model',
      systemPrompt: 's',
      userPrompt: 'u',
      appTitle: 'T'
    });

    // A different model must still start strict; inheriting another model's relaxed contract
    // would silently give up JSON guarantees.
    const strictFetch = vi.fn().mockResolvedValue(okResponse('{}'));
    vi.stubGlobal('fetch', strictFetch);
    const result = await callOpenRouterJson({
      apiKey: 'k',
      model: 'other/model',
      systemPrompt: 's',
      userPrompt: 'u',
      appTitle: 'T'
    });
    expect(result.strictness).toBe('strict');
  });
});
