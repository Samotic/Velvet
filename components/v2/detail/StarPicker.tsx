'use client';

import { useRef, useState, type KeyboardEvent } from 'react';

import { StarFilled } from '@/components/icons';

/**
 * Five stars as one radio group, the ARIA pattern for a single choice:
 *
 *  - Tab lands on the group once (on the chosen star, else the first), and the
 *    arrow keys move and select, as they do in any radio group.
 *  - Each star is announced as "4 out of 5 stars", and the chosen one as
 *    checked, so the value never rests on colour alone.
 *  - Hover previews without committing.
 */
export function StarPicker({
  value,
  onChange,
  label,
  id,
}: {
  value: number;
  onChange: (v: number) => void;
  label: string;
  id?: string;
}) {
  const [hover, setHover] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const shown = hover || value;

  const move = (e: KeyboardEvent, v: number) => {
    let next = v;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(5, v + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(1, v - 1);
    else if (e.key === 'Home') next = 1;
    else if (e.key === 'End') next = 5;
    else return;
    e.preventDefault();
    onChange(next);
    refs.current[next - 1]?.focus();
  };

  return (
    <div className="v2-stars" role="radiogroup" aria-label={label} id={id} onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((v) => (
        <button
          key={v}
          ref={(el) => {
            refs.current[v - 1] = el;
          }}
          type="button"
          role="radio"
          aria-checked={value === v}
          aria-label={`${v} out of 5 stars`}
          tabIndex={value ? (value === v ? 0 : -1) : v === 1 ? 0 : -1}
          className={v <= shown ? 'on' : undefined}
          onMouseEnter={() => setHover(v)}
          onClick={() => onChange(v)}
          onKeyDown={(e) => move(e, v)}
        >
          <StarFilled size={34} />
        </button>
      ))}
    </div>
  );
}
