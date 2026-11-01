import React, { useCallback, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';
import {
  useDismissableLayer,
  type ContextMenuPosition
} from '../../hooks/useUIPrimitives';
import { Button } from './Button';
import { DropdownPanel } from './DropdownPanel';

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  variant?: 'default' | 'danger';
  onClick: () => void;
}

export interface ActionMenuProps {
  items: ActionMenuItem[];
  label?: string;
  contextPos?: ContextMenuPosition | null;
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

  const closeMenu = useCallback(() => {
    setOpen(false);
    onCloseContext?.();
  }, [onCloseContext]);

  useDismissableLayer(isOpen, containerRef, closeMenu);

  return (
    <div ref={containerRef} className="relative inline-block">
      <Button
        variant="secondary"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title="Actions"
        leftIcon={<MoreVertical className="w-4 h-4" />}
        className="px-2.5 py-1.5 gap-1"
        onClick={(e) => {
          e.stopPropagation();
          if (isContextOpen) {
            onCloseContext?.();
          } else {
            setOpen((v) => !v);
          }
        }}
      >
        {label && <span>{label}</span>}
      </Button>

      <DropdownPanel
        open={isOpen}
        role="menu"
        align="right"
        contextPos={contextPos}
        menuWidth={208}
        menuHeight={Math.max(120, items.length * 42)}
        className="w-52 divide-y divide-[#D4D4D8]"
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            onClick={() => {
              closeMenu();
              item.onClick();
            }}
            className={`w-full text-left px-3.5 py-2.5 text-xs font-bold flex items-start gap-2 cursor-pointer transition-colors ${
              item.variant === 'danger'
                ? 'text-[#B91C1C] hover:bg-[#FEF2F2]'
                : 'text-[#18181B] hover:bg-[#FDF2F8]'
            }`}
          >
            <div className="flex shrink-0 items-center gap-2">{item.icon}</div>
            <span>{item.label}</span>
          </button>
        ))}
      </DropdownPanel>
    </div>
  );
};
