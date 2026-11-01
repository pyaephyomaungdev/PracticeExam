import React from 'react';
import {
  getContextPositionStyle,
  type ContextMenuPosition
} from '../../hooks/useUIPrimitives';
import { cn } from '../../lib/utils';

export interface DropdownPanelProps extends React.HTMLAttributes<HTMLDivElement> {
  open: boolean;
  /** Optional right-click context menu coordinates; switches the panel to viewport-clamped fixed positioning. */
  contextPos?: ContextMenuPosition | null;
  menuWidth?: number;
  menuHeight?: number;
  align?: 'left' | 'right' | 'stretch';
}

const ALIGN_CLASSES: Record<'left' | 'right' | 'stretch', string> = {
  left: 'absolute left-0 mt-1.5 z-40',
  right: 'absolute right-0 mt-1.5 z-40',
  stretch: 'absolute left-0 right-0 mt-1.5 z-50'
};

/**
 * Shared floating surface for dropdown menus, custom selects, model pickers, and context menus.
 */
export const DropdownPanel: React.FC<DropdownPanelProps> = ({
  open,
  contextPos,
  menuWidth = 208,
  menuHeight = 160,
  align = 'stretch',
  className,
  style,
  onClick,
  children,
  ...rest
}) => {
  if (!open) return null;

  const contextStyle = getContextPositionStyle(contextPos, menuWidth, menuHeight);

  return (
    <div
      style={contextStyle ? { ...contextStyle, ...style } : style}
      className={cn(
        contextPos ? 'z-50' : ALIGN_CLASSES[align],
        'bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B]',
        className
      )}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
      {...rest}
    >
      {children}
    </div>
  );
};
