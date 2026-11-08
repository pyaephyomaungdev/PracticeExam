import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ResearchPastExamsRequest } from './tools/types';
import { runYouTubePlaylistTool, runYouTubeTranscribeTool } from './tools/youtubeTranscribeTool';
import { runWebSearchPastExamsTool } from './tools/webSearchTool';
import { runUrlWebpageReaderTool } from './tools/urlWebpageReaderTool';
import {
  normalizeOpenRouterModelId,
  runOrchestratedQuestionGeneration,
  runStandaloneTranslateEndpoint
} from './tools/orchestrator';
import { runVisionOcrSubAgent } from './tools/subAgents';
import {
  generateChatTitle,
  runStudyChat,
  sanitizeStudyChatRequest,
  streamStudyChat
} from './tools/studyChat';
import { condenseLearnerMemory, sanitizeCondenseMemoryRequest } from './tools/learnerMemory';
import { searchOnlinePastExamSources } from './tools/webSearchTool';
import { sanitizeChatWebSearch } from './tools/chatTools';
import { runStudyForge, sanitizeForgeRequest } from './tools/studyForge';
import { OpenRouterError, type OpenRouterKeySource } from './tools/openrouterJson';
import { DoRoomStoreClient, type RoomDoNamespace } from './tools/roomStore.do';
import type { RoomStore } from './tools/studyRoom';
import {
  generateRoomCode,
  getSharedRoomStore,
  isValidRoomCode,
  normalizeRoomCode,
  ROOM_LIMITS,
  toRoomSummary,
  verifyHostSecret
} from './tools/studyRoom';
import {
  checkRateLimit,
  HttpError,
  isModelAllowed,
  isOriginAllowed,
  MAX_GENERATE_BODY_BYTES,
  MAX_CHAT_BODY_BYTES,
  MAX_SMALL_BODY_BYTES,
  MAX_CSP_REPORT_BYTES,
  modelNotAllowedMessage,
  parseAllowedModels,
  parseCspReports,
  readJsonBody,
  sanitizeGenerateRequest,
  sanitizeModelId,
  sanitizeResearchRequest,
  sanitizeTranslateRequest,
  type RateLimiterBinding
} from './tools/guards';

export interface Env {
  OPENROUTER_API_KEY?: string;
  /** Comma-separated model ids usable with the shared key. Falls back to DEFAULT_ALLOWED_MODELS. */
  ALLOWED_MODELS?: string;
  /** Comma-separated extra origins (e.g. https://example.com) allowed to call the API cross-origin. */
  ALLOWED_ORIGINS?: string;
  /** Optional Cloudflare Workers rate-limit binding; an in-memory limiter is used when absent. */
  RATE_LIMITER?: RateLimiterBinding;
  /**
   * Production Study Room store: one Durable Object per room code (SECURITY-04). When absent
   * (unit tests, `vite dev` middleware) the per-isolate MemoryRoomStore fallback is used.
   */
  ROOM_DO?: RoomDoNamespace;
}

export const DEFAULT_ALLOWED_MODELS = [
  'google/gemini-3.8-flash',
  'google/gemini-2.5-flash',
  'deepseek/deepseek-v4.1-flash',
  'openai/gpt-6-luna'
];

const DEFAULT_MODEL = 'google/gemini-3.8-flash';
const HOUR_MS = 3600_000;

export const app = new Hono<{ Bindings: Env }>();

app.use('/api/*', async (c, next) => {
  const origin = c.req.header('Origin');
  if (!isOriginAllowed(origin, c.req.url, c.env?.ALLOWED_ORIGINS)) {
    return c.json({ error: 'Origin not allowed' }, 403);
  }
  if (origin) {
    c.header('Access-Control-Allow-Origin', origin);
    c.header('Vary', 'Origin');
    c.header('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type, X-OpenRouter-Key, X-Room-Host');
  }
  if (c.req.method === 'OPTIONS') {
    return c.body(null, 204);
  }
  await next();
});

/**
 * The `{ error }` body, status and headers for a failed request.
 *
 * Only HttpError messages are written for students. Any other error can carry internal or
 * upstream text, so it is logged and the route's fallback message is sent instead.
 */
function failure(
  err: unknown,
  fallbackMessage: string,
  defaultStatus: ContentfulStatusCode,
  keySource: OpenRouterKeySource = 'own'
): { error: string; status: ContentfulStatusCode; headers?: Record<string, string> } {
  if (err instanceof OpenRouterError) {
    const { status, message } = err.forKeySource(keySource);
    const headers =
      status === 429 && err.retryAfter ? { 'Retry-After': err.retryAfter } : undefined;
    return { error: message, status: status as ContentfulStatusCode, headers };
  }
  if (err instanceof HttpError) {
    return { error: err.message, status: err.status as ContentfulStatusCode };
  }
  console.error(`${fallbackMessage}:`, err);
  return { error: fallbackMessage, status: defaultStatus };
}

