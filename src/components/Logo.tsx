import React from 'react';
import {
  MIN_LOGO_LOAD_MS,
  useAsyncLoading,
  useMinLoadingDuration,
  waitMinLoadingDuration
} from '../hooks/useUIPrimitives';

export { MIN_LOGO_LOAD_MS, useAsyncLoading, useMinLoadingDuration, waitMinLoadingDuration };

export interface LogoProps {
  size?: number;
  /** When true, runs the continuous falling-blocks loop animation (ideal for loading states & heroes). */
  animated?: boolean;
  className?: string;
  /**
   * Hides the mark from assistive tech. Use it next to the visible "Practice Exam" wordmark (or
   * any other label), which already names it; otherwise screen readers say the name twice.
   */
  decorative?: boolean;
}

export function Logo({
  size = 28,
  animated = false,
  className = '',
  decorative = false
}: LogoProps) {
  const modeClass = animated ? 'logo-mark--animated' : 'logo-mark--entrance';
  const a11y = decorative
    ? ({ 'aria-hidden': true } as const)
    : ({ role: 'img', 'aria-label': 'Practice Exam' } as const);
  return (
    <svg
      viewBox="0 0 32 32"
      width={size}
      height={size}
      {...a11y}
      className={`logo-mark ${modeClass} shrink-0 overflow-hidden ${className}`.trim()}
    >
      <rect width="32" height="32" className="fill-magenta" />
      {/* Bottom oval disc — drops first and forms the foundation */}
      <g className="logo-block logo-block--bottom">
        <ellipse
          cx="16"
          cy="24"
          rx="9"
          ry="3.2"
          fill="none"
          className="stroke-sheet"
          strokeWidth="1.8"
        />
      </g>
      {/* Middle solid oval disc — drops second and locks into the core */}
      <g className="logo-block logo-block--middle">
        <ellipse
          cx="16"
          cy="16"
          rx="9"
          ry="3.2"
          className="fill-sheet stroke-sheet"
          strokeWidth="1.8"
        />
      </g>
      {/* Top oval disc — drops third to crown the stack */}
      <g className="logo-block logo-block--top">
        <ellipse
          cx="16"
          cy="8"
          rx="9"
          ry="3.2"
          fill="none"
          className="stroke-sheet"
          strokeWidth="1.8"
        />
      </g>
    </svg>
  );
}

export interface LogoLoaderProps {
  label?: string;
  sublabel?: string;
  size?: number;
  fullscreen?: boolean;
  className?: string;
}

/**
 * Reusable loading indicator featuring the animated falling-blocks Logo.
 * Follows DESIGN.md (Booklet Paper #F4F4F6, Deep Graphite #18181B, Scantron Magenta #BE185D)
 * and respects prefers-reduced-motion by slowing the cycle rather than freezing.
 */
export const LogoLoader: React.FC<LogoLoaderProps> = ({
  label = 'Loading',
  sublabel,
  size = 44,
  fullscreen = false,
  className = ''
}) => {
  const wrapperClass = fullscreen
    ? 'fixed inset-0 z-40 flex flex-col items-center justify-center gap-3.5 bg-booklet px-4 text-center'
    : 'flex flex-col items-center justify-center gap-3 py-8 px-4 text-center';

  return (
    <div
      className={`${wrapperClass} ${className}`.trim()}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div className="p-1.5 bg-white border-2 border-ink shadow-tack-3">
        {/* The status label names this region; the mark is decoration here. */}
        <Logo size={size} animated decorative />
      </div>
      <div className="space-y-1">
        <span className="block font-mono-code text-xs font-bold uppercase tracking-[0.2em] text-ink">
          {label}
        </span>
        {sublabel && (
          <span className="block font-mono-code text-xs text-muted max-w-xs">{sublabel}</span>
        )}
      </div>
      <span className="block w-24 h-0.5 bg-magenta animate-pulse" aria-hidden="true" />
      <span className="sr-only">{label}…</span>
    </div>
  );
};
