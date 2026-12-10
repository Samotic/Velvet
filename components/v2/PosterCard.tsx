import Link from 'next/link';

import CatalogImage from '@/components/ui/CatalogImage';
import { StarFilled } from '@/components/icons';
import { hrefFor, TYPE_LABEL, type CatalogSummary, type ContentType } from '@/lib/contentTypes';
import { formatScore, initial } from '@/lib/format';

/** The content-type label, coloured by type. */
export function V2TypeTag({ type }: { type: ContentType }) {
  return <span className={`v2-type v2-tone-${type}`}>{TYPE_LABEL[type]}</span>;
}

/** A score out of 10, always through formatScore so 8 prints as 8.0. */
export function V2Rating({ score }: { score: number | null }) {
  if (score == null) return null;
  return (
    <span className="v2-rating" aria-label={`Rated ${formatScore(score)} out of 10`}>
      <StarFilled />
      {formatScore(score)}
    </span>
  );
}

/**
 * The shared poster card: the poster is the hero, the text sits under it.
 *
 * Phase 6 replaces the image source with the v2 sizing helpers; until then it
 * uses the existing CatalogImage unchanged.
 */
export function V2PosterCard({
  item,
  sizes = '(max-width: 720px) 45vw, 16vw',
  priority = false,
}: {
  item: CatalogSummary;
  sizes?: string;
  priority?: boolean;
}) {
  return (
    <Link href={hrefFor(item.type, item.id)} className="v2-card">
      <div className="v2-card-poster">
        {item.posterUrl ? (
          <CatalogImage
            src={item.posterUrl}
            alt={item.title}
            variant="card"
            sizes={sizes}
            priority={priority}
          />
        ) : (
          <span className="v2-card-fallback" aria-hidden>
            {initial(item.title)}
          </span>
        )}
      </div>
      <div className="v2-card-body">
        <span className="v2-card-title">{item.title}</span>
        <span className="v2-card-meta">
          <V2TypeTag type={item.type} />
          <V2Rating score={item.score} />
        </span>
      </div>
    </Link>
  );
}