/** Whether a request runs on the student's own key (X-OpenRouter-Key) or the shared one. */
function keySourceOf(c: {
  req: { header(name: string): string | undefined };
}): OpenRouterKeySource {
  return c.req.header('X-OpenRouter-Key')?.trim() ? 'own' : 'shared';
}

const CURATED_MODELS = [
  {
    id: 'google/gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    provider: 'Google',
    costTier: '$0.83 in / $4.12 out',
    inputPer1M: 0.83,
    outputPer1M: 4.12,
    supportsVision: true,
    recommended: true,
    description:
      'The new default: fast derivations, native multimodal OCR, full tool-calling support.'
  },
  {
    id: 'deepseek/deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    provider: 'DeepSeek',
    costTier: '$0.04 in / $0.50 out',
    inputPer1M: 0.04,
    outputPer1M: 0.5,
    supportsVision: true,
    recommended: true,
    description:
      'Best value by far — strong STEM reasoning and structured JSON at a fraction of a cent.'
  },
  {
    id: 'openai/gpt-6-luna',
    name: 'GPT-6 Luna',
    provider: 'OpenAI',
    costTier: '$0.10 in / $0.50 out',
    inputPer1M: 0.1,
    outputPer1M: 0.5,
    supportsVision: true,
    recommended: true,
    description: 'OpenAI value tier: reliable structured JSON, vision, and tools for near-free.'
  },
  {
    id: 'anthropic/claude-haiku-5.5',
    name: 'Claude Haiku 5.5',
    provider: 'Anthropic',
    costTier: '$0.10 in / $0.50 out',
    inputPer1M: 0.1,
    outputPer1M: 0.5,
    supportsVision: true,
    recommended: false,
    description: "Anthropic's fast tier — careful, well-structured explanations with tool support."
  },
  {
    id: 'z-ai/glm-5.3-flashx',
    name: 'GLM 5.3 FlashX',
    provider: 'Z.AI',
    costTier: '$0.37 in / $1.25 out',
    inputPer1M: 0.37,
    outputPer1M: 1.25,
    supportsVision: true,
    recommended: false,
    description: 'Balanced reasoning quality with a one-million-token context window.'
  },
  {
    id: 'openai/gpt-6.1-terra',
    name: 'GPT-6.1 Terra',
    provider: 'OpenAI',
    costTier: '$1.00 in / $5.00 out',
    inputPer1M: 1.0,
    outputPer1M: 5.0,
    supportsVision: true,
    recommended: false,
    description: 'Stronger step-by-step rigor for challenging derivations and verification work.'
  },
  {
    id: 'google/gemini-4-argon',
    name: 'Gemini 4 Argon',
    provider: 'Google',
    costTier: '$2.00 in / $10.00 out',
    inputPer1M: 2.0,
    outputPer1M: 10.0,
    supportsVision: true,
    recommended: false,
    description: 'Flagship Gemini — the highest-quality derivations when cost is secondary.'
  },
  {
    id: 'anthropic/claude-sonnet-5.5',
    name: 'Claude Sonnet 5.5',
    provider: 'Anthropic',
    costTier: '$2.00 in / $10.00 out',
    inputPer1M: 2.0,
    outputPer1M: 10.0,
    supportsVision: true,
    recommended: false,
    description: 'Excellent long-form tutoring quality and artifact-style structured output.'
  },
  {
    id: 'x-ai/grok-4.7',
    name: 'Grok 4.7',
    provider: 'xAI',
    costTier: '$2.00 in / $6.00 out',
    inputPer1M: 2.0,
    outputPer1M: 6.0,
    supportsVision: true,
    recommended: false,
    description: 'Fast flagship-class reasoning with a 500k context window.'
  },
  {
    id: 'google/gemini-2.5-flash',
    name: 'Gemini 2.5 Flash (legacy)',
    provider: 'Google',
    costTier: '$0.30 in / $2.50 out',
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    supportsVision: true,
    recommended: false,
    description: 'The previous default, kept for saved preferences and continuity.'
  }
];

/**
 * Context windows for the curated fallback list.
 *
 * Kept beside the list rather than inside each entry: the live catalog is the source of truth for
 * `context_length`, and this table only needs to be plausible enough for the recommendation engine
 * (which uses the window to decide whether source material fits) when the network is down.
 */
