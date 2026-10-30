import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { GenerateRequest, ResearchPastExamsRequest } from './tools/types';
import {
  runYouTubePlaylistTool,
  runYouTubeTranscribeTool
} from './tools/youtubeTranscribeTool';
import { runWebSearchPastExamsTool } from './tools/webSearchTool';
import { runUrlWebpageReaderTool } from './tools/urlWebpageReaderTool';
import {
  normalizeOpenRouterModelId,
  runOrchestratedQuestionGeneration
} from './tools/orchestrator';

export interface Env {
  OPENROUTER_API_KEY?: string;
  ALLOWED_MODELS?: string;
}

export const app = new Hono<{ Bindings: Env }>();

app.use('/api/*', cors());

// Simple in-memory rate limiter for shared proxy key (per edge isolate)
const ipRateMap = new Map<string, { count: number; resetAt: number }>();

const CURATED_MODELS = [
  {
    id: 'google/gemini-2.0-flash-001',
    name: 'Gemini 2.0 Flash',
    provider: 'Google',
    costTier: '$0.10 in / $0.40 out per 1M',
    inputPer1M: 0.1,
    outputPer1M: 0.4,
    supportsVision: true,
    recommended: true,
    description: 'Fastest batch compiler with native multimodal OCR for quiz screenshots and PDFs.'
  },
  {
    id: 'deepseek/deepseek-chat',
    name: 'DeepSeek V3',
    provider: 'DeepSeek',
    costTier: '$0.14 in / $0.28 out per 1M',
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
    costTier: '$0.12 in / $0.30 out per 1M',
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
    costTier: '$0.15 in / $0.60 out per 1M',
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    supportsVision: true,
    recommended: false,
    description: 'Reliable structured JSON and multimodal question generation.'
  },
  {
    id: 'google/gemini-2.0-flash-lite-preview-02-05:free',
    name: 'Gemini 2.0 Flash Lite (Free Tier)',
    provider: 'Google',
    costTier: 'Free ($0.00)',
    inputPer1M: 0,
    outputPer1M: 0,
    supportsVision: true,
    recommended: false,
    description: 'Zero-cost community model for lightweight question bank compilation.'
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
    const body = (await c.req.json()) as { videoInput?: string };
    const result = await runYouTubeTranscribeTool(body.videoInput || '');
    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to transcribe YouTube video';
    const status = message.includes('Invalid YouTube') ? 400 : 500;
    return c.json({ error: message }, status);
  }
});

// Tool 1b: YouTube Playlist Bulk Video ID Resolver (worker/tools/youtubeTranscribeTool.ts)
app.post('/api/youtube-playlist', async (c) => {
  try {
    const body = (await c.req.json()) as { playlistInput?: string };
    const result = await runYouTubePlaylistTool(body.playlistInput || '');
    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to resolve YouTube playlist';
    return c.json({ error: message }, 400);
  }
});

// Tool 2: Direct Webpage & Online Syllabus Reader (worker/tools/urlWebpageReaderTool.ts)
app.post('/api/read-webpage', async (c) => {
  try {
    const body = (await c.req.json()) as { url?: string };
    const result = await runUrlWebpageReaderTool(body.url || '');
    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to read webpage URL';
    return c.json({ error: message }, 400);
  }
});

// Tool 3: Past Exam & Academic Web Search (worker/tools/webSearchTool.ts)
app.post('/api/research-past-exams', async (c) => {
  try {
    const body = (await c.req.json()) as ResearchPastExamsRequest;
    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    const sharedKey = c.env?.OPENROUTER_API_KEY?.trim();
    const activeKey = userKey || sharedKey;
    const allowedList = (c.env?.ALLOWED_MODELS || CURATED_MODELS.map((m) => m.id).join(',')).split(',');
    let chosenModel = body.model || 'google/gemini-2.0-flash-001';
    if (!userKey && !allowedList.includes(chosenModel)) {
      chosenModel = 'google/gemini-2.0-flash-001';
    }

    const result = await runWebSearchPastExamsTool({
      body,
      activeKey,
      chosenModel
    });
    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Past exam web research failed';
    return c.json({ error: message }, 500);
  }
});

// Tool 4..8 Orchestrator: Multi-Tool Question Compiler (worker/tools/orchestrator.ts)
app.post('/api/generate-questions', async (c) => {
  try {
    const body = (await c.req.json()) as GenerateRequest;
    const userKey = c.req.header('X-OpenRouter-Key')?.trim();
    const sharedKey = c.env?.OPENROUTER_API_KEY?.trim();
    const activeKey = userKey || sharedKey;

    if (!userKey && sharedKey) {
      const clientIp = c.req.header('CF-Connecting-IP') || 'local-client';
      const now = Date.now();
      const record = ipRateMap.get(clientIp);
      if (record && now < record.resetAt) {
        if (record.count >= 25) {
          return c.json(
            {
              error:
                'Shared proxy rate limit reached (25 batches/hour). Add your own OpenRouter API Key in Settings for unlimited compilation.'
            },
            429
          );
        }
        record.count += 1;
      } else {
        ipRateMap.set(clientIp, { count: 1, resetAt: now + 3600_000 });
      }
    }

    const chosenModel = normalizeOpenRouterModelId(body.model || 'google/gemini-2.0-flash-001');
    const result = await runOrchestratedQuestionGeneration({
      body,
      activeKey,
      userKey,
      chosenModel
    });

    return c.json(result);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unexpected compiler error';
    return c.json({ error: message }, 500);
  }
});

export default app;
