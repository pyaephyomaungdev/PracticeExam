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
  /**
   * False when the model is not in the live catalog, so `inputPer1M`/`outputPer1M` are a guess.
   * Undefined means the price came from the catalog.
   */
  priceKnown?: boolean;
  /** True for zero-priced endpoints, including the ones whose id has no `:free` suffix. */
  isFree?: boolean;
  /** True when the endpoint accepts OpenAI-style `tools`, so chat's tool loop can be offered. */
  supportsTools?: boolean;
}

/**
 * USD per 1M tokens, formatted the way OpenRouter shows them: `$0.30`, `$0.075`, `$0.2574`.
 *
 * Two decimals is the floor, four is the ceiling for normal prices, so a sub-dollar price is never
 * rounded into a different number. Sub-cent prices keep at least four decimals so they do not read
 * as `$0.00`.
 */
export function formatPrice(perMillion: number): string {
  if (perMillion === 0) return 'Free';
  const trimTo = (fixed: string, minDecimals: number): string => {
    const [whole, dec = ''] = fixed.split('.');
    let d = dec;
    while (d.length > minDecimals && d.endsWith('0')) d = d.slice(0, -1);
    return `${whole}.${d.padEnd(minDecimals, '0')}`;
  };
  if (perMillion < 0.01) return `$${trimTo(perMillion.toFixed(6), 4)}`;
  return `$${trimTo(perMillion.toFixed(4), 2)}`;
}

export const DEFAULT_MODEL_ID = 'google/gemini-3.8-flash';
export const DEFAULT_SUB_AGENT_MODEL_ID = 'deepseek/deepseek-v4.1-flash';
/**
 * Default for scanned-PDF OCR and image reading. It must accept images: OCR used to start on
 * DEFAULT_SUB_AGENT_MODEL_ID (text-only DeepSeek) while the picker displayed its first option,
 * so page images went to a model that cannot see them. Keep this the first entry of
 * SUB_AGENT_VISION_MODELS (generatorStudioHelpers.ts).
 */
export const DEFAULT_VISION_SUB_AGENT_MODEL_ID = 'google/gemini-2.5-flash-lite';

// Bare minimum fallback ONLY used if user is completely offline before network response
export const FALLBACK_MODELS: ModelPricingInfo[] = [
  {
    id: 'google/gemini-3.8-flash',
    name: 'Google: Gemini 3.8 Flash',
    provider: 'Google',
    costTier: '$0.83 in / $4.12 out',
    inputPer1M: 0.83,
    outputPer1M: 4.12,
    contextLength: 1048576,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'deepseek/deepseek-v4.1-flash',
    name: 'DeepSeek: V4.1 Flash',
    provider: 'DeepSeek',
    costTier: '$0.04 in / $0.50 out',
    inputPer1M: 0.04,
    outputPer1M: 0.5,
    contextLength: 1048576,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'openai/gpt-6-luna',
    name: 'OpenAI: GPT-6 Luna',
    provider: 'OpenAI',
    costTier: '$0.10 in / $0.50 out',
    inputPer1M: 0.1,
    outputPer1M: 0.5,
    contextLength: 1050000,
    supportsVision: true,
    recommended: true
  },
  {
    id: 'anthropic/claude-haiku-5.5',
    name: 'Anthropic: Claude Haiku 5.5',
    provider: 'Anthropic',
    costTier: '$0.10 in / $0.50 out',
    inputPer1M: 0.1,
    outputPer1M: 0.5,
    contextLength: 1000000,
    supportsVision: true,
    recommended: false
  },
  {
    id: 'openai/gpt-6.1-terra',
    name: 'OpenAI: GPT-6.1 Terra',
    provider: 'OpenAI',
    costTier: '$1.00 in / $5.00 out',
    inputPer1M: 1.0,
    outputPer1M: 5.0,
    contextLength: 1050000,
    supportsVision: true,
    recommended: false
  },
  {
    id: 'google/gemini-4-argon',
    name: 'Google: Gemini 4 Argon',
    provider: 'Google',
    costTier: '$2.00 in / $10.00 out',
    inputPer1M: 2.0,
    outputPer1M: 10.0,
    contextLength: 1048576,
    supportsVision: true,
    recommended: false
  },
  {
    id: 'google/gemini-2.5-flash',
    name: 'Google: Gemini 2.5 Flash (legacy)',
    provider: 'Google',
    costTier: '$0.30 in / $2.50 out',
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    contextLength: 1048576,
    supportsVision: true,
    recommended: false
  }
];

