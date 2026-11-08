import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CATALOG_FAILURE_RETRY_MS,
  PROMPT_TOOL_OUTPUT_TOKENS_PER_QUESTION,
  compileImageUsage,
  estimateBankCompilationCost,
  fetchOpenRouterModelCatalog,
  modelSupportsVision,
  resetModelCatalogCacheForTests,
  resolveModelInfo,
  type ModelPricingInfo
} from './aiPricing';

/**
 * Vision detection decides whether the composer offers image attachments.
 *
 * It is a capability gate, not a cosmetic label: guessing "yes" sends a screenshot to a text-only
 * endpoint, which fails at the provider after the image has already been prepared.
 */
const model = (over: Partial<ModelPricingInfo> = {}): ModelPricingInfo => ({
  id: 'test/model',
  name: 'Test Model',
  provider: 'Test',
  costTier: '$1.00 in / $2.00 out',
  inputPer1M: 1,
  outputPer1M: 2,
  supportsVision: false,
  ...over
});

const catalog: ModelPricingInfo[] = [
  model({ id: 'google/gemini-2.5-flash', name: 'Gemini', supportsVision: true }),
  model({ id: 'deepseek/deepseek-chat', name: 'DeepSeek', supportsVision: false }),
  model({
    id: 'meta/llama-free',
    name: 'Llama Free',
    supportsVision: true,
    inputPer1M: 0,
    outputPer1M: 0
  })
];

describe('modelSupportsVision', () => {
  it('is true for a vision model', () => {
    expect(modelSupportsVision({ ...model(), supportsVision: true })).toBe(true);
  });

  it('is false for a text-only model', () => {
    expect(modelSupportsVision({ ...model(), supportsVision: false })).toBe(false);
  });

  it('is false for null, undefined or a missing flag', () => {
    expect(modelSupportsVision(null)).toBe(false);
    expect(modelSupportsVision(undefined)).toBe(false);
  });
});

describe('resolveModelInfo with a catalog', () => {
  it('finds a vision model in the catalog', () => {
    const info = resolveModelInfo('google/gemini-2.5-flash', catalog);
    expect(modelSupportsVision(info)).toBe(true);
  });

  it('finds a text-only model in the catalog', () => {
    const info = resolveModelInfo('deepseek/deepseek-chat', catalog);
    expect(modelSupportsVision(info)).toBe(false);
  });

  it('falls back to the bundled list for a known default model', () => {
    // No catalog passed: the fallback list must still know Gemini reads images.
    expect(modelSupportsVision(resolveModelInfo('google/gemini-2.5-flash', []))).toBe(true);
  });
});

/**
 * The compile estimate (GS-09) must grow with what the compile really sends: every translation
 * language, every active +TOKENS prompt tool, and every image copy across batches.
 */
describe('estimateBankCompilationCost', () => {
  const estimate = (over: Partial<Parameters<typeof estimateBankCompilationCost>[0]> = {}) =>
    estimateBankCompilationCost({
      charCount: 20_000,
      imageCount: 0,
      targetQuestionCount: 100,
      modelId: 'google/gemini-2.5-flash',
      agentRoutingMode: 'single_model',
      languageCount: 0,
      promptToolCount: 0,
      catalog,
      ...over
    });

  it('scales translation output with the number of target languages', () => {
    const none = estimate({ languageCount: 0 });
    const one = estimate({ languageCount: 1 });
    const three = estimate({ languageCount: 3 });
    expect(one.outputTokens - none.outputTokens).toBe(100 * 95);
    expect(three.outputTokens - none.outputTokens).toBe(3 * 100 * 95);
    expect(three.totalCostUsd).toBeGreaterThan(one.totalCostUsd);
  });

  it('scales multi-agent translation output per language as well', () => {
    const multi = (languageCount: number) =>
      estimate({ agentRoutingMode: 'multi_agent', languageCount });
    expect(multi(2).outputTokens - multi(1).outputTokens).toBe(100 * 95);
  });

  it('adds the per-question allowance for each active prompt tool', () => {
    const base = estimate();
    const withTools = estimate({ promptToolCount: 4 });
    expect(withTools.outputTokens - base.outputTokens).toBe(
      100 * PROMPT_TOOL_OUTPUT_TOKENS_PER_QUESTION * 4
    );
  });

  it('bills every image copy: up to 3 images go with each batch', () => {
    const noImages = estimate();
    // 100 questions → 10 batches; 2 images ride along with every batch.
    expect(estimate({ imageCount: 2 }).sourceTokens - noImages.sourceTokens).toBe(2 * 10 * 900);
    // 40 images → only 3 per batch, 30 different images in total.
    expect(estimate({ imageCount: 40 }).sourceTokens - noImages.sourceTokens).toBe(3 * 10 * 900);
    expect(compileImageUsage(40, 10)).toEqual({ perBatch: 3, totalSends: 30, usedImages: 30 });
    expect(compileImageUsage(5, 3)).toEqual({ perBatch: 3, totalSends: 9, usedImages: 5 });
  });
});

describe('fetchOpenRouterModelCatalog', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetModelCatalogCacheForTests();
  });

  const catalogResponse = () =>
    new Response(
      JSON.stringify({
        data: [{ id: 'test/one', name: 'One', pricing: { prompt: '0', completion: '0' } }]
      }),
      { status: 200 }
    );

  it('shares one download between callers that ask at the same time', async () => {
    resetModelCatalogCacheForTests();
    const fetchMock = vi.fn(async () => catalogResponse());
    vi.stubGlobal('fetch', fetchMock);

    const [a, b, c] = await Promise.all([
      fetchOpenRouterModelCatalog(),
      fetchOpenRouterModelCatalog(),
      fetchOpenRouterModelCatalog()
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it('remembers a failed download for a minute instead of retrying on every render', async () => {
    resetModelCatalogCacheForTests();
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await fetchOpenRouterModelCatalog();
    const callsAfterFirst = fetchMock.mock.calls.length;
    const second = await fetchOpenRouterModelCatalog();

    expect(first.length).toBeGreaterThan(0); // the bundled fallback list
    expect(second).toBe(first);
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);

    vi.advanceTimersByTime(CATALOG_FAILURE_RETRY_MS + 1);
    await fetchOpenRouterModelCatalog();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(callsAfterFirst);
  });

  it('falls back to /api/models when the direct request is blocked or offline', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('https://openrouter.ai')) {
        throw new TypeError('Failed to fetch'); // what a CSP block or no network looks like
      }
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'test/proxied-model',
              name: 'Proxied Model',
              pricing: { prompt: '0.000001', completion: '0.000002' },
              architecture: { input_modalities: ['text', 'image'] }
            }
          ]
        }),
        { status: 200 }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const models = await fetchOpenRouterModelCatalog();

    expect(fetchMock).toHaveBeenCalledWith('/api/models');
    const proxied = models.find((m) => m.id === 'test/proxied-model');
    expect(proxied?.inputPer1M).toBe(1);
    expect(proxied?.outputPer1M).toBe(2);
    expect(proxied?.supportsVision).toBe(true);
  });
});
