import Link from 'next/link';

import CatalogImage from '@/components/ui/CatalogImage';
import { BookmarkFilled, StarFilled } from '@/components/icons';
import { hrefFor, TYPE_LABEL, type CatalogSummary, type ContentType } from '@/lib/contentTypes';
import { formatFive, outOfFive } from '@/lib/v2/score';

/** The content-type label as plain text: "Film", "Series", "Game". */
export function V2TypeTag({ type }: { type: ContentType }) {
  return <span className="v2-type">{TYPE_LABEL[type]}</span>;
}

/** Where a catalogue score comes from: TMDB for films and series, IGDB for games. */
export const scoreSource = (type: ContentType) => (type === 'game' ? 'IGDB' : 'TMDB');

/**
 * A score out of five with a red star: "★ 4.2 / 5". Pass `fivePoint` for a
 * Velvet average (already 1–5) or `score` for a catalogue score out of 10.
 *
 * A catalogue score always carries its `source` label ("TMDB", "IGDB"), so
 * it can never be read as what Velvet's own community gave the title.
 */
export function V2Rating({
  score,
  fivePoint,
  source,
}: {
  score?: number | null;
  fivePoint?: number | null;
  source?: string;
}) {
  const value = fivePoint ?? (score == null ? null : outOfFive(score));
  if (value == null) return null;
  return (
    <span
      className="v2-rating"
      aria-label={`Rated ${formatFive(value)} out of 5${source ? ` on ${source}` : ' on Velvet'}`}
    >
      <StarFilled />
      <span aria-hidden>
        {formatFive(value)} <span className="v2-out-of">/ 5</span>
        {source && <span className="v2-source">{source}</span>}
      </span>
    </span>
  );
}

/**
 * The shared poster card: poster, title, score out of five. The same card is
 * used on Home, Discover, the watchlist and "More like this", so a saved
 * title looks saved everywhere it appears.
 */
export function V2PosterCard({
  item,
  sizes = '(max-width: 720px) 45vw, 16vw',
  priority = false,
  saved = false,
}: {
  item: CatalogSummary;
  sizes?: string;
  priority?: boolean;
  saved?: boolean;
}) {
  return (
    <Link href={hrefFor(item.type, item.id)} className="v2-card">
      <div className="v2-card-poster">
        {item.posterUrl ? (
          <CatalogImage src={item.posterUrl} alt="" variant="card" sizes={sizes} priority={priority} />
        ) : (
          <span className="v2-card-fallback">{item.title}</span>
        )}
        {saved && (
          <span className="v2-card-saved">
            <BookmarkFilled size={13} /> Saved
          </span>
        )}
      </div>
      <div className="v2-card-body">
        <span className="v2-card-title" title={item.title}>
          {item.title}
        </span>
        <span className="v2-card-meta">
          {item.score != null ? (
            <V2Rating score={item.score} source={scoreSource(item.type)} />
          ) : (
            <V2TypeTag type={item.type} />
          )}
        </span>
      </div>
    </Link>
  );
}