export const MODEL_CATALOG: ModelPricingInfo[] = FALLBACK_MODELS;

export const MODEL_ALIASES: Record<string, string> = {
  'google/gemini-2.5-flash-preview': 'google/gemini-2.5-flash',
  'google/gemini-2.5-flash': 'google/gemini-2.5-flash',
  'google/gemini-2.5-pro-preview-06-05': 'google/gemini-2.5-pro-preview',
  'google/gemini-2.0-flash-001': 'google/gemini-2.5-flash',
  'google/gemini-2.0-flash': 'google/gemini-2.5-flash',
  'google/gemini-flash': 'google/gemini-2.5-flash',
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
  'google/gemini-2.5-flash-lite',
  'deepseek/deepseek-chat',
  'openai/gpt-4o-mini',
  'meta-llama/llama-3.3-70b-instruct'
]);

// Bumped when the parsing changed (free/tools capabilities added): older entries lack them.
const CACHE_STORAGE_KEY = 'openrouter_live_models_cache_v5';
let cachedLiveModels: ModelPricingInfo[] | null = null;
/** The catalog request in flight, shared by every caller until it settles. */
let pendingCatalog: Promise<ModelPricingInfo[]> | null = null;
/** When the last download failed; callers get the fallback list without a new request. */
let catalogFailedAt = 0;
/** How long a failed download is remembered, so offline does not retry on every keystroke. */
export const CATALOG_FAILURE_RETRY_MS = 60_000;

/**
 * Fetches real-time models directly from OpenRouter's official API
 * Reference: https://openrouter.ai/docs/api/api-reference/models/list-all-models-and-their-properties
 *
 * The catalog is a large download. Concurrent callers share one request, and a failure is
 * remembered for CATALOG_FAILURE_RETRY_MS: the studio re-rendered on every keystroke and each
 * render could start another full download on slow mobile data.
 */
export function fetchOpenRouterModelCatalog(): Promise<ModelPricingInfo[]> {
  if (cachedLiveModels && cachedLiveModels.length > 0) return Promise.resolve(cachedLiveModels);
  if (pendingCatalog) return pendingCatalog;
  if (catalogFailedAt && Date.now() - catalogFailedAt < CATALOG_FAILURE_RETRY_MS) {
    return Promise.resolve(cachedLiveModels || FALLBACK_MODELS);
  }
  pendingCatalog = downloadOpenRouterModelCatalog().finally(() => {
    pendingCatalog = null;
  });
  return pendingCatalog;
}

/** Test seam: forget the in-memory catalog, the shared request and the failure time. */
export function resetModelCatalogCacheForTests(): void {
  cachedLiveModels = null;
  pendingCatalog = null;
  catalogFailedAt = 0;
}

