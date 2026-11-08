import React, { useRef } from 'react';
import { AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { scriptAttrs } from '../../lib/lang';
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
  /**
   * Escape, the ✕ button and a backdrop tap. Defaults to `onCancel`. Pass it when the Cancel
   * button starts a follow-up step (for example a second question), so dismissing the dialog
   * just closes it.
   */
  onDismiss?: () => void;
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
  onCancel,
  onDismiss
}) => {
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  // Danger dialogs land on the safe action so a hasty Enter can't confirm;
  // ordinary confirms land on the primary action.
  const initialFocusRef = variant === 'danger' && !hideCancel ? cancelButtonRef : confirmButtonRef;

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
      onClose={onDismiss ?? onCancel}
      title={title}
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
        // Descriptions often quote a bank title, which can be Myanmar.
        <p {...scriptAttrs(description)} className="text-sm text-ink leading-relaxed">
          {description}
        </p>
      )}
      {details && (
        <div className="p-3 bg-booklet border border-hairline font-mono-code text-xs text-pencil">
          {details}
        </div>
      )}
    </ModalDialog>
  );
};
