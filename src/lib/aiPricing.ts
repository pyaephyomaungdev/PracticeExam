export interface ModelPricingInfo {
  id: string;
  name: string;
  provider: string;
  costTier: string;
  inputPer1M: number; // USD per 1M input tokens
  outputPer1M: number; // USD per 1M output tokens
  contextLength?: number;
  supportsVision: boolean;
  recommended?: boolean;
}

export const DEFAULT_MODEL_ID = 'google/gemini-2.5-flash';

// Bare minimum fallback ONLY used if user is completely offline before network response
export const FALLBACK_MODELS: ModelPricingInfo[] = [
  {
    id: 'google/gemini-2.5-flash',
    name: 'Google: Gemini 2.5 Flash',
    provider: 'Google',
    costTier: '$0.30 in / $2.50 out per 1M',
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    contextLength: 1048576,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'google/gemini-2.0-flash-001',
    name: 'Google: Gemini 2.0 Flash',
    provider: 'Google',
    costTier: '$0.10 in / $0.40 out per 1M',
    inputPer1M: 0.1,
    outputPer1M: 0.4,
    contextLength: 1048576,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'deepseek/deepseek-chat',
    name: 'DeepSeek: V3',
    provider: 'DeepSeek',
    costTier: '$0.14 in / $0.28 out per 1M',
    inputPer1M: 0.14,
    outputPer1M: 0.28,
    contextLength: 65536,
    supportsVision: false,
    recommended: true
  },
  {
    id: 'openai/gpt-4o-mini',
    name: 'OpenAI: GPT-4o Mini',
    provider: 'OpenAI',
    costTier: '$0.15 in / $0.60 out per 1M',
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    contextLength: 128000,
    supportsVision: true,
    recommended: true
  }
];

export const MODEL_CATALOG: ModelPricingInfo[] = FALLBACK_MODELS;

export const MODEL_ALIASES: Record<string, string> = {
  'google/gemini-2.5-flash-preview': 'google/gemini-2.5-flash',
  'google/gemini-2.5-flash': 'google/gemini-2.5-flash',
  'google/gemini-2.5-pro-preview-06-05': 'google/gemini-2.5-pro-preview',
  'google/gemini-2.0-flash': 'google/gemini-2.0-flash-001',
  'google/gemini-flash': 'google/gemini-2.0-flash-001',
  'deepseek-r1': 'deepseek/deepseek-r1',
  'deepseek-v3': 'deepseek/deepseek-chat',
  'gpt-4o': 'openai/gpt-4o',
  'gpt-4o-mini': 'openai/gpt-4o-mini'
};

export function normalizeOpenRouterModelId(modelId: string): string {
  if (!modelId) return DEFAULT_MODEL_ID;
  const trimmed = modelId.trim();
  return MODEL_ALIASES[trimmed] || trimmed;
}

const RECOMMENDED_MODEL_IDS = new Set([
  'google/gemini-2.5-flash',
  'google/gemini-2.0-flash-001',
  'google/gemini-2.5-flash-lite',
  'deepseek/deepseek-chat',
  'deepseek/deepseek-r1',
  'openai/gpt-4o-mini',
  'meta-llama/llama-3.3-70b-instruct',
  'anthropic/claude-3.5-haiku',
  'google/gemini-2.0-flash-lite-preview-02-05:free'
]);

const CACHE_STORAGE_KEY = 'openrouter_live_models_cache_v3';
let cachedLiveModels: ModelPricingInfo[] | null = null;

/**
 * Fetches real-time models directly from OpenRouter's official API
 * Reference: https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties
 */
