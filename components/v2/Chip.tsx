'use client';

import type { ComponentProps } from 'react';

import type { ContentType } from '@/lib/contentTypes';
import { useRipple } from '@/components/ui/Ripple';

/**
 * A toggle chip. `pressed` is announced through aria-pressed, which is also
 * what the stylesheet keys the selected look on, so the visual state and the
 * accessible state cannot disagree.
 *
 * `tone` adds the content-type dot (film / series / game).
 */
export function V2Chip({
  pressed = false,
  tone,
  className,
  onClick,
  children,
  ...rest
}: { pressed?: boolean; tone?: ContentType } & Omit<ComponentProps<'button'>, 'type'>) {
  const ripple = useRipple();
  return (
    <button
      {...rest}
      type="button"
      aria-pressed={pressed}
      className={`v2-chip ripple-host${tone ? ` v2-tone-${tone}` : ''}${className ? ` ${className}` : ''}`}
      onClick={(e) => {
        ripple(e);
        onClick?.(e);
      }}
    >
      {tone && <span className="v2-dot" aria-hidden />}
      {children}
    </button>
  );
}