const CURATED_CONTEXT_LENGTH: Record<string, number> = {
  'google/gemini-3.8-flash': 1_048_576,
  'deepseek/deepseek-v4.1-flash': 1_048_576,
  'openai/gpt-6-luna': 1_050_000,
  'anthropic/claude-haiku-5.5': 1_000_000,
  'z-ai/glm-5.3-flashx': 1_000_000,
  'openai/gpt-6.1-terra': 1_050_000,
  'google/gemini-4-argon': 1_048_576,
  'anthropic/claude-sonnet-5.5': 1_000_000,
  'x-ai/grok-4.7': 500_000,
  'google/gemini-2.5-flash': 1_048_576
};

app.get('/api/models', async (c) => {
  const limited = await checkRateLimit(c, 'models', { max: 120, windowMs: HOUR_MS });
  if (limited) return limited;
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/models', {
      headers: {
        'HTTP-Referer': 'https://practiceexam.pages.dev',
        'X-Title': 'PracticeExam Platform'
      },
      // A slow catalog must not hold the request open; the curated fallback answers instead.
      signal: AbortSignal.timeout(5000)
    });
    if (resp.ok) {
      const data = await resp.json();
      // The catalog is public and changes slowly, so browsers and proxies may reuse it.
      return c.json(data, 200, { 'Cache-Control': 'public, max-age=600' });
    }
  } catch (err) {
    console.warn('Proxy models fetch failed:', err);
  }
  /**
   * Offline fallback, in OpenRouter's own response shape.
   *
   * The shape matters: the client parses `json.data[]` entries with `pricing.prompt` /
   * `pricing.completion` / `context_length`. The old fallback used `{ models: [...] }` with
   * already-per-1M fields, so it produced no usable catalog at all — the model list came up empty
   * whenever the upstream call failed. Re-emitting per-token pricing here keeps the fallback
   * parseable by the same code path.
   */
  const data = CURATED_MODELS.map((m) => ({
    id: m.id,
    name: m.name,
    context_length: CURATED_CONTEXT_LENGTH[m.id] ?? 1_048_576,
    pricing: {
      prompt: String(m.inputPer1M / 1_000_000),
      completion: String(m.outputPer1M / 1_000_000)
    },
    architecture: {
      input_modalities: m.supportsVision ? ['text', 'image'] : ['text'],
      output_modalities: ['text']
    }
  }));
  return c.json({
    data,
    models: CURATED_MODELS,
    sharedProxyConfigured: Boolean(c.env?.OPENROUTER_API_KEY)
  });
});

/** The YouTube tools reject a malformed link with a plain Error whose wording is ours. */
function invalidYouTubeLinkAsHttpError(err: unknown): unknown {
  return err instanceof Error && err.message.includes('Invalid YouTube')
    ? new HttpError(400, err.message)
    : err;
}

// Tool 1: YouTube Lecture Transcriber (worker/tools/youtubeTranscribeTool.ts)
app.post('/api/youtube-transcript', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'youtube-transcript', { max: 60, windowMs: HOUR_MS });
    if (limited) return limited;
    const body = await readJsonBody<{ videoInput?: unknown }>(c, MAX_SMALL_BODY_BYTES);
    if (body.videoInput !== undefined && typeof body.videoInput !== 'string') {
      throw new HttpError(400, '"videoInput" must be a string.');
    }
    if ((body.videoInput || '').length > 500) {
      throw new HttpError(413, '"videoInput" is too long.');
    }
    const result = await runYouTubeTranscribeTool(body.videoInput || '');
    return c.json(result);
  } catch (err: unknown) {
    const { error, status } = failure(
      invalidYouTubeLinkAsHttpError(err),
      'Failed to transcribe YouTube video',
      500
    );
    return c.json({ error }, status);
  }
});

// Tool 1b: YouTube Playlist Bulk Video ID Resolver (worker/tools/youtubeTranscribeTool.ts)
app.post('/api/youtube-playlist', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'youtube-playlist', { max: 20, windowMs: HOUR_MS });
    if (limited) return limited;
    const body = await readJsonBody<{ playlistInput?: unknown }>(c, MAX_SMALL_BODY_BYTES);
    if (body.playlistInput !== undefined && typeof body.playlistInput !== 'string') {
      throw new HttpError(400, '"playlistInput" must be a string.');
    }
    if ((body.playlistInput || '').length > 500) {
      throw new HttpError(413, '"playlistInput" is too long.');
    }
    const result = await runYouTubePlaylistTool(body.playlistInput || '');
    return c.json(result);
  } catch (err: unknown) {
    const { error, status } = failure(
      invalidYouTubeLinkAsHttpError(err),
      'Failed to resolve YouTube playlist',
      400
    );
    return c.json({ error }, status);
  }
});

