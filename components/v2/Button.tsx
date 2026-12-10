'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';

import { useRipple } from '@/components/ui/Ripple';

type Look = { variant?: 'primary' | 'ghost'; size?: 'sm' | 'md' | 'lg' };

const cls = ({ variant = 'primary', size = 'md' }: Look, extra?: string) =>
  [
    'v2-btn',
    'ripple-host',
    variant === 'ghost' && 'v2-btn--ghost',
    size !== 'md' && `v2-btn--${size}`,
    extra,
  ]
    .filter(Boolean)
    .join(' ');

/** The one button. Primary is the filled accent pill sign-in uses; ghost is outlined. */
export function V2Button({
  variant,
  size,
  className,
  onClick,
  children,
  type = 'button',
  ...rest
}: Look & ComponentProps<'button'>) {
  const ripple = useRipple();
  return (
    <button
      {...rest}
      type={type}
      className={cls({ variant, size }, className)}
      onClick={(e) => {
        ripple(e);
        onClick?.(e);
      }}
    >
      {children}
    </button>
  );
}

/** Same look, for navigation. */
export function V2ButtonLink({
  variant,
  size,
  className,
  onClick,
  children,
  ...rest
}: Look & ComponentProps<typeof Link>) {
  const ripple = useRipple();
  return (
    <Link
      {...rest}
      className={cls({ variant, size }, className)}
      onClick={(e) => {
        ripple(e);
        onClick?.(e);
      }}
    >
      {children}
    </Link>
  );
}
