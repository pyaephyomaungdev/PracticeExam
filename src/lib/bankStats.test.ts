import { describe, expect, it } from 'vitest';
import { nextCostUsd } from './bankStats';

describe('nextCostUsd (plan 018 spend ledger)', () => {
  it('accumulates onto an existing total', () => {
    expect(nextCostUsd(0.0021, 0.0007)).toBeCloseTo(0.0028);
  });

  it('treats a missing total as zero', () => {
    expect(nextCostUsd(undefined, 0.5)).toBe(0.5);
    expect(nextCostUsd(0, 0.5)).toBe(0.5);
  });

  it('ignores non-positive and non-finite deltas', () => {
    expect(nextCostUsd(1, 0)).toBe(1);
    expect(nextCostUsd(1, -3)).toBe(1);
    expect(nextCostUsd(1, NaN)).toBe(1);
    expect(nextCostUsd(1, Infinity)).toBe(1);
  });

  it('never inherits a nonsensical negative stored total', () => {
    expect(nextCostUsd(-5, 0.5)).toBe(0.5);
  });
});
