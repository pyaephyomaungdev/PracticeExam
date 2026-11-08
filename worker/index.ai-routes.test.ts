/**
 * Route-level tests for the worker's AI endpoints (plan 011).
 *
 * Drives the real Hono app with runtime-free `app.request()` (the same harness as
 * `index.rooms.test.ts`), so guards, body limits, key rules, status codes and the SSE frame
 * shape are exercised exactly as the client sees them — while the network-touching functions
 * of the orchestrator/chat/forge modules are stubbed with `vi.mock`.
 *
 * Only the network functions are mocked. The pure helpers the routes depend on
 * (`sanitizeStudyChatRequest`, `sanitizeForgeRequest`, `normalizeOpenRouterModelId`, …) stay
 * real, so these tests also pin the guard ORDER (body → key → allowlist → rate limit).
 */

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { app, type Env } from './index';
import {
  runOrchestratedQuestionGeneration,
  runStandaloneTranslateEndpoint
} from './tools/orchestrator';
import { generateChatTitle, runStudyChat, streamStudyChat } from './tools/studyChat';
import { runStudyForge } from './tools/studyForge';
import { condenseLearnerMemory } from './tools/learnerMemory';
import {
  HttpError,
  MAX_CHAT_BODY_BYTES,
  MAX_GENERATE_BODY_BYTES,
  MAX_SMALL_BODY_BYTES
} from './tools/guards';

// The OpenRouter base URL is hardcoded inside these modules, so the fetch-performing
// functions are replaced; every other export is spread through unchanged.
vi.mock('./tools/orchestrator', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./tools/orchestrator')>()),
  runOrchestratedQuestionGeneration: vi.fn(),
  runStandaloneTranslateEndpoint: vi.fn()
}));

vi.mock('./tools/studyChat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./tools/studyChat')>()),
  runStudyChat: vi.fn(),
  streamStudyChat: vi.fn(),
  generateChatTitle: vi.fn()
}));

vi.mock('./tools/studyForge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./tools/studyForge')>()),
  runStudyForge: vi.fn()
}));

vi.mock('./tools/learnerMemory', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./tools/learnerMemory')>()),
  condenseLearnerMemory: vi.fn()
}));

const mockGenerate = vi.mocked(runOrchestratedQuestionGeneration);
const mockTranslate = vi.mocked(runStandaloneTranslateEndpoint);
const mockRunChat = vi.mocked(runStudyChat);
const mockStreamChat = vi.mocked(streamStudyChat);
const mockForge = vi.mocked(runStudyForge);
const mockTitle = vi.mocked(generateChatTitle);
const mockCondenseMemory = vi.mocked(condenseLearnerMemory);

const SHARED_ENV: Env = {
  OPENROUTER_API_KEY: 'sk-shared-proxy-key',
  ALLOWED_MODELS: 'google/gemini-2.5-flash,deepseek/deepseek-chat',
  ALLOWED_ORIGINS: 'https://study.example'
};
const CLIENT_KEY = 'sk-client-key';

/** Per-request unique client IP so each test gets its own in-memory rate-limit bucket. */
let ipSeq = 0;
const nextIp = () => `198.51.100.${++ipSeq}`;

function post(
  path: string,
  opts: { body?: unknown; headers?: Record<string, string>; env?: Env } = {}
): Promise<Response> {
  const body =
    typeof opts.body === 'string'
      ? opts.body
      : opts.body === undefined
        ? undefined
        : JSON.stringify(opts.body);
  return Promise.resolve(
    app.request(
      path,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': nextIp(),
          ...opts.headers
        },
        body
      },
      opts.env ?? SHARED_ENV
    )
  );
}

/** Builds a ReadableStream of `data: {...}` SSE frames, the unit `streamStudyChat` returns. */
const sseEncoder = new TextEncoder();
function sseStream(frames: Array<Record<string, unknown>>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(sseEncoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
      }
      controller.close();
    }
  });
}

/** Reads an SSE body once and parses it the same way StudyChatPanel.tsx does. */
async function readSse(
  res: Response
): Promise<{ raw: string; events: Array<Record<string, unknown>> }> {
  const raw = await res.text();
  const events: Array<Record<string, unknown>> = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const payload = trimmed.slice(5).trim();
    if (!payload) continue;
    events.push(JSON.parse(payload));
  }
  return { raw, events };
}

