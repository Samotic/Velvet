import Link from 'next/link';

import CatalogImage from '@/components/ui/CatalogImage';
import { V2Rating, V2TypeTag } from '@/components/v2/PosterCard';
import { hrefFor } from '@/lib/contentTypes';
import { initial } from '@/lib/format';

import { homeKey, type HomeItem } from './types';

/**
 * Rail style (b): ranked, with a large outlined numeral behind each poster.
 * The rank is also said in words for screen readers.
 */
export function RankedRow({ items, columns }: { items: HomeItem[]; columns: number }) {
  const cols = Math.min(columns, items.length);
  return (
    <ol className="rail v2-row v2-ranked" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {items.map((it, i) => {
        const s = it.summary;
        return (
          <li key={homeKey(it)}>
            <Link href={hrefFor(s.type, s.id)} className="v2-ranked-card">
              <span className="v2-rank" aria-hidden>
                {i + 1}
              </span>
              <span className="v2-sr">Number {i + 1}: </span>
              <span className="v2-ranked-poster v2-card-poster">
                {s.posterUrl ? (
                  <CatalogImage src={s.posterUrl} alt={s.title} variant="card" sizes={`${Math.ceil(70 / cols)}vw`} />
                ) : (
                  <span className="v2-card-fallback" aria-hidden>
                    {initial(s.title)}
                  </span>
                )}
              </span>
              <span className="v2-ranked-body">
                <span className="v2-card-title">{s.title}</span>
                <span className="v2-card-meta">
                  <V2TypeTag type={s.type} />
                  <V2Rating score={s.score} />
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}
