import { describe, expect, it, vi, afterEach } from 'vitest';
import { describeKeyCheck, looksLikeOpenRouterKey, verifyOpenRouterKey } from './apiKeyCheck';

/**
 * The settings screen stores whatever it is given, so this check is the only thing standing
 * between a typo and a saved-only-on-paper key. The cases below are the ones that actually
 * distinguish a usable key from an unusable one.
 */
const okKey = (data: Record<string, unknown>) =>
  new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });

const errKey = (status: number, message: string) =>
  new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('looksLikeOpenRouterKey', () => {
  it('accepts a well-formed key', () => {
    expect(looksLikeOpenRouterKey('sk-or-v1-abcdef0123456789abcdef')).toBe(true);
  });

  it('rejects obvious non-keys without a network call', () => {
    expect(looksLikeOpenRouterKey('')).toBe(false);
    expect(looksLikeOpenRouterKey('abc')).toBe(false);
    expect(looksLikeOpenRouterKey('sk-ant-api03-xxxxxxxxxxxxxxxx')).toBe(false);
  });

  it('ignores surrounding whitespace from a paste', () => {
    expect(looksLikeOpenRouterKey('  sk-or-v1-abcdef0123456789abcdef  ')).toBe(true);
  });
});

describe('verifyOpenRouterKey', () => {
  it('reports a working key with its credit state', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        okKey({
          label: 'Study key',
          limit_remaining: 3.42,
          is_free_tier: false
        })
      )
    );

    const verdict = await verifyOpenRouterKey('sk-or-v1-abcdef0123456789abcdef');
    expect(verdict.status).toBe('valid');
    if (verdict.status !== 'valid') throw new Error('expected valid');
    expect(verdict.label).toBe('Study key');
    expect(verdict.creditRemaining).toBeCloseTo(3.42);
    expect(verdict.isFreeTier).toBe(false);
  });

  it('reports the free-tier request allowance, which decides whether a bank can compile', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        okKey({
          is_free_tier: true,
          free_model_daily_requests: { used: 12, limit: 50, remaining: 38 }
        })
      )
    );

    const verdict = await verifyOpenRouterKey('sk-or-v1-abcdef0123456789abcdef');
    if (verdict.status !== 'valid') throw new Error('expected valid');
    expect(verdict.isFreeTier).toBe(true);
    expect(verdict.freeRequestsRemaining).toBe(38);
    expect(verdict.freeRequestsLimit).toBe(50);
  });

  it('rejects a revoked key with the reason, not a generic failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errKey(401, 'User not found.'))
    );
    const verdict = await verifyOpenRouterKey('sk-or-v1-abcdef0123456789abcdef');
    expect(verdict.status).toBe('invalid');
    if (verdict.status !== 'invalid') throw new Error('expected invalid');
    expect(verdict.message).toMatch(/revoked|copied incompletely/i);
  });

  it('separates "no credits" from "wrong key"', async () => {
    // A 401 for an empty balance means the key is right and the account needs topping up —
    // telling the student to re-enter the key would send them in circles.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errKey(401, 'Insufficient credits'))
    );
    const verdict = await verifyOpenRouterKey('sk-or-v1-abcdef0123456789abcdef');
    expect(verdict.status).toBe('valid');
    if (verdict.status !== 'valid') throw new Error('expected valid');
    expect(verdict.creditRemaining).toBe(0);
  });

  it('does not blame the key for a network failure', async () => {
    // Reporting offline as "invalid" makes the student replace a perfectly good key.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    const verdict = await verifyOpenRouterKey('sk-or-v1-abcdef0123456789abcdef');
    expect(verdict.status).toBe('unverified');
  });

  it('does not blame the key when the check itself is rate-limited', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => errKey(429, 'Rate limit exceeded'))
    );
    const verdict = await verifyOpenRouterKey('sk-or-v1-abcdef0123456789abcdef');
    expect(verdict.status).toBe('unverified');
  });

  it('rejects a malformed key before spending a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const verdict = await verifyOpenRouterKey('nonsense');
    expect(verdict.status).toBe('invalid');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('describeKeyCheck', () => {
  it('summarises a paid account with a balance', () => {
    expect(
      describeKeyCheck({
        status: 'valid',
        label: 'Mine',
        creditRemaining: 2.5,
        isFreeTier: false,
        freeRequestsRemaining: null,
        freeRequestsLimit: null
      })
    ).toBe('Account: Mine · $2.50 credit left');
  });

  it('spells out the remaining free requests when OpenRouter reports them', () => {
    expect(
      describeKeyCheck({
        status: 'valid',
        label: '',
        creditRemaining: null,
        isFreeTier: true,
        freeRequestsRemaining: 38,
        freeRequestsLimit: 50
      })
    ).toBe('free tier — 38/50 free requests left today');
  });

  it('falls back to the published free-tier limits', () => {
    expect(
      describeKeyCheck({
        status: 'valid',
        label: '',
        creditRemaining: null,
        isFreeTier: true,
        freeRequestsRemaining: null,
        freeRequestsLimit: null
      })
    ).toBe('free tier — 20 requests/minute, 50/day on free models');
  });
});
