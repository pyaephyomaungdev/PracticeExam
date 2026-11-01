import React from 'react';
import { cn } from '../../lib/utils';
import { Logo } from '../Logo';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'danger'
  | 'warning'
  | 'dark'
  | 'ghost';

export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  tactile?: boolean;
  fullWidth?: boolean;
  className?: string;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-[#BE185D] hover:bg-[#9D174D] text-white border-[#18181B]',
  secondary: 'bg-white hover:bg-[#FDF2F8] text-[#18181B] border-[#18181B]',
  danger: 'bg-[#B91C1C] hover:bg-[#991B1B] text-white border-[#18181B]',
  warning: 'bg-[#B45309] hover:bg-[#92400E] text-white border-[#18181B]',
  dark: 'bg-[#18181B] hover:bg-[#27272A] text-[#F4F4F6] border-[#18181B]',
  ghost:
    'bg-transparent hover:bg-white text-[#52525B] hover:text-[#18181B] border-transparent hover:border-[#D4D4D8]'
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'px-2.5 py-1 text-[11px] gap-1',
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
    'inline-flex items-center justify-center font-mono-code font-bold border cursor-pointer transition-all disabled:opacity-50 disabled:cursor-not-allowed',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    showTactile &&
      'shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B]',
    fullWidth && 'w-full',
    className
  );
}

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    ButtonStyleOptions {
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
        {loading ? <Logo size={logoSize} animated /> : leftIcon}
        {loading && loadingText !== undefined ? loadingText : children}
        {!loading && rightIcon}
      </button>
    );
  }
);

Button.displayName = 'Button';
