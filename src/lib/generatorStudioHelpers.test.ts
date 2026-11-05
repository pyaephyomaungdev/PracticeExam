import { describe, it, expect } from 'vitest';
import {
  renderCliProgressBar,
  subAgentOptions,
  subAgentShortName,
  SUB_AGENT_TEXT_MODELS,
  QUESTION_TYPE_OPTIONS
} from './generatorStudioHelpers';
import type { ModelPricingInfo } from './aiPricing';

describe('renderCliProgressBar', () => {
  it('renders an empty bar at zero progress', () => {
    const bar = renderCliProgressBar(0, 10);
    expect(bar).toContain('0% (0/10 Qs)');
    expect(bar).toContain('░');
    expect(bar).not.toContain('█');
  });

  it('renders a full bar at completion', () => {
    const bar = renderCliProgressBar(10, 10);
    expect(bar).toContain('100% (10/10 Qs)');
    expect(bar).toContain('█');
    expect(bar).not.toContain('░');
  });

  it('clamps percentage to 100 when current exceeds total', () => {
    expect(renderCliProgressBar(15, 10)).toContain('100%');
  });

  it('guards against a zero total (no divide-by-zero)', () => {
    const bar = renderCliProgressBar(0, 0);
    expect(bar).toContain('% (0/1 Qs)');
  });

  it('honors a custom bar length', () => {
    const bar = renderCliProgressBar(1, 2, 4);
    // 50% of 4 = 2 filled, 2 empty
    expect(bar.match(/█/g)?.length).toBe(2);
    expect(bar.match(/░/g)?.length).toBe(2);
  });
});

describe('subAgentShortName', () => {
  it('returns the friendly label for a known model', () => {
    expect(subAgentShortName('openai/gpt-5-nano')).toBe('GPT-5 Nano');
  });

  it('falls back to a normalized id for unknown models', () => {
    expect(subAgentShortName('some/unknown-model')).toBe('some/unknown-model');
  });
});

describe('subAgentOptions', () => {
  it('builds a price line from the catalog when pricing is known', () => {
    const catalog: ModelPricingInfo[] = [
      {
        id: 'openai/gpt-5-nano',
        inputPer1M: 0.1,
        outputPer1M: 0.4,
        priceKnown: true
      } as ModelPricingInfo
    ];
    const opts = subAgentOptions([{ value: 'openai/gpt-5-nano', label: 'GPT-5 Nano' }], catalog);
    expect(opts[0].value).toBe('openai/gpt-5-nano');
    expect(opts[0].description).toContain('in');
    expect(opts[0].description).toContain('out per 1M');
  });

  it('shows "Price unavailable" when the model is not in the catalog', () => {
    const opts = subAgentOptions([{ value: 'x/y', label: 'XY' }], []);
    expect(opts[0].description).toBe('Price unavailable');
  });

  it('appends the capability note when present', () => {
    const opts = subAgentOptions([{ value: 'x/y', label: 'XY', note: 'image' }], []);
    expect(opts[0].description).toContain('· image');
  });
});

describe('static descriptors', () => {
  it('ships eight question-type options with unique ids', () => {
    const ids = QUESTION_TYPE_OPTIONS.map((o) => o.id);
    expect(ids).toHaveLength(8);
    expect(new Set(ids).size).toBe(8);
  });

  it('includes gemini flash-lite in the text sub-agent list', () => {
    expect(SUB_AGENT_TEXT_MODELS.some((m) => m.value.includes('gemini-2.5-flash-lite'))).toBe(true);
  });
});
