import React from 'react';

/**
 * Presentational atoms for the Generator Studio wizard (DEBT-04 decomposition).
 *
 * ConfigSection and FieldLabel were extracted verbatim from `GeneratorStudioView.tsx`
 * (props-only, no state). PageNumberInput keeps only its own draft text.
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

/**
 * Page-number field that commits on blur or Enter instead of on every keystroke.
 *
 * The PDF page-range inputs used to clamp each keystroke against the other bound, so with a
 * start page of 15, typing "150" as the end page went 1 → 15 → 155 → last page, and clearing
 * the field jumped to the last page. The PDF text was also re-sliced per keystroke.
 */
export const PageNumberInput: React.FC<{
  value: number;
  min: number;
  max: number;
  ariaLabel: string;
  onCommit: (next: number) => void;
  className?: string;
}> = ({ value, min, max, ariaLabel, onCommit, className = '' }) => {
  const [draft, setDraft] = React.useState(String(value));
  React.useEffect(() => {
    setDraft(String(value));
  }, [value]);

  const commit = () => {
    const parsed = Math.round(Number(draft));
    if (draft.trim() === '' || !Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
      aria-label={ariaLabel}
      className={className}
    />
  );
};
