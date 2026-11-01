import { describe, expect, it } from 'vitest';
import { modelSupportsVision, resolveModelInfo, type ModelPricingInfo } from './aiPricing';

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