// Tool 2: Direct Webpage & Online Syllabus Reader (worker/tools/urlWebpageReaderTool.ts)
app.post('/api/read-webpage', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'read-webpage', { max: 60, windowMs: HOUR_MS });
    if (limited) return limited;
    const body = await readJsonBody<{ url?: unknown }>(c, MAX_SMALL_BODY_BYTES);
    if (body.url !== undefined && typeof body.url !== 'string') {
      throw new HttpError(400, '"url" must be a string.');
    }
    if ((body.url || '').length > 2048) {
      throw new HttpError(413, '"url" is too long.');
    }
    const result = await runUrlWebpageReaderTool(body.url || '');
    return c.json(result);
  } catch (err: unknown) {
    const { error, status } = failure(err, 'Failed to read webpage URL', 400);
    return c.json({ error }, status);
  }
});

// Tool 3: Past Exam & Academic Web Search (worker/tools/webSearchTool.ts)
app.post('/api/research-past-exams', async (c) => {
  try {
    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    const sharedKey = c.env?.OPENROUTER_API_KEY?.trim();
    const activeKey = userKey || sharedKey;

    const limited = await checkRateLimit(c, 'research-past-exams', {
      max: 10,
      windowMs: HOUR_MS,
      shared: !userKey
    });
    if (limited) return limited;

    const body: ResearchPastExamsRequest = sanitizeResearchRequest(
      await readJsonBody<unknown>(c, MAX_SMALL_BODY_BYTES)
    );
    // Web research in multi-agent mode is a sub-agent task, so it needs the user's own key.
    if (body.agentRoutingMode === 'multi_agent' && !userKey) {
      throw new HttpError(
        403,
        'Web research in multi-agent mode requires your own OpenRouter API key (add it in Settings). Switch to Single Model mode to use the shared key.'
      );
    }
    const allowedList = parseAllowedModels(c.env?.ALLOWED_MODELS, DEFAULT_ALLOWED_MODELS);
    let chosenModel = sanitizeModelId(body.model) || DEFAULT_MODEL;
    if (!userKey && !isModelAllowed(chosenModel, allowedList)) {
      chosenModel = DEFAULT_MODEL;
    }

    const result = await runWebSearchPastExamsTool({
      body,
      activeKey,
      chosenModel
    });
    return c.json(result);
  } catch (err: unknown) {
    const { error, status, headers } = failure(
      err,
      'Past exam web research failed',
      500,
      keySourceOf(c)
    );
    return c.json({ error }, status, headers);
  }
});

// Tool 4..8 Orchestrator: Multi-Tool Question Compiler (worker/tools/orchestrator.ts)
app.post('/api/generate-questions', async (c) => {
  try {
    const body = sanitizeGenerateRequest(await readJsonBody<unknown>(c, MAX_GENERATE_BODY_BYTES));
    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    const sharedKey = c.env?.OPENROUTER_API_KEY?.trim();
    const activeKey = userKey || sharedKey;

    const chosenModel = normalizeOpenRouterModelId(body.model || DEFAULT_MODEL);
    if (!userKey) {
      const allowedList = parseAllowedModels(c.env?.ALLOWED_MODELS, DEFAULT_ALLOWED_MODELS);
      if (!isModelAllowed(chosenModel, allowedList)) {
        return c.json({ error: modelNotAllowedMessage(allowedList) }, 400);
      }
    }

    const limited = await checkRateLimit(
      c,
      'generate-questions',
      { max: 25, windowMs: HOUR_MS, shared: !userKey && Boolean(sharedKey) },
      'Shared proxy rate limit reached (25 batches/hour). Add your own OpenRouter API Key in Settings for unlimited compilation.'
    );
    if (limited) return limited;

    const result = await runOrchestratedQuestionGeneration({
      body,
      activeKey,
      userKey,
      chosenModel
    });

    return c.json(result);
  } catch (err: unknown) {
    const { error, status, headers } = failure(
      err,
      'Unexpected compiler error',
      500,
      keySourceOf(c)
    );
    return c.json({ error }, status, headers);
  }
});

