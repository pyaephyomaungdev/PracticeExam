import React from 'react';
import { cn } from '../../lib/utils';

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  variant?: 'card' | 'dashed' | 'plain';
}

/**
 * Standardized Neo-Brutalist empty state component for lists, cards, and sections.
 * Displays an icon badge, title, descriptive hint, and optional action trigger.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  variant = 'card',
  className,
  ...rest
}: EmptyStateProps) {
  const variantStyles = {
    card: 'bg-white border-2 border-ink shadow-lift',
    dashed: 'bg-sheet/50 border-2 border-dashed border-hairline',
    plain: 'bg-transparent border border-hairline'
  }[variant];

  return (
    <div
      className={cn(
        'p-6 sm:p-8 text-center flex flex-col items-center justify-center space-y-3',
        variantStyles,
        className
      )}
      {...rest}
    >
      {icon && (
        <div className="w-12 h-12 bg-magenta-tint border border-ink shadow-tack flex items-center justify-center text-magenta shrink-0">
          {icon}
        </div>
      )}
      <div className="space-y-1 max-w-sm">
        <h3 className="font-bold text-sm text-ink">{title}</h3>
        {description && (
          <p className="text-xs text-muted leading-relaxed font-sans">{description}</p>
        )}
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
