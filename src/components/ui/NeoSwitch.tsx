import React from 'react';
import { cn } from '../../lib/utils';

/**
 * Rectangular toggle switch (DESIGN.md): 0px corners, 1px Graphite Ink border, Scantron Magenta
 * fill when on, white thumb with an ink border. The whole row is the tap target.
 *
 * Lives in ui/ so screens that only need the switch (BankView) do not pull the Settings page
 * into their bundle.
 */
export const NeoSwitch: React.FC<{
  checked: boolean;
  onChange: (val: boolean) => void;
  label: string;
  disabled?: boolean;
}> = ({ checked, onChange, label, disabled = false }) => (
  <label
    className={cn(
      'flex items-center justify-between gap-3 cursor-pointer py-1 select-none',
      disabled && 'opacity-60 cursor-not-allowed'
    )}
  >
    <span className="text-xs font-sans text-ink">{label}</span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={cn(
        'w-10 h-5 border border-ink transition-colors relative shrink-0 p-0.5 focus:outline-none focus:ring-1 focus:ring-magenta cursor-pointer',
        checked ? 'bg-magenta' : 'bg-panel'
      )}
    >
      <div
        className={cn(
          'w-3.5 h-3.5 bg-sheet border border-ink transition-transform duration-150',
          checked ? 'translate-x-5' : 'translate-x-0'
        )}
      />
    </button>
  </label>
);