// Tool 9: Dedicated Multilingual Translation Sub-Agent (for on-demand bank/exam localization)
app.post('/api/translate-questions', async (c) => {
  try {
    const body = sanitizeTranslateRequest(await readJsonBody<unknown>(c, MAX_SMALL_BODY_BYTES));
    // Sub-agents only ever use the user's own key. The shared key is never used here.
    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    if (!userKey) {
      throw new HttpError(
        403,
        'Translation requires your own OpenRouter API key (add it in Settings). The shared key is not used for translation.'
      );
    }

    const limited = await checkRateLimit(c, 'translate-questions', {
      max: 60,
      windowMs: HOUR_MS,
      shared: false
    });
    if (limited) return limited;

    const result = await runStandaloneTranslateEndpoint({
      body,
      ownKey: userKey
    });
    return c.json(result);
  } catch (err: unknown) {
    const { error, status, headers } = failure(err, 'Translation sub-agent failed', 500);
    return c.json({ error }, status, headers);
  }
});

// Tool 10: Scanned PDF Vision OCR — converts page images from a scanned PDF into extracted text
// using the student's own OpenRouter vision-capable model. Never uses the shared proxy key.
app.post('/api/vision-ocr', async (c) => {
  try {
    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    if (!userKey) {
      throw new HttpError(
        403,
        'Vision OCR requires your own OpenRouter API key (add it in Settings). The shared key is not used for OCR.'
      );
    }

    const limited = await checkRateLimit(c, 'vision-ocr', {
      max: 30,
      windowMs: HOUR_MS,
      shared: false
    });
    if (limited) return limited;

    const body = await readJsonBody<unknown>(c, 20 * 1024 * 1024); // 20 MB max for page images
    if (
      !body ||
      typeof body !== 'object' ||
      !Array.isArray((body as any).images) ||
      typeof (body as any).model !== 'string'
    ) {
      throw new HttpError(400, 'Request must include { model: string, images: string[] }');
    }
    const { model, images } = body as { model: string; images: string[] };
    const safeImages = images
      .slice(0, 30) // cap at 30 pages
      .filter((d: unknown) => typeof d === 'string' && d.startsWith('data:image/'));

    if (safeImages.length === 0) {
      throw new HttpError(400, 'No valid image data URLs provided.');
    }

    const costBox = { usd: 0 };
    const BATCH = 3; // vision models handle 3 pages per call without hitting context limits
    const pageTexts: string[] = [];

    for (let i = 0; i < safeImages.length; i += BATCH) {
      const batch = safeImages.slice(i, i + BATCH).map((url: string, idx: number) => ({
        name: `page-${i + idx + 1}`,
        dataUrl: url
      }));
      const text = await runVisionOcrSubAgent(userKey, model, batch, costBox);
      pageTexts.push(text);
    }

    const extractedText = pageTexts
      .map((t, idx) =>
        t ? `[Page ${idx * BATCH + 1}–${Math.min((idx + 1) * BATCH, safeImages.length)}]\n${t}` : ''
      )
      .filter(Boolean)
      .join('\n\n');

    return c.json({ extractedText, costUsd: costBox.usd });
  } catch (err: unknown) {
    const { error, status, headers } = failure(err, 'Vision OCR failed', 500);
    return c.json({ error }, status, headers);
  }
});

// Study Chat: grounded tutor conversation. `?stream=1` returns SSE deltas for live typing.
app.post('/api/study-chat', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'study-chat', {
      max: 120,
      windowMs: HOUR_MS,
      shared: false
    });
    if (limited) return limited;

    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    if (!userKey) {
      throw new HttpError(
        403,
        'Tutor Q needs your own OpenRouter API key. Add it in Settings. The shared key is not used for Tutor Q.'
      );
    }

    const body = sanitizeStudyChatRequest(await readJsonBody<unknown>(c, MAX_CHAT_BODY_BYTES));
    const chosenModel = normalizeOpenRouterModelId(body.model || DEFAULT_MODEL);

    // Streaming is opt-in so older clients keep working unchanged.
    if (c.req.query('stream') === '1') {
      const stream = await streamStudyChat({
        body,
        ownKey: userKey,
        chosenModel,
        signal: c.req.raw.signal
      });
      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          // Stop proxies from buffering the stream into one late blob.
          'X-Accel-Buffering': 'no'
        }
      });
    }

    const result = await runStudyChat({ body, ownKey: userKey, chosenModel });
    return c.json(result);
  } catch (err: unknown) {
    const { error, status, headers } = failure(err, 'Tutor Q could not answer. Try again.', 500);
    return c.json({ error }, status, headers);
  }
});

