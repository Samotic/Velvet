'use client';

import { useSyncExternalStore } from 'react';

/**
 * How many columns the shared `.rail` grid has right now.
 *
 * Follows the breakpoints in globals.css (2 → 3 → 4 → 5 → 6 at 560, 900, 1180
 * and 1360px), plus a seventh column from 1600px, where the wider v2
 * container (--v2-max, 1720px) has room for it. v2 rows set their own
 * grid-template-columns from this number, so the extra step needs no CSS. A
 * rail that knows its column count can show exactly one full row: no orphaned
 * card, and no empty slot on the right.
 */
const STEPS: [query: string, cols: number][] = [
  ['(min-width: 1600px)', 7],
  ['(min-width: 1360px)', 6],
  ['(min-width: 1180px)', 5],
  ['(min-width: 900px)', 4],
  ['(min-width: 560px)', 3],
];

function read(): number {
  for (const [q, cols] of STEPS) if (window.matchMedia(q).matches) return cols;
  return 2;
}

function subscribe(onChange: () => void): () => void {
  const lists = STEPS.map(([q]) => window.matchMedia(q));
  lists.forEach((l) => l.addEventListener('change', onChange));
  return () => lists.forEach((l) => l.removeEventListener('change', onChange));
}

export function useRailColumns(): number {
  return useSyncExternalStore(subscribe, read, () => 6);
}
