import { describe, expect, it } from 'vitest';
import { computeStepLayout, computeStepLevels } from './stepLayout';
import type { StepDiagramSpec } from '../db/database';

const spec = (over: Partial<StepDiagramSpec>): StepDiagramSpec => ({
  title: 'T',
  mode: 'sequential',
  steps: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
    { id: 'c', label: 'C' }
  ],
  ...over
});

describe('computeStepLevels', () => {
  it('assigns longest-path depth from roots', () => {
    const levels = computeStepLevels(
      ['a', 'b', 'c', 'd'],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'a', to: 'c' }
      ]
    );
    expect(levels.get('a')).toBe(0);
    expect(levels.get('b')).toBe(1);
    expect(levels.get('c')).toBe(2); // the a→c shortcut must not shorten b→c
    expect(levels.get('d')).toBe(0); // unreachable roots stay at 0
  });

  it('never hangs on cycles', () => {
    const levels = computeStepLevels(
      ['a', 'b'],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' }
      ]
    );
    expect(levels.size).toBe(2);
    expect(Number.isFinite(levels.get('a')!)).toBe(true);
    expect(Number.isFinite(levels.get('b')!)).toBe(true);
  });

  it('ignores edges that reference unknown steps', () => {
    const levels = computeStepLevels(['a'], [{ from: 'a', to: 'ghost' }]);
    expect(levels.get('a')).toBe(0);
  });
});

describe('computeStepLayout', () => {
  it('stacks sequential steps in one vertical column, input order', () => {
    const positions = computeStepLayout(spec({ mode: 'sequential' }));
    expect(positions.get('a')!.x).toBe(0);
    expect(positions.get('b')!.x).toBe(0);
    expect(positions.get('b')!.y).toBeGreaterThan(positions.get('a')!.y);
    expect(positions.get('c')!.y).toBeGreaterThan(positions.get('b')!.y);
  });

  it('lays graph steps into columns by depth', () => {
    const positions = computeStepLayout(
      spec({
        mode: 'graph',
        edges: [
          { from: 'a', to: 'b' },
          { from: 'a', to: 'c' }
        ]
      })
    );
    expect(positions.get('a')!.level).toBe(0);
    expect(positions.get('b')!.level).toBe(1);
    expect(positions.get('c')!.level).toBe(1);
    expect(positions.get('b')!.x).toBeGreaterThan(positions.get('a')!.x);
    expect(positions.get('b')!.y).not.toBe(positions.get('c')!.y);
  });
});
