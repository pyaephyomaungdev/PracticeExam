import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { MoreVertical } from 'lucide-react';
import {
  useDismissableLayer,
  useListboxKeyboardNav,
  type ContextMenuPosition
} from '../../hooks/useUIPrimitives';
import { Button } from './Button';
import { DropdownPanel } from './DropdownPanel';

export interface ActionMenuItem {
  id: string;
  label: string;
  /** One plain line under the label, for items whose name alone does not say what they do. */
  description?: string;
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
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const triggerId = useId();

  const isContextOpen = Boolean(contextPos);
  const isOpen = open || isContextOpen;

  const closeMenu = useCallback(() => {
    setOpen(false);
    onCloseContext?.();
  }, [onCloseContext]);

  /**
   * Escape and Tab: focus goes back to the trigger before the items unmount, so it is never
   * dropped to the top of the page (Tab then moves on from the trigger as usual).
   */
  const closeToTrigger = useCallback(() => {
    triggerRef.current?.focus();
    closeMenu();
  }, [closeMenu]);

  useDismissableLayer(isOpen, containerRef, closeMenu);

  // Menu button pattern: Arrow keys, Home and End move between the items; Escape closes.
  const handleMenuKeyDown = useListboxKeyboardNav(
    items.length,
    itemRefs,
    closeToTrigger,
    triggerRef
  );

  // Focus moves into the menu when it opens (click, keyboard or right-click), so the arrow
  // keys work straight away and screen readers announce the first item.
  useEffect(() => {
    if (isOpen) itemRefs.current[0]?.focus();
  }, [isOpen]);

  const hasDescriptions = items.some((item) => item.description);

  return (
    <div ref={containerRef} className="relative inline-block">
      <Button
        ref={triggerRef}
        id={triggerId}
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
        onKeyDown={(e) => {
          if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {label && <span>{label}</span>}
      </Button>

      <DropdownPanel
        open={isOpen}
        role="menu"
        aria-labelledby={triggerId}
        align="right"
        contextPos={contextPos}
        menuWidth={hasDescriptions ? 272 : 208}
        menuHeight={Math.max(
          120,
          items.reduce((sum, item) => sum + (item.description ? 68 : 44), 0)
        )}
        className={`${hasDescriptions ? 'w-68 max-w-[calc(100vw-2rem)]' : 'w-52'} divide-y divide-hairline`}
        onKeyDown={handleMenuKeyDown}
      >
        {items.map((item, index) => (
          <button
            key={item.id}
            ref={(el) => {
              itemRefs.current[index] = el;
            }}
            type="button"
            role="menuitem"
            // Roving focus: the arrow keys move between items, Tab leaves the menu.
            tabIndex={-1}
            onClick={() => {
              // Park focus on the trigger before the item unmounts, so a dialog the item opens
              // returns focus here on close instead of dropping it to the top of the page.
              triggerRef.current?.focus();
              closeMenu();
              item.onClick();
            }}
            className={`w-full min-h-11 sm:min-h-0 text-left px-3.5 py-2.5 text-sm font-bold flex items-start gap-2 cursor-pointer transition-colors ${
              item.variant === 'danger'
                ? 'text-crimson hover:bg-crimson-tint'
                : 'text-ink hover:bg-magenta-tint'
            }`}
          >
            <span className="flex shrink-0 items-center gap-2 pt-0.5">{item.icon}</span>
            <span className="min-w-0">
              <span className="block">{item.label}</span>
              {item.description && (
                <span className="block mt-0.5 text-xs font-normal text-muted">
                  {item.description}
                </span>
              )}
            </span>
          </button>
        ))}
      </DropdownPanel>
    </div>
  );
};
