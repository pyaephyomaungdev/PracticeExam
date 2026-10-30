import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';

export interface SelectOption {
  value: string;
  label: string;
  badge?: string;
  description?: string;
}

interface CustomSelectProps {
  id?: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  className?: string;
}

export const CustomSelect: React.FC<CustomSelectProps> = ({
  id,
  value,
  options,
  onChange,
  className = ''
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) || options[0];

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2.5 bg-white border border-[#18181B] hover:bg-[#FDF2F8] text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
      >
        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-[#18181B] truncate">
            {selected?.label || value}
          </span>
          {selected?.badge && (
            <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-[#E4E4E7] border border-[#D4D4D8] text-[#3F3F46] shrink-0">
              {selected.badge}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#18181B] shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-[#18181B] shadow-lg">
          <ScrollArea className="max-h-64">
            <ul
              role="listbox"
              className="divide-y divide-[#D4D4D8]"
            >
            {options.map((opt) => {
              const isSelected = opt.value === value;
              return (
                <li key={opt.value} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#FDF2F8]' : 'hover:bg-[#F4F4F6]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm ${
                            isSelected
                              ? 'font-bold text-[#BE185D]'
                              : 'font-semibold text-[#18181B]'
                          }`}
                        >
                          {opt.label}
                        </span>
                        {opt.badge && (
                          <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-[#E4E4E7] border border-[#D4D4D8] text-[#3F3F46]">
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
                      <Check className="w-4 h-4 text-[#BE185D] shrink-0 mt-0.5" />
                    )}
                  </button>
                </li>
              );
            })}
            </ul>
          </ScrollArea>
        </div>
      )}
    </div>
  );
};
