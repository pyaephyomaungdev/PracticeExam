export interface ModelPricingInfo {
  id: string;
  name: string;
  provider: string;
  costTier: string;
  inputPer1M: number; // USD per 1M input tokens
  outputPer1M: number; // USD per 1M output tokens
  supportsVision: boolean;
  recommended?: boolean;
}

export const MODEL_CATALOG: ModelPricingInfo[] = [
  {
    id: 'google/gemini-2.0-flash-001',
    name: 'Gemini 2.0 Flash',
    provider: 'Google',
    costTier: '$0.10 in / $0.40 out per 1M',
    inputPer1M: 0.1,
    outputPer1M: 0.4,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'google/gemini-2.5-flash-preview',
    name: 'Gemini 2.5 Flash Preview',
    provider: 'Google',
    costTier: '$0.15 in / $0.60 out per 1M',
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'deepseek/deepseek-chat',
    name: 'DeepSeek V3',
    provider: 'DeepSeek',
    costTier: '$0.14 in / $0.28 out per 1M',
    inputPer1M: 0.14,
    outputPer1M: 0.28,
    supportsVision: false,
    recommended: true
  },
  {
    id: 'deepseek/deepseek-r1',
    name: 'DeepSeek R1 (Reasoning)',
    provider: 'DeepSeek',
    costTier: '$0.55 in / $2.19 out per 1M',
    inputPer1M: 0.55,
    outputPer1M: 2.19,
    supportsVision: false,
    recommended: true
  },
  {
    id: 'openai/gpt-4.1-mini',
    name: 'GPT-4.1 Mini',
    provider: 'OpenAI',
    costTier: '$0.40 in / $1.60 out per 1M',
    inputPer1M: 0.4,
    outputPer1M: 1.6,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'openai/gpt-4.1-nano',
    name: 'GPT-4.1 Nano',
    provider: 'OpenAI',
    costTier: '$0.10 in / $0.40 out per 1M',
    inputPer1M: 0.1,
    outputPer1M: 0.4,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'openai/gpt-4o-mini',
    name: 'GPT-4o Mini',
    provider: 'OpenAI',
    costTier: '$0.15 in / $0.60 out per 1M',
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    supportsVision: true,
    recommended: false
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct',
    name: 'Llama 3.3 70B Instruct',
    provider: 'Meta',
    costTier: '$0.12 in / $0.30 out per 1M',
    inputPer1M: 0.12,
    outputPer1M: 0.3,
    supportsVision: false,
    recommended: true
  },
  {
    id: 'meta-llama/llama-4-maverick',
    name: 'Llama 4 Maverick',
    provider: 'Meta',
    costTier: '$0.19 in / $0.49 out per 1M',
    inputPer1M: 0.19,
    outputPer1M: 0.49,
    supportsVision: true,
    recommended: false
  },
  {
    id: 'qwen/qwen-2.5-72b-instruct',
    name: 'Qwen 2.5 72B Instruct',
    provider: 'Qwen',
    costTier: '$0.13 in / $0.40 out per 1M',
    inputPer1M: 0.13,
    outputPer1M: 0.4,
    supportsVision: false,
    recommended: false
  },
  {
    id: 'anthropic/claude-3.5-haiku',
    name: 'Claude 3.5 Haiku',
    provider: 'Anthropic',
    costTier: '$0.80 in / $4.00 out per 1M',
    inputPer1M: 0.8,
    outputPer1M: 4.0,
    supportsVision: true,
    recommended: false
  },
  {
    id: 'anthropic/claude-3.7-sonnet',
    name: 'Claude 3.7 Sonnet',
    provider: 'Anthropic',
    costTier: '$3.00 in / $15.00 out per 1M',
    inputPer1M: 3.0,
    outputPer1M: 15.0,
    supportsVision: true,
    recommended: false
  },
  {
    id: 'mistralai/mistral-small-3.1-24b-instruct',
    name: 'Mistral Small 3.1 24B',
    provider: 'Mistral',
    costTier: '$0.10 in / $0.30 out per 1M',
    inputPer1M: 0.1,
    outputPer1M: 0.3,
    supportsVision: true,
    recommended: false
  },
  {
    id: 'google/gemini-2.0-flash-lite-preview-02-05:free',
    name: 'Gemini 2.0 Flash Lite (Free)',
    provider: 'Google',
    costTier: 'Free ($0.00)',
    inputPer1M: 0,
    outputPer1M: 0,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'deepseek/deepseek-chat-v3-0324:free',
    name: 'DeepSeek V3 (Free Tier)',
    provider: 'DeepSeek',
    costTier: 'Free ($0.00)',
    inputPer1M: 0,
    outputPer1M: 0,
    supportsVision: false,
    recommended: true
  }
];

let cachedLiveModels: ModelPricingInfo[] | null = null;

export async function fetchOpenRouterModelCatalog(): Promise<ModelPricingInfo[]> {
  if (cachedLiveModels) return cachedLiveModels;
  try {
    const resp = await fetch('https://openrouter.ai/api/v1/models');
    if (!resp.ok) return MODEL_CATALOG;
    const json = (await resp.json()) as {
      data?: Array<{
        id: string;
        name: string;
        pricing?: { prompt?: string; completion?: string };
        architecture?: { modality?: string };
      }>;
    };
    if (!Array.isArray(json.data) || json.data.length === 0) {
      return MODEL_CATALOG;
    }

    const curatedIds = new Set(MODEL_CATALOG.map((m) => m.id));
    const liveExtras: ModelPricingInfo[] = [];

    for (const item of json.data) {
      if (!item.id || curatedIds.has(item.id)) continue;
      const inPerToken = parseFloat(item.pricing?.prompt || '0') || 0;
      const outPerToken = parseFloat(item.pricing?.completion || '0') || 0;
      if (inPerToken < 0 || outPerToken < 0) continue;

      const inputPer1M = Number((inPerToken * 1_000_000).toFixed(4));
      const outputPer1M = Number((outPerToken * 1_000_000).toFixed(4));
      const isFree = inputPer1M === 0 && outputPer1M === 0;
      const provider = item.id.split('/')[0] || 'OpenRouter';

      liveExtras.push({
        id: item.id,
        name: item.name || item.id,
        provider,
        costTier: isFree
          ? 'Free ($0.00)'
          : `$${inputPer1M.toFixed(2)} in / $${outputPer1M.toFixed(2)} out per 1M`,
        inputPer1M,
        outputPer1M,
        supportsVision: Boolean(item.architecture?.modality?.includes('image')),
        recommended: false
      });
    }

    cachedLiveModels = [...MODEL_CATALOG, ...liveExtras];
    return cachedLiveModels;
  } catch {
    return MODEL_CATALOG;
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
  catalog: ModelPricingInfo[] = MODEL_CATALOG
): ModelPricingInfo {
  const found = catalog.find((m) => m.id === modelId);
  if (found) return found;
  const isFree = modelId.endsWith(':free');
  return {
    id: modelId,
    name: modelId,
    provider: modelId.split('/')[0] || 'Custom',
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

  // Number of batch calls (25 questions per batch chunk)
  const batchCount = Math.max(1, Math.ceil(safeQuestions / 25));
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
