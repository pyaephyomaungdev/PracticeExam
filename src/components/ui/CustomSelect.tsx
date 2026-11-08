import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useDismissableLayer, useListboxKeyboardNav } from '../../hooks/useUIPrimitives';
import { scriptAttrs } from '../../lib/lang';
import { DropdownPanel } from './DropdownPanel';

export interface SelectOption {
  value: string;
  label: string;
  badge?: string;
  description?: string;
}

export interface CustomSelectProps {
  id?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  size?: 'sm' | 'md';
  align?: 'left' | 'right' | 'stretch';
  panelClassName?: string;
  className?: string;
  disabled?: boolean;
  /**
   * Let long labels wrap instead of truncating, in the list and in the closed control (answer
   * text, prompts, language names). Use it wherever a label can be Myanmar or longer than the
   * control: truncation hides the end of the label and clips stacked Myanmar marks.
   */
  wrapLabels?: boolean;
}

export const CustomSelect: React.FC<CustomSelectProps> = ({
  id,
  value,
  options,
  onChange,
  size = 'md',
  align = 'stretch',
  panelClassName = '',
  className = '',
  disabled = false,
  wrapLabels = false
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selected = options.find((o) => o.value === value) || options[0];

  const closeDropdown = useCallback(() => {
    setOpen(false);
  }, []);

  useDismissableLayer(open, containerRef, closeDropdown);

  const handleListKeyDown = useListboxKeyboardNav(
    options.length,
    optionRefs,
    closeDropdown,
    triggerRef
  );

  useEffect(() => {
    if (!open) return;
    // Focus follows the highlighted option: arrow keys move focus between option buttons, so
    // the app's global focus ring doubles as the active-descendant highlight and screen readers
    // announce every option the student lands on.
    const selectedIdx = Math.max(
      0,
      options.findIndex((o) => o.value === value)
    );
    optionRefs.current[selectedIdx]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const selectAndClose = (val: string) => {
    onChange(val);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (open) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative ${size === 'sm' ? 'inline-block' : ''} ${className}`}
    >
      <button
        id={id}
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={handleTriggerKeyDown}
        className={`bg-white border border-ink shadow-tack hover:bg-magenta-tint text-left items-center gap-2 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
          size === 'sm'
            ? `${wrapLabels ? 'min-h-8' : 'h-8'} px-2.5 py-1 inline-flex w-auto max-w-[260px]`
            : 'w-full px-3.5 py-2.5 flex justify-between'
        }`}
      >
        <div className={`min-w-0 flex items-center gap-1.5 ${size === 'sm' ? '' : 'flex-1'}`}>
          <span
            {...scriptAttrs(selected?.label || value)}
            className={`font-semibold text-ink ${
              wrapLabels ? 'min-w-0 break-words whitespace-normal text-left' : 'truncate'
            } ${size === 'sm' ? 'font-mono-code text-xs font-bold' : 'text-sm'}`}
          >
            {selected?.label || value}
          </span>
          {selected?.badge && (
            <span className="font-mono-code text-caption px-1.5 py-0.5 bg-magenta-tint border border-ink text-magenta font-bold shrink-0">
              {selected.badge}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-ink shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      <DropdownPanel
        open={open}
        align={align}
        className={panelClassName}
        onKeyDown={handleListKeyDown}
      >
        <ScrollArea className="max-h-64">
          <ul
            role="listbox"
            aria-label={selected?.label || 'Options'}
            className="divide-y divide-hairline"
          >
            {options.map((opt, optIdx) => {
              const isSelected = opt.value === value;
              // The option role sits on the focusable button itself, so screen readers announce
              // "option, selected" instead of a generic button inside an option.
              return (
                <li key={opt.value} role="none">
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    ref={(el) => {
                      optionRefs.current[optIdx] = el;
                    }}
                    onClick={() => selectAndClose(opt.value)}
                    className={`w-full text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      size === 'sm' ? 'px-3 py-2' : 'px-3.5 py-2.5'
                    } ${isSelected ? 'bg-magenta-tint' : 'hover:bg-booklet'}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          {...scriptAttrs(opt.label)}
                          className={`${wrapLabels ? 'min-w-0 break-words' : 'truncate'} ${size === 'sm' ? 'text-xs' : 'text-sm'} ${
                            isSelected ? 'font-bold text-magenta' : 'font-semibold text-ink'
                          }`}
                        >
                          {opt.label}
                        </span>
                        {opt.badge && (
                          <span className="font-mono-code text-caption px-1.5 py-0.5 bg-panel border border-hairline text-pencil shrink-0 tabular-nums">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      {opt.description && (
                        <p className="text-xs text-muted mt-0.5">{opt.description}</p>
                      )}
                    </div>
                    {isSelected && <Check className="w-4 h-4 text-magenta shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </ScrollArea>
      </DropdownPanel>
    </div>
  );
};