export async function fetchOpenRouterModelCatalog(): Promise<ModelPricingInfo[]> {
  if (cachedLiveModels && cachedLiveModels.length > 0) return cachedLiveModels;

  // Try reading from localStorage first for instant initial render
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const stored = localStorage.getItem(CACHE_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          cachedLiveModels = parsed;
        }
      }
    } catch {}
  }

  try {
    let resp = await fetch('https://openrouter.ai/api/v1/models');
    if (!resp.ok) {
      // Fallback through proxy route if direct browser fetch is blocked by privacy plugins
      resp = await fetch('/api/models');
    }
    if (!resp.ok) return cachedLiveModels || FALLBACK_MODELS;

    const json = (await resp.json()) as {
      data?: Array<{
        id: string;
        name: string;
        description?: string;
        context_length?: number;
        pricing?: { prompt?: string; completion?: string };
        architecture?: { modality?: string; input_modalities?: string[] };
      }>;
    };

    if (!Array.isArray(json.data) || json.data.length === 0) {
      return cachedLiveModels || FALLBACK_MODELS;
    }

    const recommendedList: ModelPricingInfo[] = [];
    const othersList: ModelPricingInfo[] = [];

    for (const item of json.data) {
      if (!item.id) continue;
      const inPerToken = parseFloat(item.pricing?.prompt || '0') || 0;
      const outPerToken = parseFloat(item.pricing?.completion || '0') || 0;
      if (inPerToken < 0 || outPerToken < 0) continue;

      const inputPer1M = Number((inPerToken * 1_000_000).toFixed(4));
      const outputPer1M = Number((outPerToken * 1_000_000).toFixed(4));
      const isFree = inputPer1M === 0 && outputPer1M === 0;
      const rawProvider = item.id.split('/')[0] || 'OpenRouter';
      const provider = rawProvider.charAt(0).toUpperCase() + rawProvider.slice(1);
      const isRecommended = RECOMMENDED_MODEL_IDS.has(item.id);
      const isVision = Boolean(
        item.architecture?.input_modalities?.includes('image') ||
        item.architecture?.modality?.includes('image')
      );

      const entry: ModelPricingInfo = {
        id: item.id,
        name: item.name || item.id,
        provider,
        costTier: isFree
          ? 'Free ($0.00)'
          : `$${inputPer1M.toFixed(2)} in / $${outputPer1M.toFixed(2)} out per 1M`,
        inputPer1M,
        outputPer1M,
        contextLength: item.context_length,
        supportsVision: isVision,
        recommended: isRecommended
      };

      if (isRecommended) {
        recommendedList.push(entry);
      } else {
        othersList.push(entry);
      }
    }

    // Sort recommended models by priority
    const priorityOrder = Array.from(RECOMMENDED_MODEL_IDS);
    recommendedList.sort((a, b) => priorityOrder.indexOf(a.id) - priorityOrder.indexOf(b.id));

    // Sort others alphabetically by provider then model name
    othersList.sort((a, b) => a.id.localeCompare(b.id));

    cachedLiveModels = [...recommendedList, ...othersList];

    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(cachedLiveModels));
      } catch {}
    }

    return cachedLiveModels;
  } catch (err) {
    console.warn('Could not fetch real-time OpenRouter models:', err);
    return cachedLiveModels || FALLBACK_MODELS;
  }
}

export interface TokenCostEstimate {
  model: ModelPricingInfo;
  batchCount: number;
  sourceTokens: number;
  webSearchTokens: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  inputCostUsd: number;
  outputCostUsd: number;
  totalCostUsd: number;
}

export function resolveModelInfo(
  modelId: string,
  catalog: ModelPricingInfo[] = FALLBACK_MODELS
): ModelPricingInfo {
  const normalizedId = normalizeOpenRouterModelId(modelId);
  const found = catalog.find((m) => m.id === normalizedId || m.id === modelId);
  if (found) return found;
  const isFree = normalizedId.endsWith(':free');
  const rawProvider = normalizedId.split('/')[0] || 'Custom';
  return {
    id: normalizedId,
    name: normalizedId,
    provider: rawProvider.charAt(0).toUpperCase() + rawProvider.slice(1),
    costTier: isFree ? 'Free ($0.00)' : 'Custom (~$0.15 in / $0.50 out per 1M)',
    inputPer1M: isFree ? 0 : 0.15,
    outputPer1M: isFree ? 0 : 0.5,
    supportsVision: true
  };
}

export function estimateBankCompilationCost(params: {
  charCount: number;
  imageCount: number;
  targetQuestionCount: number;
  modelId: string;
  enableWebSearch?: boolean;
  catalog?: ModelPricingInfo[];
}): TokenCostEstimate {
  const model = resolveModelInfo(params.modelId, params.catalog);

  const safeQuestions = Math.max(100, params.targetQuestionCount || 100);
  // Roughly 1 token per 4 characters of English/mixed text, plus ~900 tokens per image
  const rawTextTokens = Math.ceil(Math.max(params.charCount, 400) / 4);
  const imageTokens = params.imageCount * 900;
  const sourceTokens = rawTextTokens + imageTokens;

  // Number of batch calls (10 questions per batch chunk to prevent JSON output truncation)
  const batchCount = Math.max(1, Math.ceil(safeQuestions / 10));
  const systemPromptTokensPerBatch = 480;

  // Single pre-compilation web research pass ("Search Once, Compile Batches")
  const webSearchInputTokens = params.enableWebSearch ? 1200 + batchCount * 350 : 0;
  const webSearchOutputTokens = params.enableWebSearch ? 650 : 0;
  const webSearchTokens = webSearchInputTokens + webSearchOutputTokens;

  // Input tokens = source tokens distributed across chunks + system prompt per batch + web research context
  const inputTokens = sourceTokens + batchCount * systemPromptTokensPerBatch + webSearchInputTokens;

  // Output tokens: ~185 tokens per structured JSON question (prompt + options + 3-step derivation) + research digest
  const outputTokens = safeQuestions * 185 + webSearchOutputTokens;
  const totalTokens = inputTokens + outputTokens;

  const inputCostUsd = (inputTokens / 1_000_000) * model.inputPer1M;
  const outputCostUsd = (outputTokens / 1_000_000) * model.outputPer1M;
  const totalCostUsd = inputCostUsd + outputCostUsd;

  return {
    model,
    batchCount,
    sourceTokens,
    webSearchTokens,
    inputTokens,
    outputTokens,
    totalTokens,
    inputCostUsd,
    outputCostUsd,
    totalCostUsd
  };
}
