import { useEffect, useState, useSyncExternalStore } from 'react';
import { Clock } from 'lucide-react';
import { formatClock, type ExamClock, type ExamClockMode } from '../lib/examClock';
import { paceTargetSecPerItem, paceVerdict } from '../lib/examPace';

/**
 * Timer display leaves (PERF-04). Each one subscribes to the external exam-clock store via
 * useSyncExternalStore, so a per-second tick re-renders only these few nodes — never the
 * 2,000-line exam tree around them.
 *
 * Snapshot note: getRemainingSec() returns null in practice mode; -1 is the stable stand-in
 * so the snapshot stays a primitive React can Object.is-compare.
 */
function useRemainingSec(clock: ExamClock): number {
  return useSyncExternalStore(clock.subscribe, () => clock.getRemainingSec() ?? -1);
}

function useElapsedSec(clock: ExamClock): number {
  return useSyncExternalStore(clock.subscribe, () => clock.getElapsedSec());
}

/** The mm:ss clock face. `detailedAria` adds the screen-reader minutes+seconds label. */
export function ExamClockTimeText({
  clock,
  mode,
  className,
  detailedAria = false
}: {
  clock: ExamClock;
  mode: ExamClockMode;
  className?: string;
  detailedAria?: boolean;
}) {
  const remaining = useRemainingSec(clock);
  const elapsed = useElapsedSec(clock);
  const ariaLabel =
    mode === 'timed'
      ? `${Math.floor(remaining / 60)} minutes ${remaining % 60} seconds remaining`
      : `${Math.floor(elapsed / 60)} minutes elapsed`;
  return (
    <span className={className} role="timer" aria-label={detailedAria ? ariaLabel : undefined}>
      {mode === 'timed' ? formatClock(remaining) : formatClock(elapsed)}
    </span>
  );
}

/** The booklet clock glyph: pulses crimson in the last two minutes of a timed paper. */
export function ExamClockGlyph({
  clock,
  mode,
  className
}: {
  clock: ExamClock;
  mode: ExamClockMode;
  className?: string;
}) {
  const remaining = useRemainingSec(clock);
  return (
    <Clock
      className={`${className ?? ''} ${
        mode === 'timed' && remaining >= 0 && remaining < 120
          ? 'text-crimson-bright animate-pulse'
          : 'text-magenta-bright'
      }`}
    />
  );
}

/**
 * sr-only minute-milestone announcements (PRODUCT.md: never announce per-second; minutes
 * only, final five minutes). Lives here so the per-minute re-render stays off the tree.
 */
export function ExamClockAnnouncer({ clock, mode }: { clock: ExamClock; mode: ExamClockMode }) {
  const remaining = useRemainingSec(clock);
  const [announcement, setAnnouncement] = useState('');
  useEffect(() => {
    if (mode !== 'timed' || remaining <= 0 || remaining > 300 || remaining % 60 !== 0) return;
    setAnnouncement(`${remaining / 60} minute${remaining === 60 ? '' : 's'} remaining`);
  }, [mode, remaining]);
  return (
    <span className="sr-only" role="status" aria-live="polite">
      {announcement}
    </span>
  );
}

/**
 * Pace leaf (PERF-04 pattern): derives "on pace / ahead / behind" from the external clock
 * each tick without touching the exam tree. Informational only — neutral register, no
 * crimson (that stays reserved for the final-two-minutes pulse) and no per-minute
 * announcements; pacing is a glanceable readout, not an interruption.
 */
export function ExamPaceReadout({
  clock,
  mode,
  totalItems,
  position,
  timeLimitSec
}: {
  clock: ExamClock;
  mode: ExamClockMode;
  totalItems: number;
  /** 1-based index of the item currently open. */
  position: number;
  timeLimitSec: number;
}) {
  const remaining = useRemainingSec(clock);
  if (mode !== 'timed' || timeLimitSec <= 0 || totalItems <= 0) return null;
  const elapsed = Math.min(Math.max(timeLimitSec - remaining, 0), timeLimitSec);
  const target = paceTargetSecPerItem(timeLimitSec, totalItems);
  if (target === null) return null;
  const verdict = paceVerdict(elapsed, position, totalItems, timeLimitSec);
  return (
    <span
      className="font-mono-code text-caption font-bold tabular-nums inline-flex items-center gap-1.5"
      aria-label={`Pace target ${formatClock(target)} per item${
        verdict
          ? `, ${verdict.state.replace('_', ' ')} by ${formatClock(Math.abs(verdict.deltaSec))}`
          : ''
      }`}
    >
      <span className="text-muted">PACE {formatClock(target)}/item</span>
      {verdict?.state === 'behind' && (
        <span className="text-amber-deep">BEHIND {formatClock(Math.abs(verdict.deltaSec))}</span>
      )}
      {verdict?.state === 'on_track' && <span className="text-pencil">ON PACE</span>}
      {verdict?.state === 'ahead' && (
        <span className="text-emerald">AHEAD {formatClock(verdict.deltaSec)}</span>
      )}
    </span>
  );
}
