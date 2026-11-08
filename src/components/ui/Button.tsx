import React from 'react';
import { cn } from '../../lib/utils';
import { Logo } from '../Logo';

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'warning' | 'dark' | 'ghost';

export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  tactile?: boolean;
  fullWidth?: boolean;
  className?: string;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-magenta hover:bg-magenta-deep text-white border-ink',
  secondary: 'bg-sheet hover:bg-magenta-tint text-ink border-ink',
  danger: 'bg-crimson hover:bg-crimson-deep text-white border-ink',
  warning: 'bg-amber hover:bg-amber-deep text-white border-ink',
  dark: 'bg-ink hover:bg-ink-raised text-booklet border-ink',
  ghost:
    'bg-transparent hover:bg-sheet text-muted hover:text-ink border-transparent hover:border-hairline'
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'px-2.5 py-1 text-xs gap-1',
  sm: 'px-3 py-1.5 text-xs gap-1.5',
  md: 'px-4 py-2 text-xs gap-2',
  lg: 'px-5 py-2.5 text-sm gap-2'
};

/**
 * Generates consistent Neo-Brutalist button classes across the application.
 */
export function getButtonClasses({
  variant = 'primary',
  size = 'md',
  tactile = true,
  fullWidth = false,
  className = ''
}: ButtonStyleOptions = {}): string {
  const isGhost = variant === 'ghost';
  const showTactile = tactile && !isGhost;

  return cn(
    'inline-flex items-center justify-center font-mono-code font-bold border cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    showTactile && 'shadow-tack press-tack',
    fullWidth && 'w-full',
    className
  );
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, ButtonStyleOptions {
  /** When true, displays the animated falling-blocks Logo and disables the button. */
  loading?: boolean;
  /** Optional text to replace `children` while `loading` is true. */
  loadingText?: React.ReactNode;
  /** Size of the animated Logo when `loading` is true. */
  logoSize?: number;
  /** Leading icon rendered when not loading. */
  leftIcon?: React.ReactNode;
  /** Trailing icon rendered after the label. */
  rightIcon?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      tactile = true,
      fullWidth = false,
      loading = false,
      loadingText,
      logoSize = 16,
      leftIcon,
      rightIcon,
      disabled,
      className,
      type = 'button',
      children,
      ...rest
    },
    ref
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={getButtonClasses({
          variant,
          size,
          tactile,
          fullWidth,
          className
        })}
        {...rest}
      >
        {/* Decorative: the button's own text names it ("Saving…"), not "Practice Exam". */}
        {loading ? <Logo size={logoSize} animated decorative /> : leftIcon}
        {loading && loadingText !== undefined ? loadingText : children}
        {!loading && rightIcon}
      </button>
    );
  }
);

Button.displayName = 'Button';
