import React, { useCallback, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';
import { useDismissableLayer, type ContextMenuPosition } from '../../hooks/useUIPrimitives';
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
  /** Accessible name for the trigger when it has no visible label, e.g. "Actions for MATH 1201". */
  triggerLabel?: string;
  /** Extra classes for the trigger, e.g. a 44px hit area on touch screens. */
  triggerClassName?: string;
  contextPos?: ContextMenuPosition | null;
  onCloseContext?: () => void;
}

export const ActionMenu: React.FC<ActionMenuProps> = ({
  items,
  label,
  triggerLabel = 'Actions',
  triggerClassName = '',
  contextPos,
  onCloseContext
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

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
        ref={triggerRef}
        variant="secondary"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        title={triggerLabel}
        // A visible label is the accessible name (WCAG 2.5.3); the generic name is only for
        // the icon-only trigger.
        aria-label={label ? undefined : triggerLabel}
        leftIcon={<MoreVertical className="w-4 h-4" />}
        className={`px-2.5 py-1.5 gap-1 min-h-11 min-w-11 justify-center ${triggerClassName}`}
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
        className="w-52 divide-y divide-hairline"
      >
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            onClick={() => {
              // Park focus on the trigger before the item unmounts, so a dialog the item opens
              // returns focus here on close instead of dropping it to the top of the page.
              triggerRef.current?.focus();
              closeMenu();
              item.onClick();
            }}
            className={`w-full text-left px-3.5 py-2.5 text-xs font-bold flex items-start gap-2 cursor-pointer transition-colors ${
              item.variant === 'danger'
                ? 'text-crimson hover:bg-crimson-tint'
                : 'text-ink hover:bg-magenta-tint'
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
