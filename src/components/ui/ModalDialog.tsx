import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocusTrap } from '../../hooks/useUIPrimitives';
import { cn } from '../../lib/utils';
import { ScrollArea } from './scroll-area';

export type ModalMaxWidth = 'sm' | 'md' | 'lg' | 'xl';

const MAX_WIDTH_CLASSES: Record<ModalMaxWidth, string> = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl'
};

export interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  titleId?: string;
  icon?: React.ReactNode;
  variant?: 'primary' | 'danger';
  maxWidth?: ModalMaxWidth;
  /** When true, omits the built-in dark header bar (useful when children provide their own header). */
  hideHeader?: boolean;
  /** Optional footer content rendered in the bottom action bar. */
  footer?: React.ReactNode;
  /** Ref of the element that should receive focus when the dialog opens. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /** Extra classes for the modal surface panel. */
  panelClassName?: string;
  /** Extra classes for the body wrapper when `hideHeader` is false. */
  bodyClassName?: string;
  children: React.ReactNode;
}

/**
 * Reusable accessible Modal Dialog rendered via React Portal with focus trapping,
 * Escape-to-close, backdrop click dismissal, and Neo-Brutalist framing.
 */
export const ModalDialog: React.FC<ModalDialogProps> = ({
  open,
  onClose,
  title,
  titleId,
  icon,
  variant = 'primary',
  maxWidth = 'md',
  hideHeader = false,
  footer,
  initialFocusRef,
  panelClassName,
  bodyClassName,
  children
}) => {
  const fallbackId = useId();
  const resolvedTitleId = titleId ?? `modal-dialog-title-${fallbackId}`;
  const panelRef = useRef<HTMLDivElement>(null);

  useDialogFocusTrap(open, panelRef, onClose, initialFocusRef);

  if (!open) return null;

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={resolvedTitleId}
      className="fixed inset-0 m-0 z-50 bg-[#18181B]/60 flex items-center justify-center p-4 overscroll-contain"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          'w-full overflow-hidden bg-white border-2 border-[#18181B] text-[#18181B] shadow-[4px_4px_0px_#18181B] focus:outline-none',
          MAX_WIDTH_CLASSES[maxWidth],
          panelClassName
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <ScrollArea className="max-h-[90vh]">
        {!hideHeader && (
          <div className="px-5 py-3.5 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {icon && (
                <span
                  className={cn(
                    'w-6 h-6 text-white flex items-center justify-center shrink-0',
                    variant === 'danger' ? 'bg-[#B91C1C]' : 'bg-[#BE185D]'
                  )}
                  aria-hidden="true"
                >
                  {icon}
                </span>
              )}
              <h2
                id={resolvedTitleId}
                className="font-serif-exam text-base sm:text-lg font-bold truncate"
              >
                {title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              title="Close"
              className="text-[#E4E4E7] hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {hideHeader ? (
          children
        ) : (
          <div className={cn('p-5 space-y-3.5', bodyClassName)}>{children}</div>
        )}

        {footer && (
          <div className="px-5 py-3.5 bg-[#E4E4E7] border-t border-[#D4D4D8] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
            {footer}
          </div>
        )}
        </ScrollArea>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
};
