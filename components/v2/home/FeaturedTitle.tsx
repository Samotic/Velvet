'use client';

import { useEffect, useState } from 'react';

import CatalogImage from '@/components/ui/CatalogImage';
import { V2ButtonLink } from '@/components/v2/Button';
import { getDetail } from '@/lib/catalog';
import { hrefFor, TYPE_LABEL, type CatalogDetail } from '@/lib/contentTypes';

import type { HomeItem } from './types';

const VIEW: Record<string, string> = { movie: 'View film', series: 'View series', game: 'View game' };

/**
 * The one featured title at the top of Home: wide artwork on the left, then
 * title, type · year · genre, a short description and a single action.
 *
 * Summaries carry a poster but no backdrop, so the detail is fetched for the
 * wide image (it is the same cached call the title page makes next). Until it
 * lands, or when a title has no backdrop, the poster stands in.
 */
export function FeaturedTitle({ lead, reason }: { lead: HomeItem | null; reason?: string }) {
  const [detail, setDetail] = useState<CatalogDetail | null>(null);
  const s = lead?.summary;

  useEffect(() => {
    setDetail(null);
    if (!s) return;
    const c = new AbortController();
    getDetail(s.type, s.id, c.signal).then(setDetail, () => {});
    return () => c.abort();
  }, [s?.type, s?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!s) {
    return (
      <section className="v2-featured" aria-busy="true" aria-label="Loading featured title">
        <div className="v2-featured-art v2-skeleton" />
        <div className="v2-featured-text">
          <div className="v2-skeleton" style={{ height: 34, width: '70%' }} />
          <div className="v2-skeleton" style={{ height: 18, width: '45%', marginTop: 14 }} />
          <div className="v2-skeleton" style={{ height: 66, marginTop: 18 }} />
        </div>
      </section>
    );
  }

  const backdrop = detail?.backdropUrl ?? null;
  const overview = (detail?.overview || s.overview || '').trim();
  const genre = (detail?.genres ?? s.genres)[0];

  return (
    <section className="v2-featured" aria-labelledby="featured-title">
      <div className={`v2-featured-art${backdrop ? '' : ' is-poster'}`}>
        {backdrop ? (
          <CatalogImage src={backdrop} alt="" variant="backdrop" priority sizes="(max-width: 720px) 100vw, 60vw" />
        ) : s.posterUrl ? (
          <CatalogImage src={s.posterUrl} alt="" variant="card" priority sizes="240px" />
        ) : null}
      </div>
      <div className="v2-featured-text">
        <h1 className="v2-featured-title" id="featured-title">
          {s.title}
        </h1>
        <p className="v2-meta">
          <span>{TYPE_LABEL[s.type]}</span>
          {s.year && <span>{s.year}</span>}
          {genre && <span>{genre}</span>}
        </p>
        {overview && <p className="v2-featured-overview">{overview}</p>}
        {reason && <p className="v2-featured-reason">{reason}</p>}
        <V2ButtonLink href={hrefFor(s.type, s.id)}>{VIEW[s.type]}</V2ButtonLink>
      </div>
    </section>
  );
}
