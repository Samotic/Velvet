import Link from 'next/link';

import CatalogImage from '@/components/ui/CatalogImage';
import { V2Rating, V2TypeTag } from '@/components/v2/PosterCard';
import { hrefFor } from '@/lib/contentTypes';
import { initial } from '@/lib/format';

import { homeKey, type HomeItem } from './types';

/** How many landscape cards fit across the grid: one per two poster columns. */
export const gamesPerRow = (columns: number) => Math.max(1, Math.floor(columns / 2));

/**
 * Rail style (c): landscape cards for games. Cover on the left, title, score,
 * genres and a short summary on the right. Two rows, each one landscape card
 * per two poster columns, so the cards line up with the rails above them.
 */
export function GameRow({ items, columns }: { items: HomeItem[]; columns: number }) {
  const perRow = Math.min(gamesPerRow(columns), items.length);
  return (
    <div className="rail v2-row v2-games" style={{ gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))` }}>
      {items.map((it) => {
        const s = it.summary;
        return (
          <Link key={homeKey(it)} href={hrefFor(s.type, s.id)} className="v2-game-card v2-panel">
            <span className="v2-game-cover">
              {s.posterUrl ? (
                <CatalogImage src={s.posterUrl} alt={s.title} variant="card" sizes="(max-width: 560px) 40vw, 14vw" />
              ) : (
                <span className="v2-card-fallback" aria-hidden>
                  {initial(s.title)}
                </span>
              )}
            </span>
            <span className="v2-game-body">
              <span className="v2-card-meta">
                <V2TypeTag type={s.type} />
                <V2Rating score={s.score} />
              </span>
              <span className="v2-h3 v2-game-title">{s.title}</span>
              {s.genres.length > 0 && <span className="v2-game-genres">{s.genres.slice(0, 3).join(' · ')}</span>}
              {s.overview && <span className="v2-game-overview">{s.overview}</span>}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