interface RouteFixture {
  path: string;
  /** Body cap enforced by `readJsonBody` for this route. */
  maxBytes: number;
  /** Whether the route checks `X-OpenRouter-Key` before it reads the body. */
  needsKey: boolean;
  validBody: Record<string, unknown>;
  oversizeBody: (huge: string) => Record<string, unknown>;
  handler: Mock;
}

const ROUTES: RouteFixture[] = [
  {
    path: '/api/generate-questions',
    maxBytes: MAX_GENERATE_BODY_BYTES,
    needsKey: false,
    validBody: { chunkText: 'Newton outlines his three laws of motion and universal gravitation.' },
    oversizeBody: (huge) => ({ chunkText: huge }),
    handler: mockGenerate
  },
  {
    path: '/api/translate-questions',
    maxBytes: MAX_SMALL_BODY_BYTES,
    needsKey: false,
    validBody: { items: [{ id: 'q1', questionText: 'What is 2 + 2?' }] },
    oversizeBody: (huge) => ({ items: [{ id: 'q1', questionText: huge }] }),
    handler: mockTranslate
  },
  {
    path: '/api/study-chat',
    maxBytes: MAX_CHAT_BODY_BYTES,
    needsKey: true,
    validBody: { messages: [{ role: 'user', content: 'Explain derivatives' }] },
    oversizeBody: (huge) => ({ messages: [{ role: 'user', content: huge }] }),
    handler: mockRunChat
  },
  {
    path: '/api/study-forge',
    maxBytes: MAX_GENERATE_BODY_BYTES,
    needsKey: true,
    validBody: {
      kind: 'flashcards',
      questions: [{ questionText: 'What is 2 + 2?', correctAnswer: '4' }]
    },
    oversizeBody: (huge) => ({ kind: 'flashcards', questions: [{ questionText: huge }] }),
    handler: mockForge
  },
  {
    path: '/api/study-chat/title',
    maxBytes: MAX_SMALL_BODY_BYTES,
    needsKey: true,
    validBody: { firstMessage: 'Explain derivatives' },
    oversizeBody: (huge) => ({ firstMessage: huge }),
    handler: mockTitle
  }
];

