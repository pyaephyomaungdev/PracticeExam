import { describe, it, expect } from 'vitest';
import {
  assertPublicHttpUrl,
  checkRateLimit,
  consumeRateLimit,
  getClientKey,
  HttpError,
  isModelAllowed,
  isOriginAllowed,
  modelNotAllowedMessage,
  parseAllowedModels,
  parseCspReports,
  RATE_LIMIT_PURGE_THRESHOLD,
  sanitizeGenerateRequest,
  type RateLimitRecord
} from './guards';
import { buildOpenRouterDeferredTools } from './orchestrator';
import { DEFAULT_ALLOWED_MODELS } from '../index';

function check(url: string) {
  return () => assertPublicHttpUrl(new URL(url));
}

describe('assertPublicHttpUrl', () => {
  it.each([
    'https://example.com/',
    'http://example.com/page?x=1',
    'https://en.wikipedia.org/wiki/Quadratic_equation',
    'https://example.com:443/path',
    'http://example.com:80/',
    'https://8.8.8.8/',
    'https://[2606:4700:4700::1111]/',
    'https://sub.domain.example.co.uk/a/b'
  ])('allows %s', (url) => {
    expect(check(url)).not.toThrow();
  });

  it.each([
    'http://localhost/',
    'http://localhost:80/',
    'http://foo.localhost/',
    'http://127.0.0.1/',
    'http://127.1/',
    'http://0.0.0.0/',
    'http://10.0.0.5/',
    'http://100.64.0.1/',
    'http://172.16.0.1/',
    'http://172.31.255.255/',
    'http://192.168.1.1/',
    'http://192.0.0.8/',
    'http://198.18.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://224.0.0.1/',
    'http://255.255.255.255/',
    'http://[::1]/',
    'http://[::]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
    'http://[ff02::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://[::ffff:169.254.169.254]/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://017700000001/',
    'http://intranet.local/',
    'http://printer.lan/',
    'http://service.internal/',
    'http://router.home.arpa/',
    'http://wiki.corp/',
    'http://hr.intranet/',
    'http://myserver/',
    'http://localhost./',
    'http://user:pw@example.com/',
    'http://user@example.com/',
    'ftp://example.com/',
    'file:///etc/passwd',
    'https://example.com:8080/',
    'http://example.com:22/'
  ])('blocks %s', (url) => {
    expect(check(url)).toThrow(HttpError);
  });

  it('throws HttpError with status 400', () => {
    try {
      check('http://127.0.0.1/')();
      throw new Error('expected to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(400);
    }
  });

  it('still allows public IPv4-mapped IPv6 addresses', () => {
    expect(check('http://[::ffff:8.8.8.8]/')).not.toThrow();
  });
});

describe('model allowlist', () => {
  const defaults = ['google/gemini-2.5-flash', 'deepseek/deepseek-chat'];

  it('uses defaults when env is empty or missing', () => {
    expect(parseAllowedModels(undefined, defaults)).toEqual(new Set(defaults));
    expect(parseAllowedModels('', defaults)).toEqual(new Set(defaults));
    expect(parseAllowedModels(' , ', defaults)).toEqual(new Set(defaults));
  });

  it('parses and trims a comma separated env value', () => {
    expect(parseAllowedModels(' a/b , c/d ,', defaults)).toEqual(new Set(['a/b', 'c/d']));
  });

  it('checks membership and builds the error message', () => {
    const allowed = new Set(defaults);
    expect(isModelAllowed('google/gemini-2.5-flash', allowed)).toBe(true);
    expect(isModelAllowed('openai/gpt-4o', allowed)).toBe(false);
    expect(modelNotAllowedMessage(allowed)).toBe(
      'This model needs your own OpenRouter key. Models available with the shared key: google/gemini-2.5-flash, deepseek/deepseek-chat, or any free model (IDs ending in ":free").'
    );
  });

  it('always allows free endpoints, which cost the shared key nothing', () => {
    const allowed = new Set(defaults);
    // Suffixed free variants are the common case; the router endpoint is the one with no suffix.
    expect(isModelAllowed('google/gemma-4-31b-it:free', allowed)).toBe(true);
    expect(isModelAllowed('openrouter/free', allowed)).toBe(true);
    // A paid model is still refused, which is the whole point of the allowlist.
    expect(isModelAllowed('anthropic/claude-haiku-5.5', allowed)).toBe(false);
  });
});

describe('DEFAULT_ALLOWED_MODELS union (single-source allowlist)', () => {
  it('is the single non-empty source the dev fallback derives from', () => {
    // The owner committed a 5-model list as the canonical shared-key default; the wrangler
    // var remains a deploy-time override on top of it.
    expect(DEFAULT_ALLOWED_MODELS.length).toBeGreaterThan(0);
    expect(DEFAULT_ALLOWED_MODELS).toContain('google/gemini-2.5-flash');
  });
});

describe('rate limiting', () => {
  it('consumeRateLimit allows up to max then blocks until the window resets', () => {
    const store = new Map<string, RateLimitRecord>();
    expect(consumeRateLimit(store, 'k', 2, 1000, 0).allowed).toBe(true);
    expect(consumeRateLimit(store, 'k', 2, 1000, 10).allowed).toBe(true);
    const blocked = consumeRateLimit(store, 'k', 2, 1000, 500);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(1);
    expect(consumeRateLimit(store, 'k', 2, 1000, 1000).allowed).toBe(true);
  });

  it('keeps separate counters per key', () => {
    const store = new Map<string, RateLimitRecord>();
    expect(consumeRateLimit(store, 'a', 1, 1000, 0).allowed).toBe(true);
    expect(consumeRateLimit(store, 'b', 1, 1000, 0).allowed).toBe(true);
    expect(consumeRateLimit(store, 'a', 1, 1000, 1).allowed).toBe(false);
  });

  it('purges expired entries once the store grows past the threshold', () => {
    const store = new Map<string, RateLimitRecord>();
    for (let i = 0; i <= RATE_LIMIT_PURGE_THRESHOLD; i++) {
      store.set(`old-${i}`, { count: 1, resetAt: 100 });
    }
    store.set('live', { count: 1, resetAt: 10_000 });
    consumeRateLimit(store, 'new', 5, 1000, 5000);
    expect(store.has('old-0')).toBe(false);
    expect(store.has('live')).toBe(true);
    expect(store.has('new')).toBe(true);
    expect(store.size).toBe(2);
  });

  const ctx = (headers: Record<string, string>, env?: object) => ({
    req: { header: (name: string) => headers[name] },
    env
  });

  it('derives the client key from CF-Connecting-IP and ignores spoofable X-Forwarded-For', () => {
    expect(getClientKey(ctx({ 'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-For': '5.6.7.8' }))).toBe(
      '1.2.3.4'
    );
    expect(getClientKey(ctx({ 'X-Forwarded-For': '5.6.7.8, 9.9.9.9' }))).toBe('local');
    expect(getClientKey(ctx({ 'X-Forwarded-For': '5.6.7.8' }))).toBe('local');
    expect(getClientKey(ctx({}))).toBe('local');
    expect(getClientKey(ctx({ 'CF-Connecting-IP': '   ' }))).toBe('local');
  });

  it('caps the CF-Connecting-IP client key at 64 characters', () => {
    expect(getClientKey(ctx({ 'CF-Connecting-IP': 'a'.repeat(80) }))).toHaveLength(64);
    expect(getClientKey(ctx({ 'CF-Connecting-IP': `  ${'b'.repeat(80)}  ` }))).toHaveLength(64);
  });

  it('checkRateLimit (in-memory) returns a 429 with Retry-After once over the limit', async () => {
    const c = ctx({ 'CF-Connecting-IP': '203.0.113.7' });
    const opts = { max: 2, windowMs: 60_000 };
    expect(await checkRateLimit(c, 'test-memory', opts)).toBeNull();
    expect(await checkRateLimit(c, 'test-memory', opts)).toBeNull();
    const res = await checkRateLimit(c, 'test-memory', opts, 'custom message');
    expect(res).not.toBeNull();
    expect(res!.status).toBe(429);
    expect(Number(res!.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await res!.json()).toEqual({ error: 'custom message' });
  });

  it('checkRateLimit is skipped when shared is false', async () => {
    const c = ctx({ 'CF-Connecting-IP': '203.0.113.8' });
    for (let i = 0; i < 5; i++) {
      expect(
        await checkRateLimit(c, 'test-skip', { max: 1, windowMs: 60_000, shared: false })
      ).toBeNull();
    }
  });

  it('checkRateLimit uses the RATE_LIMITER binding when present', async () => {
    const keys: string[] = [];
    const env = {
      RATE_LIMITER: {
        limit: async ({ key }: { key: string }) => {
          keys.push(key);
          return { success: keys.length <= 1 };
        }
      }
    };
    const c = ctx({ 'CF-Connecting-IP': '203.0.113.9' }, env);
    expect(await checkRateLimit(c, 'bound', { max: 100, windowMs: 60_000 })).toBeNull();
    const res = await checkRateLimit(c, 'bound', { max: 100, windowMs: 60_000 });
    expect(res?.status).toBe(429);
    expect(keys).toEqual(['bound:203.0.113.9', 'bound:203.0.113.9']);
  });

  it('the in-memory hourly caps bind even when the RATE_LIMITER binding passes (plan 016 layering)', async () => {
    const env = {
      RATE_LIMITER: {
        limit: async (_opts: { key: string }) => ({ success: true })
      }
    };
    const c = ctx({ 'CF-Connecting-IP': '203.0.113.10' }, env);
    const opts = { max: 2, windowMs: 60_000 };
    // Binding is a no-op pass; the bucket cap (2/hour) must still reject call 3.
    expect(await checkRateLimit(c, 'layered', opts)).toBeNull();
    expect(await checkRateLimit(c, 'layered', opts)).toBeNull();
    const res = await checkRateLimit(c, 'layered', opts);
    expect(res).not.toBeNull();
    expect(res!.status).toBe(429);
  });
});

describe('isOriginAllowed', () => {
  const reqUrl = 'https://practiceexam.pages.dev/api/models';

  it('allows requests without an Origin header', () => {
    expect(isOriginAllowed(undefined, reqUrl)).toBe(true);
  });

  it('allows same-host, localhost, and private LAN Wi-Fi origins', () => {
    expect(isOriginAllowed('https://practiceexam.pages.dev', reqUrl)).toBe(true);
    expect(isOriginAllowed('http://localhost:5173', reqUrl)).toBe(true);
    expect(isOriginAllowed('http://127.0.0.1:3000', reqUrl)).toBe(true);
    expect(isOriginAllowed('http://192.168.1.42:5173', reqUrl)).toBe(true);
    expect(isOriginAllowed('http://10.0.0.15:5173', reqUrl)).toBe(true);
    expect(isOriginAllowed('http://macbook.local:5173', reqUrl)).toBe(true);
  });

  it('rejects other origins unless listed in ALLOWED_ORIGINS', () => {
    expect(isOriginAllowed('https://evil.example', reqUrl)).toBe(false);
    expect(isOriginAllowed('not a url', reqUrl)).toBe(false);
    expect(
      isOriginAllowed(
        'https://app.example.com',
        reqUrl,
        'https://app.example.com, https://b.example'
      )
    ).toBe(true);
  });
});

describe('sanitizeGenerateRequest', () => {
  const base = {
    chunkText: 'notes',
    questionTypes: ['mcq_single'],
    count: 10,
    difficulty: 'mixed',
    outputLanguage: 'en'
  };

  function status(fn: () => unknown): number | undefined {
    try {
      fn();
    } catch (err) {
      return (err as HttpError).status;
    }
    return undefined;
  }

  it('accepts a normal request and applies defaults', () => {
    const out = sanitizeGenerateRequest(base);
    expect(out.chunkText).toBe('notes');
    expect(out.count).toBe(10);
    expect(out.images).toEqual([]);
  });

  it('rejects oversize or malformed chunkText', () => {
    expect(status(() => sanitizeGenerateRequest({ ...base, chunkText: 'x'.repeat(60_001) }))).toBe(
      413
    );
    expect(status(() => sanitizeGenerateRequest({ ...base, chunkText: 42 }))).toBe(400);
    expect(
      status(() => sanitizeGenerateRequest({ ...base, chunkText: 'x'.repeat(60_000) }))
    ).toBeUndefined();
  });

  it('filters question types and clamps count', () => {
    expect(
      sanitizeGenerateRequest({ ...base, questionTypes: ['mcq_single', 'bogus', 7] }).questionTypes
    ).toEqual(['mcq_single']);
    expect(sanitizeGenerateRequest({ ...base, questionTypes: ['bogus'] }).questionTypes).toEqual(
      []
    );
    expect(sanitizeGenerateRequest({ ...base, count: 999 }).count).toBe(35);
    expect(sanitizeGenerateRequest({ ...base, count: -4 }).count).toBe(1);
    expect(sanitizeGenerateRequest({ ...base, count: 7.9 }).count).toBe(7);
  });

  it('validates difficulty and outputLanguage', () => {
    expect(status(() => sanitizeGenerateRequest({ ...base, difficulty: 'hard' }))).toBe(400);
    expect(status(() => sanitizeGenerateRequest({ ...base, outputLanguage: 'fr' }))).toBe(400);
  });

  it('drops invalid languages and caps the list', () => {
    const languages = [
      { code: 'my', name: 'Burmese' },
      { code: 'ZZZZ', name: 'Bad code' },
      { code: 'fr', name: 'x'.repeat(61) },
      { code: 'zh-Hans', name: 'Chinese' }
    ];
    expect(sanitizeGenerateRequest({ ...base, languages }).languages).toEqual([
      { code: 'my', name: 'Burmese' },
      { code: 'zh-Hans', name: 'Chinese' }
    ]);
    const many = Array.from({ length: 30 }, () => ({ code: 'de', name: 'German' }));
    expect(sanitizeGenerateRequest({ ...base, languages: many }).languages).toHaveLength(20);
  });

  it('limits past exam sources to http(s) and 12 entries', () => {
    const pastExamSources = [
      { title: 'ok', url: 'https://a.example/x', snippet: 's'.repeat(900) },
      { title: 'bad', url: 'javascript:alert(1)' },
      ...Array.from({ length: 20 }, (_, i) => ({ title: `t${i}`, url: `https://b.example/${i}` }))
    ];
    const out = sanitizeGenerateRequest({ ...base, pastExamSources }).pastExamSources!;
    expect(out.length).toBeLessThanOrEqual(12);
    expect(out[0].snippet).toHaveLength(600);
    expect(out.some((s) => s.url.startsWith('javascript:'))).toBe(false);
    expect(
      status(() => sanitizeGenerateRequest({ ...base, pastExamDigest: 'd'.repeat(8001) }))
    ).toBe(413);
    expect(status(() => sanitizeGenerateRequest({ ...base, subjectTitle: 't'.repeat(201) }))).toBe(
      413
    );
  });

  it('validates images', () => {
    const ok = { name: 'a.png', dataUrl: 'data:image/png;base64,AAAA' };
    expect(sanitizeGenerateRequest({ ...base, images: [ok, ok, ok, ok] }).images).toHaveLength(3);
    expect(
      status(() =>
        sanitizeGenerateRequest({
          ...base,
          images: [{ name: 'x', dataUrl: 'data:text/html;base64,AAAA' }]
        })
      )
    ).toBe(400);
    expect(
      status(() =>
        sanitizeGenerateRequest({
          ...base,
          images: [{ name: 'big', dataUrl: `data:image/png;base64,${'A'.repeat(6_000_000)}` }]
        })
      )
    ).toBe(413);
  });

  it('filters and preserves valid enabledTools including new socratic, math, distractor, code, and unit tools', () => {
    const out = sanitizeGenerateRequest({
      ...base,
      enabledTools: [
        'web_search',
        'socratic_hint_ladder',
        'math_symbolic_solver',
        'distractor_trap_analyzer',
        'code_runner_sandbox',
        'unit_dimension_checker',
        'anki_deck_exporter',
        'invalid_nonexistent_tool' as any
      ]
    });
    expect(out.enabledTools).toEqual([
      'web_search',
      'socratic_hint_ladder',
      'math_symbolic_solver',
      'distractor_trap_analyzer',
      'code_runner_sandbox',
      'unit_dimension_checker',
      'anki_deck_exporter'
    ]);
  });
});

describe('buildOpenRouterDeferredTools', () => {
  it('never emits openrouter:tool_search, which Chat Completions rejects with a 400', () => {
    const tools = buildOpenRouterDeferredTools(
      new Set(['web_search', 'youtube_transcribe', 'url_webpage_reader'])
    );
    expect(tools.some((t) => t.type === 'openrouter:tool_search')).toBe(false);
  });

  it('emits plain function tools in the nested Chat Completions shape', () => {
    const tools = buildOpenRouterDeferredTools(
      new Set(['web_search', 'youtube_transcribe', 'url_webpage_reader'])
    );
    expect(tools.length).toBe(3);

    for (const tool of tools) {
      expect(tool.type).toBe('function');
      // `defer_loading` without a reveal-capable tool is rejected outright.
      expect(tool.defer_loading).toBeUndefined();
      expect(tool.function).toBeDefined();
      expect(tool.function.name).toMatch(/^(web_search|youtube_transcribe|url_webpage_reader)$/);
      expect(tool.function.description).toBeTruthy();
      expect(tool.function.parameters).toBeDefined();
    }
  });

  it('dynamically attaches math and code sandboxes when active', () => {
    const tools = buildOpenRouterDeferredTools(
      new Set(['math_symbolic_solver', 'code_runner_sandbox'])
    );
    const toolNames = tools.map((t) => t.function.name);
    expect(toolNames).toContain('math_symbolic_solver');
    expect(toolNames).toContain('code_runner_sandbox');
    expect(toolNames).not.toContain('web_search');
  });
});

describe('parseCspReports', () => {
  it('reads the legacy report-uri format and keeps only origin, directive and path', () => {
    const raw = JSON.stringify({
      'csp-report': {
        'document-uri': 'https://exam.example/banks/b1?room=K7M4P9#x',
        'violated-directive': 'script-src-elem',
        'effective-directive': 'script-src-elem',
        'blocked-uri': 'https://cdn.example.net/lib.js?token=secret',
        'script-sample': 'alert(document.cookie)',
        disposition: 'report'
      }
    });
    expect(parseCspReports(raw)).toEqual([
      {
        directive: 'script-src-elem',
        blocked: 'https://cdn.example.net',
        page: '/banks/b1',
        disposition: 'report'
      }
    ]);
    expect(JSON.stringify(parseCspReports(raw))).not.toMatch(/secret|K7M4P9|cookie/);
  });

  it('reads Reporting API batches, keeps keywords, skips other report types and caps at 10', () => {
    const one = {
      type: 'csp-violation',
      body: {
        documentURL: 'https://exam.example/app',
        effectiveDirective: 'worker-src',
        blockedURL: 'blob',
        disposition: 'report'
      }
    };
    const batch = [{ type: 'deprecation', body: {} }, ...Array.from({ length: 12 }, () => one)];
    const parsed = parseCspReports(JSON.stringify(batch));
    expect(parsed).toHaveLength(10);
    expect(parsed[0]).toEqual({
      directive: 'worker-src',
      blocked: 'blob',
      page: '/app',
      disposition: 'report'
    });
  });

  it('returns nothing for malformed or unrelated bodies', () => {
    expect(parseCspReports('not json')).toEqual([]);
    expect(parseCspReports('{"hello":1}')).toEqual([]);
    expect(parseCspReports('null')).toEqual([]);
  });
});
