import React, { useEffect, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  variant?: 'default' | 'danger';
  onClick: () => void;
}

interface ActionMenuProps {
  items: ActionMenuItem[];
  label?: string;
  contextPos?: { x: number; y: number } | null;
  onCloseContext?: () => void;
}

export const ActionMenu: React.FC<ActionMenuProps> = ({
  items,
  label,
  contextPos,
  onCloseContext
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const isContextOpen = Boolean(contextPos);
  const isOpen = open || isContextOpen;

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        onCloseContext?.();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        onCloseContext?.();
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onCloseContext]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={(e) => {
          e.stopPropagation();
          if (isContextOpen) {
            onCloseContext?.();
          } else {
            setOpen((v) => !v);
          }
        }}
        className="px-2.5 py-1.5 bg-white border border-[#D4D4D8] hover:border-[#18181B] text-[#18181B] font-mono-code text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
        title="Actions"
      >
        <MoreVertical className="w-4 h-4" />
        {label && <span>{label}</span>}
      </button>

      {isOpen && (
        <div
          role="menu"
          style={
            contextPos
              ? {
                  position: 'fixed',
                  top: Math.min(contextPos.y, window.innerHeight - 160),
                  left: Math.min(contextPos.x, window.innerWidth - 200)
                }
              : undefined
          }
          className={`${
            contextPos ? 'z-50' : 'absolute right-0 mt-1 z-40'
          } w-48 bg-white border border-[#18181B] divide-y divide-[#D4D4D8]`}
          onClick={(e) => e.stopPropagation()}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onCloseContext?.();
                item.onClick();
              }}
              className={`w-full text-left px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors ${
                item.variant === 'danger'
                  ? 'text-[#B91C1C] hover:bg-[#FEF2F2]'
                  : 'text-[#18181B] hover:bg-[#FDF2F8]'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
