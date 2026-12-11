'use client';

import { notFound } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { AiOpinion } from '@/components/detail/AiOpinion';
import { Bookmark, BookmarkFilled, Share, StarFilled } from '@/components/icons';
import { useToast } from '@/components/Toast';
import CatalogImage from '@/components/ui/CatalogImage';
import { Reveal } from '@/components/ui/Reveal';
import { V2Button } from '@/components/v2/Button';
import { V2PosterCard } from '@/components/v2/PosterCard';
import { useRailColumns } from '@/components/v2/useRailColumns';
import { useSavedKeys } from '@/components/v2/useSaved';
import { ApiError } from '@/lib/api';
import { getDetail } from '@/lib/catalog';
import { TYPE_LABEL, type CatalogDetail, type ContentType, type RatingSummary } from '@/lib/contentTypes';
import { compactCount } from '@/lib/format';
import { getRatingSummary, getWatchlist, onLibraryChange, toggleWatchlist } from '@/lib/ratings';
import { keyOf } from '@/lib/v2/homeRails';
import { formatFive, outOfFive } from '@/lib/v2/score';

import '../home/home.css';
import './detail.css';

import { RatingPanel } from './RatingPanel';
import { Reviews } from './Reviews';

/**
 * One title, whatever its kind: films, series and games share this screen,
 * because the backend maps all three into `CatalogDetail`. It shows the
 * metadata the catalogue supplies and nothing it does not: runtime and
 * certification when they exist, never an invented season count or platform.
 *
 * Top: artwork, title, type · year · runtime · genre, the community score, a
 * short description, then Rate (primary) and Save (secondary). Rate moves
 * focus to the inline "Your rating" panel. Further down: cast, the AI's take
 * for this user, community reviews, and more like this.
 */