// Study Forge: turn a question bank into slide decks, mind maps, reports, flashcards, infographics
app.post('/api/study-forge', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'study-forge', {
      max: 60,
      windowMs: HOUR_MS,
      shared: false
    });
    if (limited) return limited;

    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    if (!userKey) {
      throw new HttpError(
        403,
        'Study Forge needs your own OpenRouter API key (add it in Settings). The shared key is not used for generation.'
      );
    }

    const body = sanitizeForgeRequest(await readJsonBody<unknown>(c, MAX_GENERATE_BODY_BYTES));
    const chosenModel = normalizeOpenRouterModelId(body.model || DEFAULT_MODEL);
    const result = await runStudyForge({ req: body, ownKey: userKey, chosenModel });
    return c.json(result);
  } catch (err: unknown) {
    const { error, status, headers } = failure(err, 'Study Forge failed', 500);
    return c.json({ error }, status, headers);
  }
});

// --- Study Room (shared question bank over the same network) -----------------
// Rooms are ephemeral: they expire after ROOM_LIMITS.ttlMs and hold only a bank snapshot.
// Storage: one Durable Object per room code in production (serialized writes, no edge-cache
// credential replication); per-isolate memory when the binding is absent (tests, vite dev).
function getRoomStoreFor(c: { env?: { ROOM_DO?: RoomDoNamespace } }): RoomStore {
  return c.env?.ROOM_DO ? new DoRoomStoreClient(c.env.ROOM_DO) : getSharedRoomStore();
}

/**
 * Sent with every room response so the host can be told plainly when classmates may fail to
 * join: without the ROOM_DO binding (a Pages deploy that was never bound) a room lives in one
 * isolate's memory, and a classmate served by another isolate is told it has closed.
 */
function roomStorageOf(c: { env?: { ROOM_DO?: RoomDoNamespace } }): 'durable' | 'memory' {
  return c.env?.ROOM_DO ? 'durable' : 'memory';
}

/** Decimal megabytes, rounded up to one decimal so a value over the limit never reads as it. */
function formatMegabytes(bytes: number): string {
  return (Math.ceil(bytes / 100_000) / 10).toFixed(1);
}

app.post('/api/rooms', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'rooms-create', { max: 30, windowMs: HOUR_MS });
    if (limited) return limited;

    const body = await readJsonBody<{
      hostName?: unknown;
      password?: unknown;
      preferredCode?: unknown;
      hostSecret?: unknown;
      bank?: unknown;
    }>(c, MAX_GENERATE_BODY_BYTES);

    const hostName = String(body.hostName || '')
      .trim()
      .slice(0, ROOM_LIMITS.maxNameChars);
    if (!hostName) throw new HttpError(400, 'Enter your name so others know who is hosting.');

    const rawPassword = typeof body.password === 'string' ? body.password : '';
    if (rawPassword.length > ROOM_LIMITS.maxPasswordChars) {
      throw new HttpError(413, 'That password is too long.');
    }

    const bank = body.bank as
      { title?: unknown; questionCount?: unknown; payload?: unknown } | undefined;
    if (!bank || typeof bank.payload !== 'string' || !bank.payload.trim()) {
      throw new HttpError(400, 'A question bank snapshot is required to open a room.');
    }
    // UTF-8 bytes, not `payload.length`: UTF-16 units under-count Burmese text up to threefold.
    const bankBytes = new TextEncoder().encode(bank.payload).byteLength;
    if (bankBytes > ROOM_LIMITS.maxBankBytes) {
      throw new HttpError(
        413,
        `This bank is too large to share in a room (${formatMegabytes(bankBytes)} MB; the limit is ${formatMegabytes(ROOM_LIMITS.maxBankBytes)} MB). Share it as a .json file instead.`
      );
    }
    // The payload must at least be valid JSON; we never parse it further than that.
    try {
      JSON.parse(bank.payload);
    } catch {
      throw new HttpError(400, 'The bank snapshot was not valid JSON.');
    }

    const requestedCode =
      typeof body.preferredCode === 'string' ? normalizeRoomCode(body.preferredCode) : '';
    const now = Date.now();
    // The claim (host proof, secret rotation, record write) is ONE atomic RPC per code —
    // two simultaneous hosts can no longer both win the same freshly generated code.
    const claimInput = {
      hostName,
      rawPassword,
      suppliedHostSecret: typeof body.hostSecret === 'string' ? body.hostSecret : '',
      bank: {
        payload: bank.payload,
        title: String(bank.title || 'Shared bank').slice(0, 200),
        questionCount: Number(bank.questionCount) || 0,
        createdAt: now
      },
      now,
      // Explicit preferred-code claims may revive legacy rooms via name-match.
      allowLegacyNameMatch: true
    };

    if (requestedCode && isValidRoomCode(requestedCode)) {
      const result = await getRoomStoreFor(c).claim(requestedCode, claimInput);
      if (result.action === 'taken') throw new HttpError(403, result.error);
      // `hostSecret` is handed to the host exactly once, here; `toRoomSummary` never includes it.
      return c.json({
        room: toRoomSummary(result.room),
        hostSecret: result.hostSecret,
        storage: roomStorageOf(c)
      });
    }

    // Collision-safe code allocation across the (small) possible set of live rooms.
    // Legacy name-match takeover is disabled here: allocation must never capture an
    // existing room — a colliding code simply picks another code (CORRECTNESS-13).
    let code = generateRoomCode();
    for (let attempt = 0; attempt < 8; attempt++) {
      const result = await getRoomStoreFor(c).claim(code, {
        ...claimInput,
        allowLegacyNameMatch: false
      });
      if (result.action === 'taken') {
        code = generateRoomCode();
        continue;
      }
      return c.json({
        room: toRoomSummary(result.room),
        hostSecret: result.hostSecret,
        storage: roomStorageOf(c)
      });
    }
    throw new HttpError(503, 'Could not allocate a free room code — please try again.');
  } catch (err: unknown) {
    const { error, status } = failure(err, 'Could not open the study room', 500);
    return c.json({ error }, status);
  }
});

