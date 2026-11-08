import React, { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useDialogFocusTrap } from '../../hooks/useUIPrimitives';
import { scriptAttrs } from '../../lib/lang';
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
      className="fixed inset-0 m-0 z-50 bg-ink/60 flex items-center justify-center p-4 overscroll-contain"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          'w-full overflow-hidden bg-white border-2 border-ink text-ink shadow-lift focus:outline-none',
          MAX_WIDTH_CLASSES[maxWidth],
          panelClassName
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-col max-h-[90dvh]">
          {!hideHeader && (
            <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {icon && (
                  <span
                    className={cn(
                      'w-6 h-6 text-white flex items-center justify-center shrink-0',
                      variant === 'danger' ? 'bg-crimson' : 'bg-magenta'
                    )}
                    aria-hidden="true"
                  >
                    {icon}
                  </span>
                )}
                {/* Wraps instead of truncating: dialog titles are often whole questions
                    ("This backup file cannot be restored") and were cut off on phones.
                    Titles can hold a Myanmar bank name: scriptAttrs gives those the taller
                    Myanmar line box (index.css), so no fixed leading here. */}
                <h2
                  id={resolvedTitleId}
                  {...scriptAttrs(title)}
                  className="min-w-0 font-serif-exam text-base sm:text-lg font-bold break-words"
                >
                  {title}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                title="Close"
                className="inline-flex items-center justify-center min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 -my-2 -mr-2 text-panel hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden />
              </button>
            </div>
          )}

          {/* Only the body scrolls: the footer (Save / Cancel) stays in view on short phone screens. */}
          <ScrollArea className="flex-1 min-h-0">
            {hideHeader ? (
              children
            ) : (
              <div className={cn('p-5 space-y-3.5', bodyClassName)}>{children}</div>
            )}
          </ScrollArea>

          {footer && (
            <div className="shrink-0 px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
