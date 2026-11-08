import { describe, expect, it } from 'vitest';
import type { InstantiatedExamItem } from '../db/database';
import {
  averageDwellSec,
  commitDwell,
  formatDurationWords,
  paceTargetSecPerItem,
  paceVerdict,
  resumeItemIndex,
  sectionDwellSec,
  topSlowItems
} from './examPace';

describe('paceTargetSecPerItem', () => {
  it('divides the clock evenly across items', () => {
    expect(paceTargetSecPerItem(1800, 10)).toBe(180);
  });

  it('floors fractional targets', () => {
    expect(paceTargetSecPerItem(100, 3)).toBe(33);
  });

  it('returns null for untimed papers or empty papers', () => {
    expect(paceTargetSecPerItem(0, 10)).toBeNull();
    expect(paceTargetSecPerItem(1800, 0)).toBeNull();
  });
});

describe('paceVerdict', () => {
  const TIME = 1800; // 30 min
  const TOTAL = 10; // target 180s/item, tolerance 18s

  it('returns null without a clock', () => {
    expect(paceVerdict(600, 5, TOTAL, 0)).toBeNull();
    expect(paceVerdict(600, 5, 0, TIME)).toBeNull();
  });

  it('calls on_track inside the tolerance band', () => {
    // At item 4 (index+1=4), expected elapsed = 1800 * 3 / 10 = 540s.
    expect(paceVerdict(550, 4, TOTAL, TIME)).toMatchObject({ state: 'on_track' });
  });

  it('calls behind when elapsed overshoots the tolerance', () => {
    // 600s spent with only 3 items covered — 42s+ past expected.
    expect(paceVerdict(600, 4, TOTAL, TIME)).toMatchObject({
      state: 'behind',
      deltaSec: -60
    });
  });

  it('calls ahead when elapsed undershoots the tolerance', () => {
    expect(paceVerdict(480, 4, TOTAL, TIME)).toMatchObject({ state: 'ahead', deltaSec: 60 });
  });

  it('clamps the position so late items never expect negative progress', () => {
    // Negative positions clamp to the first item: no expected progress yet, zero elapsed is on pace.
    expect(paceVerdict(0, -5, TOTAL, TIME)).toMatchObject({ state: 'on_track' });
    // A few items open with the clock barely started: comfortably ahead.
    expect(paceVerdict(0, 3, TOTAL, TIME)).toMatchObject({ state: 'ahead' });
    // Still inside the final item when the clock is fully spent: the last budget has overrun.
    expect(paceVerdict(TIME, TOTAL, TOTAL, TIME)).toMatchObject({ state: 'behind' });
    // Past the end (defensive clamp): expected elapsed equals the whole clock — on track.
    expect(paceVerdict(TIME, TOTAL + 1, TOTAL, TIME)).toMatchObject({ state: 'on_track' });
  });
});

describe('commitDwell', () => {
  it('accumulates per question id without mutating the input map', () => {
    const map = { q1: 30 };
    const next = commitDwell(map, 'q1', 0, 10_000);
    expect(next).toEqual({ q1: 40 });
    expect(map).toEqual({ q1: 30 }); // input untouched — records are persisted objects
  });

  it('starts a new entry for a first-seen question', () => {
    expect(commitDwell({}, 'q2', 1000, 4999)).toEqual({ q2: 3 });
  });

  it('ignores unknown ids and non-positive spans', () => {
    const map = { q1: 5 };
    expect(commitDwell(map, undefined, 0, 9999)).toBe(map);
    expect(commitDwell(map, 'q1', 5000, 5000)).toBe(map);
    expect(commitDwell(map, 'q1', 6000, 5000)).toBe(map);
    expect(commitDwell(map, '', 0, 9999)).toBe(map);
  });
});

describe('topSlowItems', () => {
  const items = [
    { questionId: 'a', topic: 'Algebra' },
    { questionId: 'b', topic: 'Geometry' },
    { questionId: 'c', topic: 'Trig' },
    { questionId: 'd', topic: 'Logic' }
  ] as unknown as InstantiatedExamItem[];

  it('ranks the heaviest dwell first and caps the list', () => {
    const rows = topSlowItems({ a: 12, b: 200, c: 45, d: 3 }, items, 2);
    expect(rows.map((r) => r.questionId)).toEqual(['b', 'c']);
    expect(rows[0]).toMatchObject({ index: 2, topic: 'Geometry', dwellSec: 200 });
  });

  it('hides never-opened items and tolerates a missing map', () => {
    expect(topSlowItems({ a: 0, b: 9 }, items, 3).map((r) => r.questionId)).toEqual(['b']);
    expect(topSlowItems(undefined, items, 3)).toEqual([]);
  });
});

describe('averageDwellSec', () => {
  it('averages across opened items', () => {
    expect(averageDwellSec({ a: 10, b: 21, c: 5 })).toBe(12);
  });

  it('returns null without data', () => {
    expect(averageDwellSec(undefined)).toBeNull();
    expect(averageDwellSec({})).toBeNull();
  });
});

describe('sectionDwellSec', () => {
  const items = [
    { questionId: 'a', sectionId: 'A' },
    { questionId: 'b', sectionId: 'A' },
    { questionId: 'c', sectionId: 'B' },
    { questionId: 'a', sectionId: 'A' }
  ];

  it('sums dwell over the section, counting a repeated question once', () => {
    expect(sectionDwellSec({ a: 30, b: 45, c: 600 }, items, 'A')).toBe(75);
    expect(sectionDwellSec({ a: 30, b: 45, c: 600 }, items, 'B')).toBe(600);
  });

  it('returns 0 without a map, a section, or any time yet', () => {
    expect(sectionDwellSec(undefined, items, 'A')).toBe(0);
    expect(sectionDwellSec({ a: 30 }, items, undefined)).toBe(0);
    expect(sectionDwellSec({}, items, 'B')).toBe(0);
  });
});

describe('resumeItemIndex', () => {
  it('reopens the saved question, clamped to the paper', () => {
    expect(resumeItemIndex(4, 10)).toBe(4);
    expect(resumeItemIndex(25, 10)).toBe(9);
    expect(resumeItemIndex(-3, 10)).toBe(0);
    expect(resumeItemIndex(2.7, 10)).toBe(2);
  });

  it('falls back to the first question for legacy rows, bad values and empty papers', () => {
    expect(resumeItemIndex(undefined, 10)).toBe(0);
    expect(resumeItemIndex(Number.NaN, 10)).toBe(0);
    expect(resumeItemIndex(3, 0)).toBe(0);
  });
});

describe('formatDurationWords', () => {
  it('reads like a person would say it', () => {
    expect(formatDurationWords(180)).toBe('3 min');
    expect(formatDurationWords(150)).toBe('2 min 30 sec');
    expect(formatDurationWords(45)).toBe('45 sec');
    expect(formatDurationWords(0)).toBe('0 sec');
  });
});
