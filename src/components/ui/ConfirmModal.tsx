import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  details?: React.ReactNode;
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
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'primary',
  hideCancel = false,
  onConfirm,
  onCancel
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-dialog-title"
      className="fixed inset-0 z-50 bg-[#18181B]/60 flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md bg-white border-2 border-[#18181B]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                variant === 'danger' ? 'text-[#F87171]' : 'text-[#F472B6]'
              }`}
            />
            <h3
              id="modal-dialog-title"
              className="font-serif-exam text-base sm:text-lg font-bold"
            >
              {title}
            </h3>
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
              onClick={onCancel}
              className="px-4 py-2 bg-white border border-[#18181B] font-mono-code text-xs font-bold text-[#18181B] hover:bg-[#F4F4F6] cursor-pointer"
            >
              {cancelLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 font-mono-code text-xs font-bold text-white cursor-pointer ${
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
};