beforeEach(() => {
  vi.clearAllMocks();
  mockGenerate.mockResolvedValue({
    questions: [],
    formulaSheet: [],
    source: 'openrouter_shared_proxy',
    modelUsed: 'google/gemini-2.5-flash',
    requested: 25,
    shortfall: 0
  });
  mockTranslate.mockResolvedValue({
    translationsById: {},
    modelUsed: 'google/gemini-2.5-flash-lite',
    costUsd: 0,
    translationWarnings: []
  });
  mockRunChat.mockResolvedValue({
    reply: 'A derivative measures how a function changes.',
    modelUsed: 'google/gemini-2.5-flash',
    costUsd: 0.01
  });
  mockTitle.mockResolvedValue({
    title: 'Derivative basics',
    modelUsed: 'google/gemini-2.5-flash',
    costUsd: 0.01
  });
  mockForge.mockResolvedValue({
    artifact: {
      kind: 'flashcards',
      title: 'Kinematics basics',
      cards: [{ front: 'v = u + at', back: 'First equation of motion' }]
    },
    modelUsed: 'google/gemini-2.5-flash',
    costUsd: 0.02
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('harness', () => {
  it('drives the app with app.request() and a plain env object (GET /api/models → 200)', async () => {
    // /api/models fetches OpenRouter directly; stub the network so the test is hermetic and
    // the fallback (curated models + shared-proxy flag) is what gets asserted.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network disabled in tests');
      })
    );
    const res = await app.request('/api/models', {}, SHARED_ENV);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { models: unknown[]; sharedProxyConfigured: boolean };
    expect(Array.isArray(body.models)).toBe(true);
    expect(body.sharedProxyConfigured).toBe(true);
  });
});

describe('origin guard (middleware, all AI routes)', () => {
  it.each(ROUTES)(
    'rejects a disallowed Origin on $path with 403 before the handler runs',
    async (route) => {
      const res = await post(route.path, {
        body: route.validBody,
        headers: { Origin: 'https://evil.example' }
      });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'Origin not allowed' });
      expect(route.handler).not.toHaveBeenCalled();
    }
  );

  it('lets a same-origin request through and echoes the Origin in CORS headers', async () => {
    // app.request() resolves relative paths against http://localhost, so this is same-origin.
    const res = await post('/api/generate-questions', {
      body: { model: 'google/gemini-2.5-flash' },
      headers: { Origin: 'http://localhost' }
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost');
    expect(res.headers.get('Vary')).toContain('Origin');
  });

  it('honors ALLOWED_ORIGINS from env for cross-origin requests', async () => {
    const res = await post('/api/generate-questions', {
      body: { model: 'google/gemini-2.5-flash' },
      headers: { Origin: 'https://study.example' }
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://study.example');
  });
});

describe('body size limits (413)', () => {
  it.each(ROUTES)('rejects a body over the $path limit with 413', async (route) => {
    const huge = 'x'.repeat(route.maxBytes + 1000);
    const res = await post(route.path, {
      body: JSON.stringify(route.oversizeBody(huge)),
      headers: route.needsKey ? { 'X-OpenRouter-Key': CLIENT_KEY } : {}
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'Request body is too large.' });
    expect(route.handler).not.toHaveBeenCalled();
  });
});

describe('body validation (400)', () => {
  it.each(ROUTES)(
    'rejects a non-JSON body on $path with 400 and an { error } shape',
    async (route) => {
      const res = await post(route.path, {
        body: 'this is not json',
        headers: route.needsKey ? { 'X-OpenRouter-Key': CLIENT_KEY } : {}
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: unknown };
      expect(typeof body.error).toBe('string');
      expect(body.error).toContain('valid JSON');
      expect(route.handler).not.toHaveBeenCalled();
    }
  );

  it('rejects a missing body on /api/generate-questions with 400', async () => {
    const res = await post('/api/generate-questions');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Request body must be valid JSON.' });
  });

  it('rejects a JSON array body on /api/translate-questions with 400', async () => {
    const res = await post('/api/translate-questions', { body: '[]' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Request body must be a JSON object.' });
  });
});

describe('key rules: shared key vs X-OpenRouter-Key', () => {
  it('enforces the shared-key allowlist on /api/generate-questions with a 400 + allowlist message', async () => {
    const res = await post('/api/generate-questions', {
      body: { model: 'anthropic/claude-3.5-sonnet' }
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error:
        'This model needs your own OpenRouter key. Models available with the shared key: google/gemini-2.5-flash, deepseek/deepseek-chat, or any free model (IDs ending in ":free").'
    });
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('routes allowed shared-key generation to the orchestrator with the env key', async () => {
    const res = await post('/api/generate-questions', {
      body: { model: 'google/gemini-2.5-flash', count: 5 }
    });
    expect(res.status).toBe(200);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    const call = mockGenerate.mock.calls[0][0];
    expect(call.activeKey).toBe('sk-shared-proxy-key');
    expect(call.userKey).toBeUndefined();
    expect(call.chosenModel).toBe('google/gemini-2.5-flash');
  });

  it('forwards a client key on /api/generate-questions and skips the allowlist for any model', async () => {
    const res = await post('/api/generate-questions', {
      body: { model: 'anthropic/claude-3.5-sonnet' },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY }
    });
    expect(res.status).toBe(200);
    const call = mockGenerate.mock.calls[0][0];
    expect(call.activeKey).toBe(CLIENT_KEY);
    expect(call.userKey).toBe(CLIENT_KEY);
    expect(call.chosenModel).toBe('anthropic/claude-3.5-sonnet');
  });

  it('refuses translation without a client key even when the shared key is configured', async () => {
    const res = await post('/api/translate-questions', {
      body: { items: [{ id: 'q1', questionText: 'What is 2 + 2?' }] }
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Translation requires your own OpenRouter API key');
    expect(body.error).toContain('The shared key is not used for translation');
    expect(mockTranslate).not.toHaveBeenCalled();
  });

  it('forwards the client key to the translation endpoint', async () => {
    const res = await post('/api/translate-questions', {
      body: { items: [{ id: 'q1', questionText: 'What is 2 + 2?' }], targetLanguageCode: 'my' },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY }
    });
    expect(res.status).toBe(200);
    expect(mockTranslate).toHaveBeenCalledTimes(1);
    const call = mockTranslate.mock.calls[0][0];
    expect(call.ownKey).toBe(CLIENT_KEY);
    expect(call.body.items[0]?.id).toBe('q1');
    expect(call.body.targetLanguageCode).toBe('my');
  });

  it('refuses study chat without a client key even when the shared key is configured', async () => {
    const res = await post('/api/study-chat', {
      body: { messages: [{ role: 'user', content: 'Explain derivatives' }] }
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Tutor Q needs your own OpenRouter API key');
    expect(body.error).toContain('The shared key is not used for Tutor Q');
    expect(mockRunChat).not.toHaveBeenCalled();
    expect(mockStreamChat).not.toHaveBeenCalled();
  });

  it('forwards the client key to the non-streaming chat handler', async () => {
    const res = await post('/api/study-chat', {
      body: { messages: [{ role: 'user', content: 'Explain derivatives' }] },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY }
    });
    expect(res.status).toBe(200);
    expect(mockStreamChat).not.toHaveBeenCalled();
    const call = mockRunChat.mock.calls[0][0];
    expect(call.ownKey).toBe(CLIENT_KEY);
    expect(call.body.messages[0]?.content).toBe('Explain derivatives');
    expect(await res.json()).toEqual({
      reply: 'A derivative measures how a function changes.',
      modelUsed: 'google/gemini-2.5-flash',
      costUsd: 0.01
    });
  });

  it('refuses study forge without a client key even when the shared key is configured', async () => {
    const res = await post('/api/study-forge', {
      body: { kind: 'flashcards', questions: [{ questionText: 'What is 2 + 2?' }] }
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain('Study Forge needs your own OpenRouter API key');
    expect(body.error).toContain('The shared key is not used for generation');
    expect(mockForge).not.toHaveBeenCalled();
  });

  it('forwards the client key to the forge handler', async () => {
    const res = await post('/api/study-forge', {
      body: {
        kind: 'flashcards',
        questions: [{ questionText: 'What is 2 + 2?', correctAnswer: '4' }]
      },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY }
    });
    expect(res.status).toBe(200);
    const call = mockForge.mock.calls[0][0];
    expect(call.ownKey).toBe(CLIENT_KEY);
    expect(call.req.kind).toBe('flashcards');
    expect(call.req.questions[0]?.questionText).toBe('What is 2 + 2?');
  });

  it('refuses chat titles without a client key even when the shared key is configured', async () => {
    const res = await post('/api/study-chat/title', {
      body: { firstMessage: 'Explain derivatives' }
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'Naming a conversation needs your own OpenRouter API key.'
    });
    expect(mockTitle).not.toHaveBeenCalled();
  });

  it('forwards the client key and first message to the title handler', async () => {
    const res = await post('/api/study-chat/title', {
      body: { firstMessage: 'Explain integration by parts', subject: 'Calculus' },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY }
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      title: 'Derivative basics',
      modelUsed: 'google/gemini-2.5-flash',
      costUsd: 0.01
    });
    const call = mockTitle.mock.calls[0][0];
    expect(call.firstMessage).toBe('Explain integration by parts');
    expect(call.subject).toBe('Calculus');
    expect(call.ownKey).toBe(CLIENT_KEY);
  });
});

describe('shared-key rate limit on /api/generate-questions', () => {
  it('returns 429 with the 25 batches/hour message after 25 shared-key batches', async () => {
    const headers = { 'CF-Connecting-IP': '198.51.100.200' }; // one fixed bucket for the whole test

    for (let i = 0; i < 25; i++) {
      const res = await post('/api/generate-questions', {
        body: { model: 'google/gemini-2.5-flash' },
        headers
      });
      expect(res.status).toBe(200);
    }

    const blocked = await post('/api/generate-questions', {
      body: { model: 'google/gemini-2.5-flash' },
      headers
    });
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { error: string };
    expect(body.error).toContain('Shared proxy rate limit reached (25 batches/hour)');
    expect(blocked.headers.get('Retry-After')).toBeTruthy();

    // The 26th request never reached the orchestrator, and client keys bypass the shared bucket.
    expect(mockGenerate).toHaveBeenCalledTimes(25);
    const bypass = await post('/api/generate-questions', {
      body: { model: 'anthropic/claude-3.5-sonnet' },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY, ...headers }
    });
    expect(bypass.status).toBe(200);
    expect(mockGenerate).toHaveBeenCalledTimes(26);
  });
});

describe('POST /api/study-chat?stream=1 — SSE shape', () => {
  const chatStreamPost = () =>
    post('/api/study-chat?stream=1', {
      body: { messages: [{ role: 'user', content: 'Explain derivatives' }] },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY }
    });

  it('returns text/event-stream with delta frames and a terminating done frame', async () => {
    mockStreamChat.mockResolvedValue(
      sseStream([
        { type: 'delta', text: 'A derivative measures change.' },
        { type: 'delta', text: ' It is the limit of the difference quotient.' },
        { type: 'done', modelUsed: 'google/gemini-2.5-flash', costUsd: 0.01 }
      ])
    );

    const res = await chatStreamPost();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');
    expect(res.headers.get('Cache-Control')).toContain('no-cache');

    const { raw, events } = await readSse(res);
    // Raw framing the client parser splits on: "data: " lines with JSON payloads.
    expect(raw).toContain('data: {"type":"delta"');
    expect(raw).toContain('data: {"type":"done"');
    expect(events.map((e) => e.type)).toEqual(['delta', 'delta', 'done']);
    expect(events[0]).toMatchObject({ type: 'delta', text: 'A derivative measures change.' });
    const done = events[2] as { type: string; modelUsed: string; costUsd: number };
    expect(done.modelUsed).toBe('google/gemini-2.5-flash');
    expect(done.costUsd).toBe(0.01);

    const call = mockStreamChat.mock.calls[0][0];
    expect(call.ownKey).toBe(CLIENT_KEY);
    expect(call.body.messages[0]?.content).toBe('Explain derivatives');
  });

  it('emits an error frame mid-stream when the tutor reply is interrupted', async () => {
    // Mirrors the real streamStudyChat catch block: a failure after streaming started becomes
    // a {"type":"error"} frame, which StudyChatPanel.tsx turns into a visible error message.
    mockStreamChat.mockResolvedValue(
      sseStream([
        { type: 'delta', text: 'Partial answer…' },
        { type: 'error', message: 'The reply was interrupted: upstream boom' }
      ])
    );

    const res = await chatStreamPost();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/event-stream');

    const { raw, events } = await readSse(res);
    expect(raw).toContain('data: {"type":"error"');
    const err = events.find((e) => e.type === 'error') as { message: string };
    expect(err.message).toBe('The reply was interrupted: upstream boom');
  });

  it('answers with a JSON { error } when the stream cannot be opened at all', async () => {
    mockStreamChat.mockRejectedValue(
      new HttpError(
        502,
        'That model is not available right now. Pick a different one from the Model menu.'
      )
    );

    const res = await chatStreamPost();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: 'That model is not available right now. Pick a different one from the Model menu.'
    });
  });
});

describe('POST /api/learner-memory/condense', () => {
  const validBody = { entries: [{ topic: 'Quadratics', note: 'Forgets the negative root' }] };

  it('refuses without a client key and never reaches the model call', async () => {
    const res = await post('/api/learner-memory/condense', { body: validBody });
    expect(res.status).toBe(403);
    expect(mockCondenseMemory).not.toHaveBeenCalled();
  });

  it('validates the body before the model call (400 on no usable entries)', async () => {
    const res = await post('/api/learner-memory/condense', {
      body: { entries: [{ topic: '', note: '' }] },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY }
    });
    expect(res.status).toBe(400);
    expect(mockCondenseMemory).not.toHaveBeenCalled();
  });

  it('condenses on the client key and returns the summary', async () => {
    mockCondenseMemory.mockResolvedValueOnce({
      summary: 'Recurring sign errors.',
      modelUsed: 'google/gemini-2.5-flash-lite',
      costUsd: 0.001
    });
    const res = await post('/api/learner-memory/condense', {
      body: {
        ...validBody,
        previousSummary: 'Old summary.',
        model: 'google/gemini-2.5-flash-lite'
      },
      headers: { 'X-OpenRouter-Key': CLIENT_KEY }
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      summary: 'Recurring sign errors.',
      modelUsed: 'google/gemini-2.5-flash-lite',
      costUsd: 0.001
    });
    const call = mockCondenseMemory.mock.calls[0][0];
    expect(call.apiKey).toBe(CLIENT_KEY);
    expect(call.request.entries).toEqual(validBody.entries);
    expect(call.request.previousSummary).toBe('Old summary.');
    expect(call.chosenModel).toBe('google/gemini-2.5-flash-lite');
  });
});
