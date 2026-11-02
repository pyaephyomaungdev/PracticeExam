import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  useDismissableLayer,
  useListboxKeyboardNav
} from '../../hooks/useUIPrimitives';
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
}

export const CustomSelect: React.FC<CustomSelectProps> = ({
  id,
  value,
  options,
  onChange,
  size = 'md',
  align = 'stretch',
  panelClassName = '',
  className = ''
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
    if (
      e.key === 'ArrowDown' ||
      e.key === 'ArrowUp' ||
      e.key === 'Enter' ||
      e.key === ' '
    ) {
      e.preventDefault();
      setOpen(true);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${size === 'sm' ? 'inline-block' : ''} ${className}`}>
      <button
        id={id}
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={handleTriggerKeyDown}
        className={`bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#FDF2F8] text-left items-center gap-2 cursor-pointer transition-all ${
          size === 'sm'
            ? 'h-8 px-2.5 py-1 inline-flex w-auto max-w-[260px]'
            : 'w-full px-3.5 py-2.5 flex justify-between'
        }`}
      >
        <div className={`min-w-0 flex items-center gap-1.5 ${size === 'sm' ? '' : 'flex-1'}`}>
          <span
            className={`font-semibold text-[#18181B] truncate ${
              size === 'sm' ? 'font-mono-code text-xs font-bold' : 'text-sm'
            }`}
          >
            {selected?.label || value}
          </span>
          {selected?.badge && (
            <span className="font-mono-code text-[11px] px-1.5 py-0.5 bg-[#FDF2F8] border border-[#18181B] text-[#BE185D] font-bold shrink-0">
              {selected.badge}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#18181B] shrink-0 transition-transform ${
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
            className="divide-y divide-[#D4D4D8]"
          >
            {options.map((opt, optIdx) => {
              const isSelected = opt.value === value;
              return (
                <li key={opt.value} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    ref={(el) => {
                      optionRefs.current[optIdx] = el;
                    }}
                    onClick={() => selectAndClose(opt.value)}
                    className={`w-full text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      size === 'sm' ? 'px-3 py-2' : 'px-3.5 py-2.5'
                    } ${
                      isSelected ? 'bg-[#FDF2F8]' : 'hover:bg-[#F4F4F6]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`truncate ${
                            size === 'sm' ? 'text-xs' : 'text-sm'
                          } ${
                            isSelected
                              ? 'font-bold text-[#BE185D]'
                              : 'font-semibold text-[#18181B]'
                          }`}
                        >
                          {opt.label}
                        </span>
                        {opt.badge && (
                          <span className="font-mono-code text-[11px] px-1.5 py-0.5 bg-[#E4E4E7] border border-[#D4D4D8] text-[#3F3F46] shrink-0 tabular-nums">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      {opt.description && (
                        <p className="text-xs text-[#52525B] mt-0.5">
                          {opt.description}
                        </p>
                      )}
                    </div>
                    {isSelected && (
                      <Check className="w-4 h-4 text-[#BE185D] shrink-0" />
                    )}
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
