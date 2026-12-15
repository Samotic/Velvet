'use client';

import { useEffect, useId, useRef } from 'react';

import { V2Button } from '@/components/v2/Button';
import type { Theme } from '@/lib/theme';

/**
 * "Switch to Dark mode?" — the confirm step between choosing the other mode
 * and the interface changing. The current theme stays on screen behind it
 * until "Yes, switch"; Cancel, Escape and a click on the veil all leave
 * everything as it was.
 *
 * Same shell as the review delete confirm (`.v2-dialog`), so it is already
 * styled for both themes. Focus starts on "Yes, switch": the user has just
 * asked for this, and nothing here is destructive.
 */
export function ThemeConfirm({
  target,
  onCancel,
  onConfirm,
}: {
  target: Theme;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    // "Yes, switch" is the last button in the box.
    box.current?.querySelector<HTMLButtonElement>('.v2-dialog-actions button:last-child')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      // Keep Tab inside the two buttons while the dialog is open.
      if (e.key === 'Tab' && box.current) {
        const buttons = Array.from(box.current.querySelectorAll<HTMLButtonElement>('button'));
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = e.shiftKey ? (i <= 0 ? buttons.length - 1 : i - 1) : (i + 1) % buttons.length;
        e.preventDefault();
        buttons[next]?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const name = target === 'dark' ? 'Dark' : 'Light';

  return (
    <div className="v2-dialog-veil" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div ref={box} className="v2-dialog v2-theme-confirm" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="v2-dialog-title">
          Switch to {name} mode?
        </h2>
        <div className="v2-dialog-actions">
          <V2Button variant="quiet" onClick={onCancel}>
            Cancel
          </V2Button>
          <V2Button onClick={onConfirm}>
            Yes, switch
          </V2Button>
        </div>
      </div>
    </div>
  );
}
