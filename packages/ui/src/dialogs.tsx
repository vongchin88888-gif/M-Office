import * as React from 'react';
import { Button, Card, CardContent, CardHeader, CardTitle } from './base';

export interface FormDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  closeLabel?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export function FormDialog({
  open,
  onClose,
  title,
  description,
  closeLabel = 'Close',
  footer,
  children,
  maxWidthClass = 'max-w-lg',
}: FormDialogProps) {
  const titleId = React.useId();

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <Card className={`w-full ${maxWidthClass} max-h-[90vh] flex flex-col overflow-hidden`}>
        <CardHeader className="flex flex-row items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="min-w-0">
            <CardTitle id={titleId}>{title}</CardTitle>
            {description ? (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{description}</p>
            ) : null}
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label={closeLabel}
            className="h-8 w-8 shrink-0 p-0"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              className="h-4 w-4"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </Button>
        </CardHeader>
        <CardContent className="flex-1 overflow-y-auto pt-4">{children}</CardContent>
        {footer ? (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800 px-5 py-3 bg-slate-50/70 dark:bg-slate-950/40">
            {footer}
          </div>
        ) : null}
      </Card>
    </div>
  );
}

export interface ConfirmationDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  processingLabel?: string;
  variant?: 'primary' | 'danger';
  loading?: boolean;
  children?: React.ReactNode;
}

export function ConfirmationDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel,
  cancelLabel,
  processingLabel,
  variant = 'danger',
  loading = false,
  children,
}: ConfirmationDialogProps) {
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      closeLabel={cancelLabel}
      maxWidthClass="max-w-md"
      footer={
        <>
          <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={variant} size="sm" onClick={() => void onConfirm()} disabled={loading}>
            {loading ? (processingLabel ?? confirmLabel) : confirmLabel}
          </Button>
        </>
      }
    >
      {children ?? (
        <p className="text-sm text-slate-600 dark:text-slate-300">{description ?? title}</p>
      )}
    </FormDialog>
  );
}
