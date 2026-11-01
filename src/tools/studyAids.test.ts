import { describe, expect, it } from 'vitest';
import { cleanExamStrategy, cleanMemoryAid } from './studyAids';

describe('cleanMemoryAid', () => {
  it('drops junk and keeps well-formed specs', () => {
    expect(cleanMemoryAid(null)).toBeUndefined();
    expect(cleanMemoryAid({ mnemonic: 42 })).toBeUndefined();
    expect(cleanMemoryAid({ mnemonic: ' SOH CAH TOA ', keyIdea: 'trig ratios' })).toEqual({
      mnemonic: 'SOH CAH TOA',
      keyIdea: 'trig ratios'
    });
  });
});

describe('cleanExamStrategy', () => {
  it('clamps the target time and ignores empty specs', () => {
    expect(cleanExamStrategy({})).toBeUndefined();
    expect(cleanExamStrategy({ targetSeconds: 99999, shortcut: 'x' })?.targetSeconds).toBe(1800);
    expect(cleanExamStrategy({ targetSeconds: '90', shortcut: 'Use symmetry' })).toEqual({
      targetSeconds: 90,
      shortcut: 'Use symmetry'
    });
  });
});
