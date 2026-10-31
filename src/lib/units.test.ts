import { describe, expect, it } from 'vitest';
import {
  formatDimension,
  parseUnitExpression,
  resolveUnit,
  verifyUnitAnalysis
} from './units';

describe('resolveUnit', () => {
  it('resolves SI base units', () => {
    expect(resolveUnit('m')?.factor).toBe(1);
    expect(resolveUnit('kg')?.factor).toBe(1);
    expect(resolveUnit('s')?.factor).toBe(1);
  });

  it('applies SI prefixes', () => {
    expect(resolveUnit('km')?.factor).toBeCloseTo(1000);
    expect(resolveUnit('mm')?.factor).toBeCloseTo(1e-3);
    expect(resolveUnit('µF')?.factor).toBeCloseTo(1e-6);
    expect(resolveUnit('kHz')?.factor).toBeCloseTo(1000);
  });

  it('does not misread "m" as milli-something or prefix "min"', () => {
    // "m" is metre (dimension L), not an empty prefixed unit.
    expect(formatDimension(resolveUnit('m')!.dim)).toContain('L');
    // "min" is minutes and must not become milli-inch.
    expect(resolveUnit('min')?.factor).toBe(60);
  });

  it('returns null for unknown symbols', () => {
    expect(resolveUnit('flurbles')).toBeNull();
    expect(resolveUnit('')).toBeNull();
  });
});

describe('parseUnitExpression', () => {
  it('parses newton as kg·m/s^2', () => {
    const n = parseUnitExpression('N')!;
    expect(n.dim).toEqual([1, 1, -2, 0, 0, 0, 0]);
  });

  it('parses compound expressions', () => {
    const r = parseUnitExpression('kg*m/s^2')!;
    expect(r.dim).toEqual([1, 1, -2, 0, 0, 0, 0]);
  });

  it('agrees with the named derived unit for the same quantity', () => {
    const joule = parseUnitExpression('J')!.dim;
    const kgm = parseUnitExpression('kg*m^2/s^2')!.dim;
    expect(kgm).toEqual(joule);
  });

  it('parses a quotient chain such as m/s', () => {
    const v = parseUnitExpression('m/s')!;
    expect(v.dim).toEqual([0, 1, -1, 0, 0, 0, 0]);
  });

  it('parses watt correctly', () => {
    expect(parseUnitExpression('W')!.dim).toEqual([1, 2, -3, 0, 0, 0, 0]);
    expect(parseUnitExpression('J/s')!.dim).toEqual([1, 2, -3, 0, 0, 0, 0]);
  });

  it('treats radians and percent as dimensionless', () => {
    expect(parseUnitExpression('rad')!.dim).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(parseUnitExpression('%')!.dim).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('returns null for garbage instead of throwing', () => {
    expect(() => parseUnitExpression('@@@')).not.toThrow();
    expect(parseUnitExpression('@@@')).toBeNull();
    expect(parseUnitExpression('')).toBeNull();
  });

  it('keeps prefixed units consistent in dimension', () => {
    expect(parseUnitExpression('kN')!.dim).toEqual(parseUnitExpression('N')!.dim);
    expect(parseUnitExpression('kN')!.factor).toBeCloseTo(1000);
  });
});

describe('formatDimension', () => {
  it('names derived dimensions when a symbol exists', () => {
    expect(formatDimension([1, 2, -2, 0, 0, 0, 0])).toContain('J');
    expect(formatDimension([1, 1, -2, 0, 0, 0, 0])).toContain('N');
  });

  it('labels dimensionless quantities', () => {
    expect(formatDimension([0, 0, 0, 0, 0, 0, 0])).toContain('dimensionless');
  });
});

describe('verifyUnitAnalysis', () => {
  it('verifies a correct claim and reports the canonical symbol', () => {
    const result = verifyUnitAnalysis({ dimension: '[M][L]^2[T]^-2', siUnit: 'Joules (J)' });
    expect(result.verdict).toBe('verified');
    expect(result.canonicalUnit).toBe('J');
  });

  it('finds the unit inside a parenthesised symbol', () => {
    const result = verifyUnitAnalysis({ siUnit: 'Newtons (N)' });
    expect(result.verdict).toBe('verified');
    expect(result.canonicalUnit).toBe('N');
  });

  it('marks unparseable units as unverifiable rather than claiming success', () => {
    const result = verifyUnitAnalysis({ siUnit: 'widgets per fortnight' });
    expect(result.verdict).toBe('unverifiable');
    expect(result.message.toLowerCase()).toContain('could not be verified');
  });

  it('handles missing fields without throwing', () => {
    expect(() => verifyUnitAnalysis({})).not.toThrow();
    expect(verifyUnitAnalysis({}).verdict).toBe('unverifiable');
  });

  it('detects a claimed unit whose dimension differs from a compound expression', () => {
    // A student-facing guard: "W" is power, "J" is energy — they must not be conflated.
    const asPower = parseUnitExpression('W')!.dim;
    const asEnergy = parseUnitExpression('J')!.dim;
    expect(asPower).not.toEqual(asEnergy);
  });
});