app.post('/api/rooms/:code/join', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'rooms-join', { max: 60, windowMs: HOUR_MS });
    if (limited) return limited;

    const code = normalizeRoomCode(c.req.param('code'));
    if (!isValidRoomCode(code)) throw new HttpError(404, 'That room code does not exist.');

    const body = await readJsonBody<{ name?: unknown; password?: unknown }>(
      c,
      MAX_SMALL_BODY_BYTES
    );
    const name = String(body.name || '')
      .trim()
      .slice(0, ROOM_LIMITS.maxNameChars);
    if (!name) throw new HttpError(400, 'Enter your name to join.');

    // One atomic RPC: password verify, member cap, dedupe and the write serialize inside
    // the room's Durable Object — concurrent joins can no longer interleave and drop a seat.
    const result = await getRoomStoreFor(c).join(
      code,
      name,
      typeof body.password === 'string' ? body.password : null
    );
    if (!result.ok) throw new HttpError(result.status, result.error);

    return c.json({
      room: toRoomSummary(result.room),
      memberId: result.memberId,
      bank: result.room.bank ? { payload: result.room.bank.payload } : null,
      storage: roomStorageOf(c)
    });
  } catch (err: unknown) {
    const { error, status } = failure(err, 'Could not join the study room', 500);
    return c.json({ error }, status);
  }
});

app.get('/api/rooms/:code', async (c) => {
  try {
    const code = normalizeRoomCode(c.req.param('code'));
    if (!isValidRoomCode(code)) throw new HttpError(404, 'That room code does not exist.');
    const room = await getRoomStoreFor(c).get(code);
    if (!room) throw new HttpError(404, 'That room has closed or the code is wrong.');
    return c.json({ room: toRoomSummary(room), storage: roomStorageOf(c) });
  } catch (err: unknown) {
    const { error, status } = failure(err, 'Could not read the study room', 500);
    return c.json({ error }, status);
  }
});

// Host-only: close the room so the code stops working immediately.
app.delete('/api/rooms/:code', async (c) => {
  try {
    const code = normalizeRoomCode(c.req.param('code'));
    const room = await getRoomStoreFor(c).get(code);
    if (!room) throw new HttpError(404, 'That room has already closed.');

    // The host proves ownership with the per-room host secret issued at creation — not with their
    // display name, which every member can read from the public room summary.
    const suppliedSecret = c.req.header('X-Room-Host') || '';
    let ok = await verifyHostSecret(suppliedSecret, room.hostSecretHash);
    if (!ok && !room.hostSecretHash && !room.password) {
      // Legacy room created before host secrets existed, and open (no password): the old
      // name-match is the only proof available until the room is re-created or expires.
      console.warn(`Room ${code} has no host secret hash; falling back to name-match for close.`);
      ok = suppliedSecret.trim().toLowerCase() === room.hostName.toLowerCase();
    }
    if (!ok) throw new HttpError(403, 'Only the host can close this room.');

    await getRoomStoreFor(c).delete(code);
    return c.json({ closed: true });
  } catch (err: unknown) {
    const { error, status } = failure(err, 'Could not close the study room', 500);
    return c.json({ error }, status);
  }
});

