import type { InstantiatedExamItem } from '../db/database';

/**
 * Pure helpers for exam pacing and time analytics. The component owns the clock and the
 * dwell refs; these pieces own the math so they can be unit-tested without a DOM or a
 * timer (see examPace.test.ts).
 *
 * Register rule (PRODUCT.md "Honest Stakes"): pacing feedback is informational, never
 * alarmist. Readouts stay neutral ink: emerald is for verified grading, amber for attention
 * bands, and crimson stays reserved for the final-two-minutes clock pulse.
 */

/** Verdict of "where should the student be by now" against the wall clock. */
export interface PaceVerdict {
  state: 'ahead' | 'on_track' | 'behind';
  /**
   * Seconds of slack (positive) or deficit (negative) versus the expected pace.
   * Expected pace: the student should be OPENING item k at timeLimit × (k−1) / total.
   */
  deltaSec: number;
}

/** Seconds the student should budget per item, or null for untimed papers. */
export function paceTargetSecPerItem(timeLimitSec: number, totalItems: number): number | null {
  if (timeLimitSec <= 0 || totalItems <= 0) return null;
  return Math.floor(timeLimitSec / totalItems);
}

/** 10% of the per-item target — the tolerance band around "on pace". */
const toleranceSec = (timeLimitSec: number, totalItems: number): number =>
  0.1 * (timeLimitSec / totalItems);

/**
 * Where the student stands versus a steady pace across the paper.
 * Returns null for untimed sessions (no verdict without a clock).
 */
export function paceVerdict(
  elapsedSec: number,
  position: number,
  totalItems: number,
  timeLimitSec: number
): PaceVerdict | null {
  if (timeLimitSec <= 0 || totalItems <= 0) return null;
  const clampedPosition = Math.min(Math.max(position, 1), totalItems + 1);
  const expectedElapsed = (timeLimitSec * (clampedPosition - 1)) / totalItems;
  // Rounded to whole seconds: the readout formats this as mm:ss and a fractional tail
  // would render as "02:3.63…" (spotted live in the pacing smoke test).
  const deltaSec = Math.round(expectedElapsed - elapsedSec);
  const tol = toleranceSec(timeLimitSec, totalItems);
  if (deltaSec < -tol) return { state: 'behind', deltaSec };
  if (deltaSec > tol) return { state: 'ahead', deltaSec };
  return { state: 'on_track', deltaSec };
}

/**
 * Accumulate one item's dwell time into the per-question map. Pure: returns a NEW map
 * (records are persisted objects; mutation would leak into Dexie put arguments).
 * Empty question ids (transient states) and non-positive spans are ignored.
 */
export function commitDwell(
  map: Record<string, number>,
  questionId: string | undefined,
  startMs: number,
  endMs: number
): Record<string, number> {
  if (!questionId) return map;
  const deltaSec = Math.floor((endMs - startMs) / 1000);
  if (deltaSec <= 0) return map;
  return { ...map, [questionId]: (map[questionId] ?? 0) + deltaSec };
}

/** One row of the review "TIME SPENT" panel. */
export interface SlowItem {
  /** 1-based position in the paper, for the booklet "ITEM N" register. */
  index: number;
  questionId: string;
  topic: string;
  dwellSec: number;
}

/** The heaviest dwell-time items, heaviest first — capped for a compact panel. */
export function topSlowItems(
  dwell: Record<string, number> | undefined,
  items: InstantiatedExamItem[],
  limit = 3
): SlowItem[] {
  if (!dwell) return [];
  return items
    .map((item, index) => ({
      index: index + 1,
      questionId: item.questionId,
      topic: item.topic || '—',
      dwellSec: dwell[item.questionId] ?? 0
    }))
    .filter((row) => row.dwellSec > 0)
    .sort((a, b) => b.dwellSec - a.dwellSec)
    .slice(0, limit);
}

/** Average seconds per opened item across the paper, or null when nothing was timed. */
export function averageDwellSec(dwell: Record<string, number> | undefined): number | null {
  if (!dwell) return null;
  const values = Object.values(dwell);
  if (values.length === 0) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

/**
 * Seconds spent so far on one section's questions, for the in-paper section banner
 * ("12:40 of 40 min"). Dwell is keyed by questionId, so a question counts once even if a paper
 * repeats it. Returns 0 without a map or a section.
 */
export function sectionDwellSec(
  dwell: Record<string, number> | undefined,
  items: Pick<InstantiatedExamItem, 'questionId' | 'sectionId'>[],
  sectionId: string | undefined
): number {
  if (!dwell || !sectionId) return 0;
  const ids = new Set<string>();
  for (const item of items) {
    if (item.sectionId === sectionId) ids.add(item.questionId);
  }
  let total = 0;
  for (const id of ids) total += dwell[id] ?? 0;
  return total;
}

/**
 * The question a resumed paper opens on: the saved index clamped to the paper, or the first
 * question when nothing usable was saved (legacy rows, fresh papers, a corrupt value).
 */
export function resumeItemIndex(saved: number | undefined, totalItems: number): number {
  if (totalItems <= 0 || typeof saved !== 'number' || !Number.isFinite(saved)) return 0;
  return Math.min(Math.max(Math.floor(saved), 0), totalItems - 1);
}

/** A duration in plain words for students: "45 sec", "3 min", "2 min 30 sec". */
export function formatDurationWords(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  const minutes = Math.floor(sec / 60);
  const seconds = sec % 60;
  if (minutes === 0) return `${seconds} sec`;
  if (seconds === 0) return `${minutes} min`;
  return `${minutes} min ${seconds} sec`;
}
