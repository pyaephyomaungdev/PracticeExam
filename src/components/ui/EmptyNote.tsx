import React from 'react';
import { cn } from '../../lib/utils';

/**
 * Canonical muted note for empty list/section states ("No attempts yet.").
 * One markup pattern replaces the four hand-rolled variants; pass `className`
 * only to adjust size inside dense contexts (e.g. `text-xs`).
 */
export interface EmptyNoteProps extends React.HTMLAttributes<HTMLParagraphElement> {
  children: React.ReactNode;
}

export function EmptyNote({ className, children, ...rest }: EmptyNoteProps) {
  return (
    <p className={cn('text-sm text-muted', className)} {...rest}>
      {children}
    </p>
  );
}
