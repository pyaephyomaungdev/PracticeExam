/**
 * Lets the open page ask before the app header takes the student elsewhere (the header back
 * button, the logo and the Settings link). The Generator Studio uses it while a compile runs:
 * leaving unmounts the studio, which stops the compile, and that must never happen without
 * asking. One guard at a time; the page clears it when it unmounts.
 *
 * A guard returns `true` when it has taken over. It then calls `proceed` itself if the student
 * confirms, or drops it if they stay. Returning `false` lets the navigation go ahead at once.
 */
export type LeaveGuard = (proceed: () => void) => boolean;

let currentGuard: LeaveGuard | null = null;

export function setLeaveGuard(guard: LeaveGuard | null): void {
  currentGuard = guard;
}

/** Runs `proceed` now unless the open page's guard takes over. Returns true when it ran now. */
export function leaveWithGuard(proceed: () => void): boolean {
  if (currentGuard && currentGuard(proceed)) return false;
  proceed();
  return true;
}
