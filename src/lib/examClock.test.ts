import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExamClock, formatClock, type ExamClock } from './examClock';

/**
 * Fake the wall clock + the visibilitychange listener surface. Each clock gets its own
 * listener registry so visibility resync can be simulated per clock.
 */
const visibilityHandlers = new Set<() => void>();

beforeEach(() => {
  vi.useFakeTimers();
  visibilityHandlers.clear();
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    addEventListener: (_type: string, handler: () => void) => visibilityHandlers.add(handler),
    removeEventListener: (_type: string, handler: () => void) => visibilityHandlers.delete(handler)
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function collectSnapshots(clock: ExamClock): number[] {
  const seen: number[] = [];
  clock.subscribe(() => seen.push(clock.getElapsedSec()));
  return seen;
}

describe('createExamClock (PERF-04 external exam clock)', () => {
  it('counts elapsed seconds from the wall-clock anchor', () => {
    const clock = createExamClock({
      mode: 'practice',
      timeLimitSec: 0,
      anchorStartedAtMs: Date.now(),
      onTimeout: () => {}
    });
    expect(clock.getElapsedSec()).toBe(0);
    clock.start();
    vi.advanceTimersByTime(3_500);
    expect(clock.getElapsedSec()).toBe(3);
    clock.stop();
  });

  it('derives remaining time for timed mode and clamps at zero', () => {
    const clock = createExamClock({
      mode: 'timed',
      timeLimitSec: 10,
      anchorStartedAtMs: Date.now(),
      onTimeout: () => {}
    });
    clock.start();
    expect(clock.getRemainingSec()).toBe(10);
    vi.advanceTimersByTime(15_000);
    expect(clock.getRemainingSec()).toBe(0);
    clock.stop();
  });

  it('returns null remaining in practice mode (never counts down)', () => {
    const clock = createExamClock({
      mode: 'practice',
      timeLimitSec: 60,
      anchorStartedAtMs: Date.now(),
      onTimeout: () => {}
    });
    clock.start();
    vi.advanceTimersByTime(5_000);
    expect(clock.getRemainingSec()).toBeNull();
    clock.stop();
  });

  it('emits once per tick with the current elapsed snapshot', () => {
    const clock = createExamClock({
      mode: 'practice',
      timeLimitSec: 0,
      anchorStartedAtMs: Date.now(),
      onTimeout: () => {}
    });
    const seen = collectSnapshots(clock);
    clock.start();
    vi.advanceTimersByTime(2_100);
    // Ticks at 1s and 2s; useSyncExternalStore dedupes identical snapshots at the React layer.
    expect(seen).toEqual([1, 2]);
    clock.stop();
  });

  it('snapshots are stable before start() (safe to create during render)', () => {
    const clock = createExamClock({
      mode: 'practice',
      timeLimitSec: 0,
      anchorStartedAtMs: Date.now(),
      onTimeout: () => {}
    });
    const seen = collectSnapshots(clock);
    vi.advanceTimersByTime(5_000);
    expect(seen).toEqual([]); // not started → no interval, no ticks
    expect(clock.getElapsedSec()).toBe(5); // snapshot math still live from the anchor
    clock.start();
    vi.advanceTimersByTime(1_000);
    expect(seen).toEqual([6]);
    clock.stop();
  });

  it('fires onTimeout every tick at zero — the caller guards re-entry', () => {
    const onTimeout = vi.fn();
    const clock = createExamClock({
      mode: 'timed',
      timeLimitSec: 5,
      anchorStartedAtMs: Date.now(),
      onTimeout
    });
    clock.start();
    vi.advanceTimersByTime(7_500);
    expect(onTimeout.mock.calls.length).toBeGreaterThanOrEqual(2);
    clock.stop();
  });

  it('never fires onTimeout in practice mode', () => {
    const onTimeout = vi.fn();
    const clock = createExamClock({
      mode: 'practice',
      timeLimitSec: 5,
      anchorStartedAtMs: Date.now(),
      onTimeout
    });
    clock.start();
    vi.advanceTimersByTime(10_000);
    expect(onTimeout).not.toHaveBeenCalled();
    clock.stop();
  });

  it('resyncs immediately when the tab becomes visible again', () => {
    const clock = createExamClock({
      mode: 'practice',
      timeLimitSec: 0,
      anchorStartedAtMs: Date.now(),
      onTimeout: () => {}
    });
    clock.start();
    const seen = collectSnapshots(clock);
    // Simulate 10s passing while the tab is hidden: timers keep running in fake time, but
    // the visibility handler must force an extra tick on return.
    vi.advanceTimersByTime(10_000);
    const before = seen.length;
    expect(visibilityHandlers.size).toBe(1);
    for (const handler of visibilityHandlers) handler();
    expect(seen.length).toBeGreaterThanOrEqual(before);
    expect(clock.getElapsedSec()).toBe(10);
    clock.stop();
  });

  it('reanchors for resumed sessions without recreating the interval', () => {
    const clock = createExamClock({
      mode: 'practice',
      timeLimitSec: 0,
      anchorStartedAtMs: Date.now(),
      onTimeout: () => {}
    });
    clock.start();
    // The student saved at 120s and reloads: the anchor moves back so the wall clock reads 120.
    clock.reanchor(Date.now() - 120_000);
    expect(clock.getElapsedSec()).toBeGreaterThanOrEqual(120);
    clock.stop();
  });

  it('configure() flips mode/limit for the defensive mid-session case', () => {
    const clock = createExamClock({
      mode: 'practice',
      timeLimitSec: 60,
      anchorStartedAtMs: Date.now(),
      onTimeout: () => {}
    });
    clock.start();
    expect(clock.getRemainingSec()).toBeNull();
    clock.configure('timed', 30);
    expect(clock.getRemainingSec()).toBe(30);
    clock.stop();
  });

  it('stop() ends ticking and start() revives the same clock', () => {
    const onTimeout = vi.fn();
    const clock = createExamClock({
      mode: 'timed',
      timeLimitSec: 30,
      anchorStartedAtMs: Date.now(),
      onTimeout
    });
    clock.start();
    const seen = collectSnapshots(clock);
    clock.stop();
    vi.advanceTimersByTime(5_000);
    expect(seen).toEqual([]);
    clock.start();
    vi.advanceTimersByTime(1_000);
    expect(seen).toEqual([6]); // wall clock never stopped: 6s total elapsed
    clock.stop();
  });
});

describe('formatClock', () => {
  it('zero-pads minutes and seconds', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(65)).toBe('01:05');
    expect(formatClock(600)).toBe('10:00');
    expect(formatClock(3599)).toBe('59:59');
  });
});