export function V2Detail({ type, id }: { type: ContentType; id: string }) {
  const toast = useToast();
  const { isAuthenticated } = useAuth();
  const columns = useRailColumns();
  const savedKeys = useSavedKeys();

  const [item, setItem] = useState<CatalogDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [summary, setSummary] = useState<RatingSummary | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const c = new AbortController();
    setItem(null);
    setMissing(false);
    getDetail(type, id, c.signal)
      .then(setItem)
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setMissing(err instanceof ApiError ? err.status === 404 || err.status >= 400 : true);
      });
    return () => c.abort();
  }, [type, id]);

  useEffect(() => {
    let cancelled = false;
    getRatingSummary(id, type)
      .then((s) => !cancelled && setSummary(s))
      .catch(() => !cancelled && setSummary({ average: null, count: 0, distribution: [0, 0, 0, 0, 0] }));
    return () => {
      cancelled = true;
    };
  }, [id, type, refreshKey]);

  // The saved state follows the library broadcast, so saving elsewhere shows here.
  const syncSaved = useCallback(() => {
    if (!isAuthenticated) return setSaved(false);
    void getWatchlist()
      .then((list) => setSaved(list.some((w) => w.contentId === id && w.contentType === type)))
      .catch(() => {});
  }, [isAuthenticated, id, type]);
  useEffect(() => onLibraryChange(syncSaved), [syncSaved]);

  const bump = useCallback(() => setRefreshKey((k) => k + 1), []);

  if (missing) notFound();
  if (!item) return <DetailSkeleton />;

  async function toggleSave() {
    if (!item) return;
    if (!isAuthenticated) {
      toast.bad('Sign in to save titles');
      return;
    }
    if (saving) return;
    const next = !saved;
    setSaved(next);
    setSaving(true);
    try {
      const confirmed = await toggleWatchlist({
        contentId: item.id,
        contentType: item.type,
        contentTitle: item.title,
        poster: item.posterUrl,
        year: item.year,
      });
      setSaved(confirmed);
      toast(confirmed ? 'Saved to your watchlist' : 'Removed from your watchlist');
    } catch {
      setSaved(!next);
      toast.bad('Could not update your watchlist');
    } finally {
      setSaving(false);
    }
  }

  function rate() {
    const el = panel.current;
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    // A saved rating shows as a summary: Rate opens it for editing first.
    el.querySelector<HTMLElement>('[data-rate-edit]')?.click();
    // Land on the chosen star (or the first), the group's one tab stop.
    requestAnimationFrame(() => {
      const star = el.querySelector<HTMLElement>('[role="radio"][tabindex="0"]') ?? el;
      star.focus({ preventScroll: true });
    });
  }

  async function share() {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${item!.title} on Velvet`, url });
      } catch {
        /* dismissed */
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Link copied');
    } catch {
      toast.bad('Could not copy the link');
    }
  }

  const community = summary && summary.count > 0 && summary.average != null ? summary.average : null;
  const source = item.score != null ? outOfFive(item.score) : null;
  const overviewLong = item.overview.length > 420;
  const similar = item.similar.slice(0, columns);

  return (
    <article className="v2-detail">
      <section className="v2-detail-top">
        <div className="v2-detail-poster">
          {item.posterUrl ? (
            <CatalogImage src={item.posterUrl} alt={`${item.title} artwork`} variant="detail" priority sizes="(max-width: 720px) 44vw, 260px" />
          ) : (
            <span className="v2-card-fallback">{item.title}</span>
          )}
        </div>

        <div className="v2-detail-info">
          <h1 className="v2-h1 v2-detail-title">{item.title}</h1>
          <p className="v2-meta v2-detail-meta">
            <span>{TYPE_LABEL[item.type]}</span>
            {item.year && <span>{item.year}</span>}
            {item.runtime && <span>{item.runtime}</span>}
            {item.genres[0] && <span>{item.genres.slice(0, 2).join(', ')}</span>}
            {item.certification && <span>{item.certification}</span>}
          </p>

          <div className="v2-score-block">
            {community != null ? (
              <p className="v2-score">
                Community score: <strong>{formatFive(community)}</strong> <span>/ 5</span>
                <small>
                  {compactCount(summary!.count)} Velvet rating{summary!.count === 1 ? '' : 's'}
                </small>
              </p>
            ) : (
              <p className="v2-score">
                Community score: <span className="v2-score-none">no Velvet ratings yet</span>
              </p>
            )}
            {source != null && (
              <p className="v2-score-source">
                <StarFilled size={14} /> {formatFive(source)} / 5 from {item.type === 'game' ? 'IGDB' : 'TMDB'}
                {item.voteCount > 0 && ` (${compactCount(item.voteCount)} votes)`}
              </p>
            )}
          </div>

          {item.overview && (
            <p className="v2-detail-overview">
              {overviewLong && !expanded ? `${item.overview.slice(0, 420).trimEnd()}… ` : `${item.overview} `}
              {overviewLong && !expanded && (
                <button type="button" className="v2-link-btn" onClick={() => setExpanded(true)}>
                  Read more
                </button>
              )}
            </p>
          )}

          <div className="v2-detail-actions">
            <V2Button size="lg" onClick={rate}>
              Rate
            </V2Button>
            <V2Button
              size="lg"
              variant="ghost"
              aria-pressed={saved}
              onClick={() => void toggleSave()}
              disabled={saving}
            >
              {saved ? <BookmarkFilled size={20} /> : <Bookmark />}
              {saved ? 'Saved' : 'Save'}
            </V2Button>
            <button type="button" className="v2-icon-quiet" aria-label="Share this title" onClick={() => void share()}>
              <Share />
            </button>
          </div>
        </div>
      </section>

      <hr className="v2-rule" />

      <RatingPanel ref={panel} item={item} onSaved={bump} reloadKey={refreshKey} />

      {item.cast.length > 0 && (
        <Reveal as="section" className="v2-section" aria-labelledby="cast-title">
          <header className="v2-section-head">
            <h2 className="v2-h2" id="cast-title">
              Cast
            </h2>
          </header>
          <ul className="v2-cast">
            {item.cast.slice(0, 12).map((c) => (
              <li key={c.id}>
                <span className="v2-cast-photo">
                  {c.photoUrl ? <CatalogImage src={c.photoUrl} alt="" variant="person" sizes="72px" /> : c.name[0]}
                </span>
                <span className="v2-cast-name">{c.name}</span>
                {c.role && <span className="v2-cast-role">{c.role}</span>}
              </li>
            ))}
          </ul>
        </Reveal>
      )}

      <Reveal as="section" className="v2-section v2-legacy-block">
        <AiOpinion item={item} />
      </Reveal>

      <Reveal className="v2-section">
        <Reviews contentId={item.id} contentType={item.type} refreshKey={refreshKey} onChanged={bump} />
      </Reveal>

      {similar.length > 0 && (
        <Reveal as="section" className="v2-section" aria-labelledby="similar-title">
          <header className="v2-section-head">
            <h2 className="v2-h2" id="similar-title">
              More like this
            </h2>
          </header>
          <div className="rail v2-row" style={{ gridTemplateColumns: `repeat(${Math.min(columns, similar.length)}, minmax(0, 1fr))` }}>
            {similar.map((s) => (
              <V2PosterCard key={`${s.type}-${s.id}`} item={s} saved={savedKeys.has(keyOf(s.type, s.id))} />
            ))}
          </div>
        </Reveal>
      )}
    </article>
  );
}

function DetailSkeleton() {
  return (
    <article className="v2-detail" aria-busy="true" aria-label="Loading title">
      <section className="v2-detail-top">
        <div className="v2-detail-poster v2-skeleton" />
        <div className="v2-detail-info">
          <div className="v2-skeleton" style={{ height: 44, width: '60%' }} />
          <div className="v2-skeleton" style={{ height: 20, width: '40%', marginTop: 16 }} />
          <div className="v2-skeleton" style={{ height: 28, width: '35%', marginTop: 22 }} />
          <div className="v2-skeleton" style={{ height: 52, marginTop: 22 }} />
          <div className="v2-skeleton" style={{ height: 52, width: 300, marginTop: 26 }} />
        </div>
      </section>
    </article>
  );
}
