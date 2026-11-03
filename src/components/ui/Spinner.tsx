import React from 'react';
import { cn } from '../../lib/utils';

/**
 * Shared inline busy indicator (the exam-booklet ink stamp, spinning).
 * Use inside buttons and inline rows; for page-level loads use `LogoLoader`.
 * Announce the wait with a `role="status"` wrapper and screen-reader text at
 * the call site when the wait is longer than a beat.
 */
export interface SpinnerProps extends React.SVGAttributes<SVGSVGElement> {
  /** Tailwind size class, e.g. `w-4 h-4`. */
  className?: string;
}

export function Spinner({ className, ...rest }: SpinnerProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn('animate-spin', className)}
      {...rest}
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="3"
      />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}
