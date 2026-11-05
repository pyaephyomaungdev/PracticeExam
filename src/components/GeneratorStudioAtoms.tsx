import React from 'react';

/**
 * Presentational atoms for the Generator Studio wizard (DEBT-04 decomposition).
 *
 * Extracted verbatim from `GeneratorStudioView.tsx` — props-only, no state, no behavior change.
 */

/** Numbered section heading so a long configuration form reads as ordered, titled steps. */
export const ConfigSection: React.FC<{
  index: number;
  title: string;
  hint: string;
  first?: boolean;
}> = ({ index, title, hint, first }) => (
  <div className={`flex items-start gap-3 ${first ? '' : 'pt-6 border-t border-hairline'}`}>
    <span
      className="w-6 h-6 bg-ink text-white font-mono-code text-xs font-bold flex items-center justify-center shrink-0"
      aria-hidden="true"
    >
      {index}
    </span>
    <div className="min-w-0">
      <h3 className="font-serif-exam text-base font-bold text-ink leading-tight">{title}</h3>
      <p className="text-xs text-muted mt-0.5 leading-snug">{hint}</p>
    </div>
  </div>
);

/** One label style for every field in the form (sentence case, text-sm, bold, graphite, 8px mb per DESIGN.md). */
export const FieldLabel: React.FC<{
  htmlFor?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ htmlFor, icon, children, className = '' }) => (
  <label
    htmlFor={htmlFor}
    className={`flex items-center gap-1.5 text-sm font-bold text-ink mb-2 ${className}`}
  >
    {icon}
    {children}
  </label>
);
