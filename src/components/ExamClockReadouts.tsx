import { useEffect, useState, useSyncExternalStore } from 'react';
import { Clock } from 'lucide-react';
import { formatClock, type ExamClock, type ExamClockMode } from '../lib/examClock';
import { formatDurationWords, paceTargetSecPerItem, paceVerdict } from '../lib/examPace';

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
          ? 'text-crimson-bright motion-safe:animate-pulse'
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
 * each tick without touching the exam tree. Informational only: neutral ink in every state
 * (emerald is for verified grading, amber for attention bands, crimson for the final-two-minutes
 * pulse) and no announcements, because pacing is a glanceable readout, not an interruption.
 *
 * `full` is the rail strip ("Pace 03:00 per question · Behind 01:20"). `compact` is a small
 * light chip ("−01:20", "+00:45" or "On pace") that reads on the dark mobile bar and on the
 * light booklet header alike. Either way the visible text is aria-hidden and screen readers get
 * the whole sentence in words from sr-only text.
 */
export function ExamPaceReadout({
  clock,
  mode,
  totalItems,
  position,
  timeLimitSec,
  variant = 'full',
  className = ''
}: {
  clock: ExamClock;
  mode: ExamClockMode;
  totalItems: number;
  /**
   * 1-based number of the question the student is working towards (answered + 1). The open
   * item's index made the verdict jump whenever the student browsed ahead or went back.
   */
  position: number;
  timeLimitSec: number;
  variant?: 'full' | 'compact';
  className?: string;
}) {
  const remaining = useRemainingSec(clock);
  if (mode !== 'timed' || timeLimitSec <= 0 || totalItems <= 0) return null;
  const elapsed = Math.min(Math.max(timeLimitSec - remaining, 0), timeLimitSec);
  const target = paceTargetSecPerItem(timeLimitSec, totalItems);
  if (target === null) return null;
  const verdict = paceVerdict(elapsed, position, totalItems, timeLimitSec);
  const gapSec = Math.abs(verdict?.deltaSec ?? 0);
  const state = verdict?.state ?? 'on_track';
  const sentence = `Pace: about ${formatDurationWords(target)} per question. ${
    state === 'behind'
      ? `${formatDurationWords(gapSec)} behind.`
      : state === 'ahead'
        ? `${formatDurationWords(gapSec)} ahead.`
        : 'On pace.'
  }`;

  if (variant === 'compact') {
    return (
      <span className={className}>
        <span
          aria-hidden="true"
          className="inline-flex items-center px-1.5 py-px bg-booklet text-ink border border-hairline font-mono-code text-xs font-bold leading-4 tabular-nums whitespace-nowrap"
        >
          {state === 'behind'
            ? `−${formatClock(gapSec)}`
            : state === 'ahead'
              ? `+${formatClock(gapSec)}`
              : 'On pace'}
        </span>
        <span className="sr-only">{sentence}</span>
      </span>
    );
  }

  return (
    <span className={`font-mono-code text-xs font-bold tabular-nums ${className}`}>
      <span aria-hidden="true" className="inline-flex flex-wrap items-center gap-x-1.5">
        <span className="text-pencil">Pace {formatClock(target)} per question</span>
        <span className="text-ink">
          ·{' '}
          {state === 'behind'
            ? `Behind ${formatClock(gapSec)}`
            : state === 'ahead'
              ? `Ahead ${formatClock(gapSec)}`
              : 'On pace'}
        </span>
      </span>
      <span className="sr-only">{sentence}</span>
    </span>
  );
}

/**
 * Section clock leaf for the in-paper section banner ("12:40 of 40 min"). It subscribes to the
 * exam clock, so only this span re-renders each second; `getSpentSec` reads the parent's dwell
 * refs (time already committed for the section plus the open question). Never announced: the
 * visible clock face is aria-hidden and the sr-only text reads in words.
 */
export function ExamSectionTime({
  clock,
  getSpentSec,
  limitMin,
  className
}: {
  clock: ExamClock;
  getSpentSec: () => number;
  limitMin: number;
  className?: string;
}) {
  const spent = useSyncExternalStore(clock.subscribe, getSpentSec);
  return (
    <span className={className}>
      <span aria-hidden="true" className="tabular-nums">
        {formatClock(spent)} of {limitMin} min
      </span>
      <span className="sr-only">
        {formatDurationWords(spent)} spent in this section, out of {limitMin} minutes.
      </span>
    </span>
  );
}
