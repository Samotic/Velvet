'use client';

import { useCallback, useEffect, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { Bookmark, BookmarkFilled } from '@/components/icons';
import { useToast } from '@/components/Toast';
import CatalogImage from '@/components/ui/CatalogImage';
import { V2Button, V2ButtonLink } from '@/components/v2/Button';
import { V2Rating, V2TypeTag } from '@/components/v2/PosterCard';
import { hrefFor, type CatalogSummary } from '@/lib/contentTypes';
import { splitTitle } from '@/lib/format';
import { getWatchlist, onLibraryChange, toggleWatchlist } from '@/lib/ratings';

import { homeKey, type HomeItem } from './types';

/**
 * The "Tonight for you" panel: one featured title with the signature split
 * headline, why it was picked, and a fan of three more posters.
 *
 * The watchlist button is the same optimistic toggle the old hero used: it
 * flips at once, confirms against the server, and rolls back with a toast on
 * failure. It listens to library changes so a save made elsewhere shows here.
 */
export function TonightHero({ lead, fan }: { lead: HomeItem | null; fan: HomeItem[] }) {
  if (!lead) {
    return (
      <section className="v2-hero v2-tonight" aria-busy="true" aria-label="Tonight for you">
        <div className="v2-tonight-copy">
          <span className="v2-eyebrow">Tonight for you</span>
          <div className="v2-skeleton" style={{ height: 64, width: '70%' }} />
          <div className="v2-skeleton" style={{ height: 18, width: '40%' }} />
          <div className="v2-skeleton" style={{ height: 52, width: '85%' }} />
        </div>
        <div className="v2-tonight-fan" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className={`v2-fan-card v2-fan-${i} v2-skeleton`} />
          ))}
        </div>
      </section>
    );
  }

  const s = lead.summary;
  const title = splitTitle(s.title);

  return (
    <section className="v2-hero v2-tonight" aria-labelledby="tonight-title">
      <div className="v2-tonight-copy">
        <span className="v2-eyebrow">Tonight for you</span>
        <h1 className="v2-h1" id="tonight-title">
          {title.lead && <>{title.lead} </>}
          <span className="v2-italic">{title.accent}</span>
        </h1>
        <div className="v2-tonight-meta">
          <V2TypeTag type={s.type} />
          <V2Rating score={s.score} />
          {s.year && <span className="v2-muted">{s.year}</span>}
          {s.genres.slice(0, 2).map((g) => (
            <span key={g} className="v2-muted">
              {g}
            </span>
          ))}
        </div>
        <p className="v2-body v2-tonight-why">{lead.reason || s.overview}</p>
        <div className="v2-tonight-actions">
          <V2ButtonLink href={hrefFor(s.type, s.id)} size="lg">
            Open title
          </V2ButtonLink>
          <WatchlistButton item={s} />
        </div>
      </div>

      <div className="v2-tonight-fan" aria-hidden>
        {fan.slice(0, 3).map((f, i) => (
          <div key={homeKey(f)} className={`v2-fan-card v2-fan-${i}`}>
            {f.summary.posterUrl && (
              <CatalogImage src={f.summary.posterUrl} alt="" variant="card" sizes="240px" priority={i === 1} />
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function WatchlistButton({ item }: { item: CatalogSummary }) {
  const toast = useToast();
  const { isAuthenticated } = useAuth();
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const sync = useCallback(() => {
    if (!isAuthenticated) return setSaved(false);
    void getWatchlist()
      .then((list) => setSaved(list.some((w) => w.contentId === item.id && w.contentType === item.type)))
      .catch(() => setSaved(false));
  }, [isAuthenticated, item.id, item.type]);

  useEffect(() => onLibraryChange(sync), [sync]);

  async function save() {
    if (busy) return;
    const next = !saved;
    setSaved(next);
    setBusy(true);
    try {
      const confirmed = await toggleWatchlist({
        contentId: item.id,
        contentType: item.type,
        contentTitle: item.title,
        poster: item.posterUrl,
        year: item.year,
      });
      setSaved(confirmed);
      toast(confirmed ? 'Added to watchlist' : 'Removed from watchlist');
    } catch {
      setSaved(!next);
      toast.bad('Could not update your watchlist');
    } finally {
      setBusy(false);
    }
  }

  return (
    <V2Button variant="ghost" size="lg" onClick={() => void save()} aria-pressed={saved} disabled={busy}>
      {saved ? <BookmarkFilled /> : <Bookmark />}
      <span>{saved ? 'On your watchlist' : 'Add to watchlist'}</span>
    </V2Button>
  );
}