// Study Chat: name a conversation from its first message (3-6 word topic title).
app.post('/api/study-chat/title', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'chat-title', {
      max: 120,
      windowMs: HOUR_MS,
      shared: false
    });
    if (limited) return limited;

    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    if (!userKey) {
      throw new HttpError(403, 'Naming a conversation needs your own OpenRouter API key.');
    }

    const body = await readJsonBody<{
      firstMessage?: unknown;
      subject?: unknown;
      model?: unknown;
    }>(c, MAX_SMALL_BODY_BYTES);

    const firstMessage = typeof body.firstMessage === 'string' ? body.firstMessage : '';
    if (!firstMessage.trim()) throw new HttpError(400, 'A first message is required.');

    const chosenModel = normalizeOpenRouterModelId(
      typeof body.model === 'string' ? body.model : DEFAULT_MODEL
    );
    const result = await generateChatTitle({
      firstMessage,
      subject: typeof body.subject === 'string' ? body.subject : undefined,
      ownKey: userKey,
      chosenModel
    });

    // A missing title is not an error: the client then names the conversation from the bank's own
    // topics, so it is never left as "New conversation".
    return c.json(result ?? { title: null });
  } catch (err: unknown) {
    const { error, status, headers } = failure(err, 'Could not name the conversation', 500);
    return c.json({ error }, status, headers);
  }
});

// Chat tool: web search backing the tutor's web_search tool call. Public academic APIs only
// (GitHub / StackExchange / Wikipedia) — no key, aggressively rate-limited.
app.post('/api/chat-tool/search', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'chat-tool-search', {
      max: 60,
      windowMs: HOUR_MS,
      // This endpoint takes no key, so the shared limiter is the ONLY throttle —
      // shared:false short-circuits checkRateLimit entirely (guards.ts), which left the
      // route unthrottled despite its own comment (quality-round-7 P2).
      shared: true
    });
    if (limited) return limited;

    const query = sanitizeChatWebSearch(await readJsonBody<unknown>(c, MAX_SMALL_BODY_BYTES));
    const sources = await searchOnlinePastExamSources('', '', '', query);
    return c.json({
      results: sources.slice(0, 6).map((src) => ({
        title: src.title,
        url: src.url,
        ...(src.snippet ? { snippet: src.snippet.slice(0, 300) } : {})
      }))
    });
  } catch (err: unknown) {
    const { error, status } = failure(err, 'Chat web search failed', 500);
    return c.json({ error }, status);
  }
});

// Learner Memory: folds accumulated misconception entries into one compact tutor summary.
// Runs on the student's own key — it is a chat-adjacent spend, and the entries are per-student.
app.post('/api/learner-memory/condense', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'learner-memory', {
      max: 30,
      windowMs: HOUR_MS,
      shared: false
    });
    if (limited) return limited;

    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    if (!userKey) {
      throw new HttpError(403, 'Condensing learner memory needs your own OpenRouter API key.');
    }

    const body = sanitizeCondenseMemoryRequest(
      await readJsonBody<unknown>(c, MAX_SMALL_BODY_BYTES)
    );
    const chosenModel = normalizeOpenRouterModelId(body.model || DEFAULT_MODEL);
    const result = await condenseLearnerMemory({
      apiKey: userKey,
      chosenModel,
      request: body
    });
    return c.json(result);
  } catch (err: unknown) {
    const { error, status, headers } = failure(err, 'Could not condense learner memory', 500);
    return c.json({ error }, status, headers);
  }
});

// Content-Security-Policy violation reports (public/_headers sends report-uri and report-to
// here). The policy is still Report-Only, so these log lines show what enforcing it would
// block before anyone flips it. Only the directive, the blocked origin and the page path are
// logged (parseCspReports). Always 204: a report endpoint never hands the browser an error.
app.post('/api/csp-report', async (c) => {
  try {
    const limited = await checkRateLimit(c, 'csp-report', { max: 60, windowMs: HOUR_MS });
    if (limited) return c.body(null, 204);
    const declared = Number(c.req.header('Content-Length') || 0);
    if (declared > MAX_CSP_REPORT_BYTES) return c.body(null, 204);
    const raw = await c.req.text();
    if (raw.length > MAX_CSP_REPORT_BYTES) return c.body(null, 204);
    for (const report of parseCspReports(raw)) {
      console.warn('csp-violation', JSON.stringify(report));
    }
  } catch {
    // A malformed report is not worth an error response.
  }
  return c.body(null, 204);
});

export default app;

// Durable Object classes must be exported from the entry module to be bindable.
export { RoomStoreDO } from './tools/roomStore.do';