async function downloadOpenRouterModelCatalog(): Promise<ModelPricingInfo[]> {
  const failed = () => {
    catalogFailedAt = Date.now();
    return cachedLiveModels || FALLBACK_MODELS;
  };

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
    let resp: Response | null = null;
    try {
      resp = await fetch('https://openrouter.ai/api/v1/models');
    } catch {
      // A blocked request (CSP, privacy extension) or no network rejects instead of returning
      // a response; it must still reach the proxy below.
      resp = null;
    }
    if (!resp || !resp.ok) {
      // Fallback through proxy route if direct browser fetch is blocked by privacy plugins
      resp = await fetch('/api/models');
    }
    if (!resp.ok) return failed();

    const json = (await resp.json()) as {
      data?: Array<{
        id: string;
        name: string;
        description?: string;
        context_length?: number;
        pricing?: { prompt?: string; completion?: string };
        architecture?: { modality?: string; input_modalities?: string[] };
        supported_parameters?: string[];
      }>;
    };

    if (!Array.isArray(json.data) || json.data.length === 0) {
      return failed();
    }

    const recommendedList: ModelPricingInfo[] = [];
    const othersList: ModelPricingInfo[] = [];

    for (const item of json.data) {
      if (!item.id) continue;
      const inPerToken = parseFloat(item.pricing?.prompt || '0') || 0;
      const outPerToken = parseFloat(item.pricing?.completion || '0') || 0;
      if (inPerToken < 0 || outPerToken < 0) continue;

      // Per-token → per-1M. Rounding only strips float noise (0.30000000000000004); it never
      // drops real digits, so the displayed price matches OpenRouter's own.
      const inputPer1M = Number((inPerToken * 1_000_000).toFixed(6));
      const outputPer1M = Number((outPerToken * 1_000_000).toFixed(6));
      const isFree = inputPer1M === 0 && outputPer1M === 0;
      const rawProvider = item.id.split('/')[0] || 'OpenRouter';
      const provider = rawProvider.charAt(0).toUpperCase() + rawProvider.slice(1);
      const isRecommended = RECOMMENDED_MODEL_IDS.has(item.id);
      const isVision = Boolean(
        item.architecture?.input_modalities?.includes('image') ||
        item.architecture?.modality?.includes('image')
      );
      /**
       * Free is decided by price, not by the `:free` suffix.
       *
       * `openrouter/free` and the `stealth/*` previews are billed at $0.00 with no suffix, so a
       * suffix-only test showed them as paid: no "Free" badge, no free-tier notice, and the
       * compiler paced them like a paid model.
       */
      const isFreeEntry = isFree || item.id.endsWith(':free');
      const supportsTools = Boolean(item.supported_parameters?.includes('tools'));

      const entry: ModelPricingInfo = {
        id: item.id,
        name: item.name || item.id,
        provider,
        costTier: isFree
          ? 'Free'
          : `${formatPrice(inputPer1M)} in / ${formatPrice(outputPer1M)} out`,
        inputPer1M,
        outputPer1M,
        contextLength: item.context_length,
        supportsVision: isVision,
        recommended: isRecommended,
        isFree: isFreeEntry,
        supportsTools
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

    catalogFailedAt = 0;
    return cachedLiveModels;
  } catch (err) {
    console.warn('Could not fetch real-time OpenRouter models:', err);
    return failed();
  }
}

/** Resolves a model, preferring a live catalog, then the bundled fallbacks, then a live fetch. */
export async function resolveModelInfoAsync(modelId: string): Promise<ModelPricingInfo> {
  const live = await fetchOpenRouterModelCatalog().catch(() => FALLBACK_MODELS);
  return resolveModelInfo(modelId, live.length > 0 ? live : FALLBACK_MODELS);
}

/**
 * Whether image attachments can be sent to this model.
 *
 * An unknown model is treated as *not* vision-capable: guessing "yes" sends images to a text-only
 * endpoint, which fails with a confusing routing error after the student has already paid to
 * prepare them.
 */
export function modelSupportsVision(info: ModelPricingInfo | null | undefined): boolean {
  return Boolean(info?.supportsVision);
}

export interface TokenCostEstimate {
  model: ModelPricingInfo;
  subAgentModel: ModelPricingInfo;
  agentRoutingMode: 'multi_agent' | 'single_model';
  batchCount: number;
  sourceTokens: number;
  webSearchTokens: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  inputCostUsd: number;
  outputCostUsd: number;
  exaSearchCostUsd?: number;
  totalCostUsd: number;
  singleModelCostUsd: number;
  savedUsd: number;
  savingsPercent: number;
}

export function resolveModelInfo(
  modelId: string,
  catalog: ModelPricingInfo[] = FALLBACK_MODELS
): ModelPricingInfo {
  const normalizedId = normalizeOpenRouterModelId(modelId);
  // An empty catalog is the same situation as no catalog: the live fetch failed and nobody has a
  // list yet. Falling back to the bundled list beats reporting every known model as unknown.
  const searchable = catalog.length > 0 ? catalog : FALLBACK_MODELS;
  const found = searchable.find((m) => m.id === normalizedId || m.id === modelId);
  if (found) return found;
  const isFree = normalizedId.endsWith(':free');
  const rawProvider = normalizedId.split('/')[0] || 'Custom';
  return {
    id: normalizedId,
    name: normalizedId,
    provider: rawProvider.charAt(0).toUpperCase() + rawProvider.slice(1),
    costTier: isFree ? 'Free' : 'Price not in catalog',
    // Placeholder numbers so cost maths stays finite; the UI must not present them as a price.
    inputPer1M: isFree ? 0 : 0.15,
    outputPer1M: isFree ? 0 : 0.5,
    /**
     * Vision is unknown for an uncatalogued model, and claiming it is the dangerous direction:
     * `modelSupportsVision` gates image uploads, and answering "yes" for a text-only endpoint
     * fails with a routing error after the student has already picked their screenshots.
     */
    supportsVision: false,
    isFree,
    priceKnown: false
  };
}

/**
 * Whether a model is free, preferring the catalog flag and falling back to the id.
 *
 * Exposed so UI and worker share one answer: a `$0` router endpoint such as `openrouter/free`
 * has no `:free` suffix, and testing the suffix alone mis-prices and mis-paces it.
 */
export function isFreeModel(info: ModelPricingInfo | null | undefined, modelId?: string): boolean {
  if (info?.isFree !== undefined) return info.isFree;
  if (info && info.inputPer1M === 0 && info.outputPer1M === 0) return true;
  const id = modelId ?? info?.id ?? '';
  return id.endsWith(':free') || id.trim().toLowerCase() === 'openrouter/free';
}

/** Images the worker reads per generate request (`body.images.slice(0, 3)` in the orchestrator). */
export const IMAGES_PER_COMPILE_BATCH = 3;

/**
 * Output tokens allowed per question for each active +TOKENS prompt tool (diagram specs, hint
 * ladders, ELI5 blocks…). An estimate: the model adds these blocks only where they fit, and
 * their size varies by subject.
 */
export const PROMPT_TOOL_OUTPUT_TOKENS_PER_QUESTION = 25;

/**
 * How a compile uses uploaded images: each batch carries up to IMAGES_PER_COMPILE_BATCH of
 * them, rotating through the list (see `imagesForBatch` in compileRunner.ts).
 * `usedImages` is how many different images reach the model; `totalSends` counts every copy
 * sent, which is what the image tokens are billed on.
 */
export function compileImageUsage(
  imageCount: number,
  batchCount: number
): { perBatch: number; totalSends: number; usedImages: number } {
  const images = Math.max(0, Math.floor(imageCount) || 0);
  const batches = Math.max(1, Math.floor(batchCount) || 1);
  const perBatch = Math.min(images, IMAGES_PER_COMPILE_BATCH);
  return {
    perBatch,
    totalSends: perBatch * batches,
    usedImages: Math.min(images, IMAGES_PER_COMPILE_BATCH * batches)
  };
}

export function estimateBankCompilationCost(params: {
  charCount: number;
  imageCount: number;
  targetQuestionCount: number;
  modelId: string;
  subAgentModelId?: string;
  subAgentModels?: {
    translation?: string;
    research?: string;
    vision?: string;
  };
  agentRoutingMode?: 'multi_agent' | 'single_model';
  /**
   * Translation target languages the compile sends (0 when the output is English-only). The
   * worker translates every question into each of them. Omitted means 1.
   */
  languageCount?: number;
  /** Active +TOKENS prompt tools; each adds PROMPT_TOOL_OUTPUT_TOKENS_PER_QUESTION per question. */
  promptToolCount?: number;
  enableWebSearch?: boolean;
  catalog?: ModelPricingInfo[];
}): TokenCostEstimate {
  const model = resolveModelInfo(params.modelId, params.catalog);
  const translationSubModel = resolveModelInfo(
    params.subAgentModels?.translation || params.subAgentModelId || DEFAULT_SUB_AGENT_MODEL_ID,
    params.catalog
  );
  const researchSubModel = resolveModelInfo(
    params.subAgentModels?.research || params.subAgentModelId || DEFAULT_SUB_AGENT_MODEL_ID,
    params.catalog
  );
  const visionSubModel = resolveModelInfo(
    params.subAgentModels?.vision || DEFAULT_VISION_SUB_AGENT_MODEL_ID,
    params.catalog
  );
  const subAgentModel = translationSubModel;
  const agentRoutingMode = params.agentRoutingMode || 'multi_agent';
  const languageCount = Math.max(0, Math.floor(params.languageCount ?? 1) || 0);
  const promptToolCount = Math.max(0, Math.floor(params.promptToolCount ?? 0) || 0);

  const safeQuestions = Math.max(1, params.targetQuestionCount || 20);
  const batchCount = Math.max(1, Math.ceil(safeQuestions / 10));

  // The stratified balancer caps each batch chunk at 4,800 characters (~1,200 tokens)
  const maxChunkTokensPerBatch = 1200;
  const rawTextTokens = Math.min(
    Math.ceil(Math.max(params.charCount, 400) / 4),
    batchCount * maxChunkTokensPerBatch
  );
  // ~900 tokens per image copy. Every batch carries up to 3 images, so this grows with the
  // batch count as well as the image count.
  const imageTokens = compileImageUsage(params.imageCount, batchCount).totalSends * 900;
  const sourceTokens = rawTextTokens + imageTokens;

  const systemPromptTokensPerBatch = 650;

  // Single pre-compilation web research pass ("Search Once, Compile Batches")
  // Exa web search on OpenRouter costs ~$0.007 per search request
  const exaSearchCostUsd = params.enableWebSearch ? 0.007 : 0;
  const webSearchInputTokens = params.enableWebSearch ? 1200 + batchCount * 250 : 0;
  const webSearchOutputTokens = params.enableWebSearch ? 500 : 0;
  const webSearchTokens = webSearchInputTokens + webSearchOutputTokens;

  // Core English question + derivation output tokens, plus the structured blocks the active
  // prompt tools ask for (written by the main model).
  const coreOutputTokens =
    safeQuestions * 120 + safeQuestions * PROMPT_TOOL_OUTPUT_TOKENS_PER_QUESTION * promptToolCount;
  // Translation: the English items go in once per batch and one translation per target
  // language comes back, so only the output scales with the language count.
  const translationOutputTokens = safeQuestions * 95 * languageCount;
  const translationInputTokens = languageCount > 0 ? safeQuestions * 90 : 0;

  // Single-model baseline (everything runs on the main model)
  const singleInputTokens =
    sourceTokens + batchCount * systemPromptTokensPerBatch + webSearchInputTokens;
  const singleOutputTokens = coreOutputTokens + translationOutputTokens + webSearchOutputTokens;
  const singleModelCostUsd =
    (singleInputTokens / 1_000_000) * model.inputPer1M +
    (singleOutputTokens / 1_000_000) * model.outputPer1M +
    exaSearchCostUsd;

  // A free model never fans out to sub-agents (see the orchestrator), so its estimate is
  // single-model too — otherwise the price shown would be for work that never happens.
  if (agentRoutingMode === 'single_model' || isFreeModel(model)) {
    const inputCostUsd = (singleInputTokens / 1_000_000) * model.inputPer1M;
    const outputCostUsd = (singleOutputTokens / 1_000_000) * model.outputPer1M;
    const totalCostUsd = inputCostUsd + outputCostUsd + exaSearchCostUsd;
    return {
      model,
      subAgentModel,
      agentRoutingMode,
      batchCount,
      sourceTokens,
      webSearchTokens,
      inputTokens: singleInputTokens,
      outputTokens: singleOutputTokens,
      totalTokens: singleInputTokens + singleOutputTokens,
      inputCostUsd,
      outputCostUsd,
      exaSearchCostUsd,
      totalCostUsd,
      singleModelCostUsd,
      savedUsd: 0,
      savingsPercent: 0
    };
  }

  // Multi-Agent Routing:
  // - Main Controller handles core question synthesis & derivations
  // - Research Sub-Agent handles Web Research Digest & academic analysis
  // - Vision Sub-Agent handles image OCR if main model doesn't support vision
  // - Translation Sub-Agent handles multilingual localization
  const mainInputTokens =
    rawTextTokens +
    (model.supportsVision ? imageTokens : 0) +
    batchCount * systemPromptTokensPerBatch +
    (params.enableWebSearch ? batchCount * 250 : 0);
  const mainOutputTokens = coreOutputTokens;

  const researchInputTokens = params.enableWebSearch ? 1200 : 0;
  const researchOutputTokens = params.enableWebSearch ? webSearchOutputTokens : 0;

  const visionInputTokens = !model.supportsVision ? imageTokens : 0;

  const subInputTokens = researchInputTokens + visionInputTokens + translationInputTokens;
  const subOutputTokens = researchOutputTokens + translationOutputTokens;

  const inputTokens = mainInputTokens + subInputTokens;
  const outputTokens = mainOutputTokens + subOutputTokens;
  const totalTokens = inputTokens + outputTokens;

  const inputCostUsd =
    (mainInputTokens / 1_000_000) * model.inputPer1M +
    (researchInputTokens / 1_000_000) * researchSubModel.inputPer1M +
    (visionInputTokens / 1_000_000) * visionSubModel.inputPer1M +
    (translationInputTokens / 1_000_000) * translationSubModel.inputPer1M;

  const outputCostUsd =
    (mainOutputTokens / 1_000_000) * model.outputPer1M +
    (researchOutputTokens / 1_000_000) * researchSubModel.outputPer1M +
    (translationOutputTokens / 1_000_000) * translationSubModel.outputPer1M;

  const totalCostUsd = inputCostUsd + outputCostUsd + exaSearchCostUsd;

  const savedUsd = Math.max(0, singleModelCostUsd - totalCostUsd);
  const savingsPercent =
    singleModelCostUsd > 0 ? Math.max(0, Math.round((savedUsd / singleModelCostUsd) * 100)) : 0;

  return {
    model,
    subAgentModel,
    agentRoutingMode,
    batchCount,
    sourceTokens,
    webSearchTokens,
    inputTokens,
    outputTokens,
    totalTokens,
    inputCostUsd,
    outputCostUsd,
    exaSearchCostUsd,
    totalCostUsd,
    singleModelCostUsd,
    savedUsd,
    savingsPercent
  };
}

/**
 * Estimates the USD cost of a single Study Chat turn before sending.
 */
export function estimateChatTurnCost(params: {
  inputChars: number;
  historyChars: number;
  attachmentChars?: number;
  imageCount?: number;
  model: ModelPricingInfo;
  expectedOutputTokens?: number;
}): number {
  const {
    inputChars,
    historyChars,
    attachmentChars = 0,
    imageCount = 0,
    model,
    expectedOutputTokens = 450
  } = params;
  if (isFreeModel(model)) {
    return 0;
  }
  const systemPromptTokens = 550;
  const textTokens = Math.ceil(
    (Math.max(0, inputChars) + Math.max(0, historyChars) + Math.max(0, attachmentChars)) / 4
  );
  const imageTokens = Math.max(0, imageCount) * 850;
  const totalInputTokens = systemPromptTokens + textTokens + imageTokens;
  const inputCost = (totalInputTokens / 1_000_000) * model.inputPer1M;
  const outputCost = (expectedOutputTokens / 1_000_000) * model.outputPer1M;
  return inputCost + outputCost;
}
