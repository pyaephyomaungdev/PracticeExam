/**
 * External exam-clock store (PERF-04).
 *
 * The exam timer previously lived as `useState` on ExamSessionView, so every 1-second tick
 * re-rendered the entire 2,000-line exam tree. This store owns the interval + wall-clock
 * anchor OUTSIDE React: display leaves subscribe via `useSyncExternalStore` and only the
 * leaves whose snapshot value actually changed re-render.
 *
 * Semantics preserved from the original timer effect:
 * - drift-resistant wall clock: elapsed = floor((Date.now() - anchor) / 1000), so leaving and
 *   resuming never pauses a timed paper (PRODUCT.md) and background tabs stay correct via the
 *   `visibilitychange` resync;
 * - practice mode never counts down (getRemainingSec() → null);
 * - when a timed paper's remaining time reaches 0, `onTimeout` fires on every tick — the
 *   caller's `canFinalize` guard makes repeats no-ops, which is exactly the original contract
 *   (and keeps auto-submit retrying if a finalize attempt fails).
 *
 * Lifecycle: creation is side-effect-free (safe inside a lazy ref during render); `start()`
 * sets the interval from an effect, `stop()` clears it, `configure()` handles the defensive
 * mode/limit change the old effect's dependency array covered.
 */

export type ExamClockMode = 'timed' | 'practice';

export interface ExamClockOptions {
  mode: ExamClockMode;
  timeLimitSec: number;
  /** Wall-clock milliseconds at which elapsed = 0 (Date.now() - elapsedSec * 1000). */
  anchorStartedAtMs: number;
  /** Invoked each tick once a timed paper's remaining time has reached 0. */
  onTimeout: () => void;
}

export interface ExamClock {
  /** Subscribe for useSyncExternalStore; returns the unsubscribe function. */
  subscribe(listener: () => void): () => void;
  getElapsedSec(): number;
  /** Seconds left on a timed paper, clamped at 0; `null` in practice mode. */
  getRemainingSec(): number | null;
  /** Re-anchor the wall clock after the session record is refetched (resume/reload). */
  reanchor(anchorStartedAtMs: number): void;
  /** Update mode/limit for the defensive case the old effect's dep array covered. */
  configure(mode: ExamClockMode, timeLimitSec: number): void;
  /** Starts the 1-second interval + visibility resync. No-op when already running. */
  start(): void;
  /** Stops ticking. Safe to call twice; `start()` revives a stopped clock. */
  stop(): void;
}

/** mm:ss with zero padding — the booklet clock face. */
export function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function createExamClock(options: ExamClockOptions): ExamClock {
  let anchorStartedAtMs = options.anchorStartedAtMs;
  let running = false;
  let interval: ReturnType<typeof setInterval> | null = null;
  const listeners = new Set<() => void>();

  const getElapsedSec = (): number =>
    Math.max(0, Math.floor((Date.now() - anchorStartedAtMs) / 1000));
  const getRemainingSec = (): number | null =>
    options.mode === 'timed' ? Math.max(0, options.timeLimitSec - getElapsedSec()) : null;

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const tick = () => {
    emit();
    if (options.mode === 'timed' && (getRemainingSec() ?? 1) <= 0) {
      options.onTimeout();
    }
  };

  const handleVisibility = () => {
    if (document.visibilityState === 'visible') tick();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getElapsedSec,
    getRemainingSec,
    reanchor(nextAnchorStartedAtMs: number) {
      anchorStartedAtMs = nextAnchorStartedAtMs;
      emit();
    },
    configure(mode: ExamClockMode, timeLimitSec: number) {
      options.mode = mode;
      options.timeLimitSec = timeLimitSec;
      emit();
    },
    start() {
      if (running) return;
      running = true;
      interval = setInterval(tick, 1_000);
      document.addEventListener('visibilitychange', handleVisibility);
    },
    stop() {
      if (!running) return;
      running = false;
      if (interval !== null) clearInterval(interval);
      interval = null;
      document.removeEventListener('visibilitychange', handleVisibility);
    }
  };
}
