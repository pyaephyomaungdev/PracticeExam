import { describe, expect, it } from 'vitest';
import { FREE_MODEL_LIMITS, isFreeModelId } from './freeModels';

/**
 * Free-model detection decides three things that all cost the student something when wrong:
 * whether a shared-key request is allowed, whether the compiler fans out to sub-agents, and how
 * fast batches are paced. A `$0` endpoint that is mistaken for paid burns a 20/min budget at
 * full speed; a paid one mistaken for free fans out and is billed twice.
 */
describe('isFreeModelId', () => {
  it('recognises the suffixed free variants OpenRouter publishes', () => {
    expect(isFreeModelId('google/gemma-4-31b-it:free')).toBe(true);
    expect(isFreeModelId('thinkingmachines/inkling:free')).toBe(true);
  });

  it('recognises zero-priced endpoints that carry no :free suffix', () => {
    // The router endpoint and the stealth preview are billed at $0 with a plain id. Checking
    // only the suffix classified them as paid, which is what made them unusable in practice.
    expect(isFreeModelId('openrouter/free')).toBe(true);
  });

  it('is case- and whitespace-insensitive', () => {
    expect(isFreeModelId('  Google/Gemma-4-31B-IT:FREE  ')).toBe(true);
    expect(isFreeModelId(' OpenRouter/Free ')).toBe(true);
  });

  it('does not treat paid models as free', () => {
    expect(isFreeModelId('google/gemini-3.8-flash')).toBe(false);
    expect(isFreeModelId('deepseek/deepseek-v4.1-flash')).toBe(false);
    // Batch variants are a different (cheaper) endpoint, not a free one.
    expect(isFreeModelId('anthropic/claude-haiku-5.5:batch')).toBe(false);
  });

  it('handles empty and missing ids', () => {
    expect(isFreeModelId('')).toBe(false);
    expect(isFreeModelId(undefined)).toBe(false);
    expect(isFreeModelId(null)).toBe(false);
  });
});

describe('FREE_MODEL_LIMITS', () => {
  it('states the documented limits the UI quotes', () => {
    // Matches OpenRouter's published free-tier table: 20/min, 50/day, 1000/day above the
    // lifetime-credit threshold. The UI and the pacing both cite these numbers.
    expect(FREE_MODEL_LIMITS.requestsPerMinute).toBe(20);
    expect(FREE_MODEL_LIMITS.requestsPerDay).toBe(50);
    expect(FREE_MODEL_LIMITS.requestsPerDayWithCredits).toBe(1000);
  });

  it('keeps the compiler pacing inside the per-minute limit', () => {
    // 60s / minSpacingMs must not exceed requests-per-minute, or a compile rate-limits itself.
    expect(60_000 / FREE_MODEL_LIMITS.minSpacingMs).toBeLessThanOrEqual(
      FREE_MODEL_LIMITS.requestsPerMinute
    );
  });
});
