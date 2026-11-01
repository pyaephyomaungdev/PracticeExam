import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Trash2, X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  details?: React.ReactNode;
  icon?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger';
  hideCancel?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  description,
  details,
  icon,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  hideCancel = false,
  onConfirm,
  onCancel
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  // Move focus into the dialog while it is open and hand it back when it closes. Danger dialogs
  // land on the safe action so a hasty Enter can't confirm; ordinary confirms land on the
  // primary action. Keyed on [open, variant] only — re-running on every parent render (the exam
  // clock ticks once a second) would yank focus straight back out of the dialog.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const target =
      variant === 'danger' && !hideCancel ? cancelButtonRef.current : confirmButtonRef.current;
    (target ?? panelRef.current)?.focus();
    return () => previouslyFocused?.focus?.();
  }, [open, variant, hideCancel]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
        return;
      }
      if (e.key !== 'Tab') return;
      // Trap Tab inside the dialog: keyboard users must never tab into the dimmed page behind.
      const focusables = panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusables || focusables.length === 0) return;
      const list = Array.from(focusables);
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (!active || !panelRef.current?.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  if (!open) return null;

  const defaultIcon =
    variant === 'danger' ? (
      hideCancel ? (
        <AlertTriangle className="w-3.5 h-3.5" />
      ) : (
        <Trash2 className="w-3.5 h-3.5" />
      )
    ) : (
      <CheckCircle2 className="w-3.5 h-3.5" />
    );

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-dialog-title"
      className="fixed inset-0 m-0 z-50 bg-[#18181B]/60 flex items-center justify-center p-4 overscroll-contain"
      onClick={onCancel}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="w-full max-w-md bg-white border-2 border-[#18181B] text-[#18181B] shadow-[4px_4px_0px_#18181B] focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`w-6 h-6 text-white flex items-center justify-center shrink-0 ${
                variant === 'danger' ? 'bg-[#B91C1C]' : 'bg-[#BE185D]'
              }`}
              aria-hidden="true"
            >
              {icon ?? defaultIcon}
            </span>
            <h2
              id="modal-dialog-title"
              className="font-serif-exam text-base sm:text-lg font-bold"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close modal"
            className="text-[#E4E4E7] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <p className="text-sm text-[#18181B] leading-relaxed">{description}</p>
          {details && (
            <div className="p-3 bg-[#F4F4F6] border border-[#D4D4D8] font-mono-code text-xs text-[#3F3F46]">
              {details}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 bg-[#E4E4E7] border-t border-[#D4D4D8] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          {!hideCancel && (
            <button
              type="button"
              ref={cancelButtonRef}
              onClick={onCancel}
              className="px-4 py-2 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold text-[#18181B] hover:bg-[#F4F4F6] cursor-pointer transition-all"
            >
              {cancelLabel}
            </button>
          )}
          <button
            type="button"
            ref={confirmButtonRef}
            onClick={onConfirm}
            className={`px-4 py-2 border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold text-white cursor-pointer transition-all ${
              variant === 'danger'
                ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
                : 'bg-[#BE185D] hover:bg-[#9D174D]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
