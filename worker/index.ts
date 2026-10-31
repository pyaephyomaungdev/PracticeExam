import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { ResearchPastExamsRequest } from './tools/types';
import {
  runYouTubePlaylistTool,
  runYouTubeTranscribeTool
} from './tools/youtubeTranscribeTool';
import { runWebSearchPastExamsTool } from './tools/webSearchTool';
import { runUrlWebpageReaderTool } from './tools/urlWebpageReaderTool';
import {
  normalizeOpenRouterModelId,
  runOrchestratedQuestionGeneration,
  runStandaloneTranslateEndpoint
} from './tools/orchestrator';
import {
  checkRateLimit,
  HttpError,
  isModelAllowed,
  isOriginAllowed,
  MAX_GENERATE_BODY_BYTES,
  MAX_SMALL_BODY_BYTES,
  modelNotAllowedMessage,
  parseAllowedModels,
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
}

export const DEFAULT_ALLOWED_MODELS = [
  'google/gemini-2.5-flash',
  'google/gemini-2.5-flash-lite',
  'deepseek/deepseek-chat',
  'meta-llama/llama-3.3-70b-instruct',
  'openai/gpt-4o-mini'
];

const DEFAULT_MODEL = 'google/gemini-2.5-flash';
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
    c.header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    c.header('Access-Control-Allow-Headers', 'Content-Type, X-OpenRouter-Key');
  }
  if (c.req.method === 'OPTIONS') {
    return c.body(null, 204);
  }
  await next();
});

function failure(
  err: unknown,
  fallbackMessage: string,
  defaultStatus: ContentfulStatusCode
): { error: string; status: ContentfulStatusCode } {
  if (err instanceof HttpError) {
    return { error: err.message, status: err.status as ContentfulStatusCode };
  }
  return { error: err instanceof Error ? err.message : fallbackMessage, status: defaultStatus };
}

const CURATED_MODELS = [
  {
    id: 'google/gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    provider: 'Google',
    costTier: '$0.30 in / $0.40 out',
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    supportsVision: true,
    recommended: true,
    description: 'Strong math derivations with native multimodal OCR for quiz screenshots and PDFs.'
  },
  {
    id: 'deepseek/deepseek-chat',
    name: 'DeepSeek V3',
    provider: 'DeepSeek',
    costTier: '$0.14 in / $0.28 out',
    inputPer1M: 0.14,
    outputPer1M: 0.28,
    supportsVision: false,
    recommended: true,
    description: 'Exceptional STEM, math formula, and parametric step-by-step derivation reasoning.'
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct',
    name: 'Llama 3.3 70B Instruct',
    provider: 'Meta',
    costTier: '$0.12 in / $0.30 out',
    inputPer1M: 0.12,
    outputPer1M: 0.3,
    supportsVision: false,
    recommended: false,
    description: 'High-accuracy conceptual MCQ and structured JSON generation.'
  },
  {
    id: 'openai/gpt-4o-mini',
    name: 'GPT-4o Mini',
    provider: 'OpenAI',
    costTier: '$0.15 in / $0.60 out',
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    supportsVision: true,
    recommended: false,
    description: 'Reliable structured JSON and multimodal question generation.'
  }
];

app.get('/api/models', async (c) => {
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/models', {
      headers: {
        'HTTP-Referer': 'https://practiceexam.pages.dev',
        'X-Title': 'PracticeExam Platform'
      }
    });
    if (resp.ok) {
      const data = await resp.json();
      return c.json(data);
    }
  } catch (err) {
    console.warn('Proxy models fetch failed:', err);
  }
  return c.json({
    models: CURATED_MODELS,
    sharedProxyConfigured: Boolean(c.env?.OPENROUTER_API_KEY)
  });
});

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
    const fallback = 'Failed to transcribe YouTube video';
    const message = err instanceof Error ? err.message : fallback;
    const { error, status } = failure(err, fallback, message.includes('Invalid YouTube') ? 400 : 500);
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
    const { error, status } = failure(err, 'Failed to resolve YouTube playlist', 400);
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
    const { error, status } = failure(err, 'Past exam web research failed', 500);
    return c.json({ error }, status);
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
    const { error, status } = failure(err, 'Unexpected compiler error', 500);
    return c.json({ error }, status);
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
    const { error, status } = failure(err, 'Translation sub-agent failed', 500);
    return c.json({ error }, status);
  }
});

export default app;
