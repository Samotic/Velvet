'use client';

import { V2PosterCard } from '@/components/v2/PosterCard';
import type { FeedItem } from '@/lib/feed';

import { homeKey, type HomeItem } from './types';

/**
 * One full row of posters on the shared `.rail` grid.
 *
 * The caller passes exactly one row's worth. When a rail holds fewer titles
 * than the grid has columns, the columns shrink to match, so the row still
 * runs edge to edge instead of leaving an empty slot on the right.
 *
 * Titles from the personal feed carry their reason line and a "Not for me"
 * button: shown on hover or keyboard focus with a pointer, always on touch
 * screens, where there is no hover to reveal it.
 */
export function PosterRow({
  items,
  columns,
  onDismiss,
  saved,
}: {
  items: HomeItem[];
  columns: number;
  onDismiss?: (item: FeedItem) => void;
  saved?: Set<string>;
}) {
  const cols = Math.min(columns, items.length);
  return (
    <div className="rail v2-row" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {items.map((it, i) => (
        <div key={homeKey(it)} className="v2-feed-card">
          <V2PosterCard
            item={it.summary}
            sizes={`(max-width: 560px) 50vw, ${Math.ceil(100 / cols)}vw`}
            priority={i < 2}
            saved={saved?.has(homeKey(it))}
          />
          {it.reason && <p className="v2-feed-reason">{it.reason}</p>}
          {it.feed && onDismiss && (
            <button
              type="button"
              className="v2-dismiss"
              onClick={() => onDismiss(it.feed!)}
              title="Not for me — this also teaches Velvet your taste"
              aria-label={`Not for me: ${it.summary.title}`}
            >
              Not for me
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
