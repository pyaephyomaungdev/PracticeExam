import React, { useRef } from 'react';
import { AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { Button } from './Button';
import { ModalDialog } from './ModalDialog';

export interface ConfirmModalProps {
  open: boolean;
  title: string;
  description?: string;
  details?: React.ReactNode;
  icon?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'primary' | 'danger';
  hideCancel?: boolean;
  loading?: boolean;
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
  loading = false,
  onConfirm,
  onCancel
}) => {
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  // Danger dialogs land on the safe action so a hasty Enter can't confirm;
  // ordinary confirms land on the primary action.
  const initialFocusRef =
    variant === 'danger' && !hideCancel ? cancelButtonRef : confirmButtonRef;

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

  return (
    <ModalDialog
      open={open}
      onClose={onCancel}
      title={title}
      titleId="modal-dialog-title"
      icon={icon ?? defaultIcon}
      variant={variant}
      maxWidth="md"
      initialFocusRef={initialFocusRef}
      bodyClassName="space-y-3"
      footer={
        <>
          {!hideCancel && (
            <Button
              ref={cancelButtonRef}
              variant="secondary"
              onClick={onCancel}
              className="hover:bg-booklet"
            >
              {cancelLabel}
            </Button>
          )}
          <Button
            ref={confirmButtonRef}
            variant={variant === 'danger' ? 'danger' : 'primary'}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {description && (
        <p className="text-sm text-ink leading-relaxed">{description}</p>
      )}
      {details && (
        <div className="p-3 bg-booklet border border-hairline font-mono-code text-xs text-pencil">
          {details}
        </div>
      )}
    </ModalDialog>
  );
};
