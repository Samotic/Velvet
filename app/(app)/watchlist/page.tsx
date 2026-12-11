'use client';

import CatalogImage from '@/components/ui/CatalogImage';
import { CARD_SIZES } from '@/lib/images';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { useToast } from '@/components/Toast';
import { EmptyState, PosterGridSkeleton } from '@/components/ui/States';
import { Close, Filter, StarFilled } from '@/components/icons';
import { V2Button } from '@/components/v2/Button';
import { ProgressDialog } from '@/components/v2/watchlist/ProgressDialog';
import '@/components/v2/watchlist/watchlist.css';
import {
  hrefFor,
  TYPE_LABEL,
  WATCH_STATUS_LABEL,
  type ContentType,
  type WatchlistItem,
  type WatchStatus,
} from '@/lib/contentTypes';
import {
  getWatchlist,
  onLibraryChange,
  removeFromWatchlist,
  updateWatchlistItem,
  type WatchlistPatch,
} from '@/lib/ratings';
import { progressFraction, progressSummary, startLabel } from '@/lib/v2/progress';

type SortKey = 'added' | 'title' | 'rating' | 'year';

const SORTS: { id: SortKey; label: string }[] = [
  { id: 'added', label: 'Date Added' },
  { id: 'title', label: 'Title' },
  { id: 'rating', label: 'Rating' },
  { id: 'year', label: 'Year' },
];

const TYPE_FILTER_LABEL: Record<ContentType, string> = { movie: 'Films', series: 'Series', game: 'Games' };

export default function WatchlistPage() {
  return (
    <ProtectedRoute>
      <Watchlist />
    </ProtectedRoute>
  );
}

function Watchlist() {
  const toast = useToast();

  const [items, setItems] = useState<WatchlistItem[] | null>(null);
  const [tab, setTab] = useState<WatchStatus>('want');
  const [typeFilter, setTypeFilter] = useState<ContentType | 'all'>('all');
  const [sort, setSort] = useState<SortKey>('added');
  const [editing, setEditing] = useState<WatchlistItem | null>(null);

  const load = useCallback(() => {
    getWatchlist()
      .then(setItems)
      .catch(() => setItems([]));
  }, []);

  useEffect(() => onLibraryChange(load), [load]);

  const counts = useMemo(() => {
    const c: Record<WatchStatus, number> = { want: 0, watching: 0, finished: 0 };
    for (const i of items ?? []) c[i.status] += 1;
    return c;
  }, [items]);

  const visible = useMemo(() => {
    let list = (items ?? []).filter((i) => i.status === tab);
    if (typeFilter !== 'all') list = list.filter((i) => i.contentType === typeFilter);

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sort) {
        case 'title':
          return a.contentTitle.localeCompare(b.contentTitle);
        case 'rating':
          return (b.myRating ?? 0) - (a.myRating ?? 0);
        case 'year':
          return (b.year ?? '').localeCompare(a.year ?? '');
        default:
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });
    return sorted;
  }, [items, tab, typeFilter, sort]);

  async function remove(item: WatchlistItem) {
    const snapshot = items;
    setItems((prev) => prev?.filter((i) => i.id !== item.id) ?? prev);
    try {
      await removeFromWatchlist(item.id);
      toast('Removed from watchlist');
    } catch {
      setItems(snapshot ?? null);
      toast.bad('Could not remove that');
    }
  }

  /**
   * One optimistic write for every progress change: the card moves at once,
   * and on failure it moves back and says so. The server's answer replaces the
   * optimistic row, so derived values (the film percentage) come from it.
   * Ratings live elsewhere, so none of this can touch a rating or review.
   */
  async function update(item: WatchlistItem, patch: WatchlistPatch, done: string, rethrow = false) {
    const snapshot = items;
    setItems((prev) => prev?.map((i) => (i.id === item.id ? { ...i, ...patch } : i)) ?? prev);
    try {
      const saved = await updateWatchlistItem(item.id, patch);
      setItems((prev) => prev?.map((i) => (i.id === item.id ? { ...i, ...saved, myRating: i.myRating } : i)) ?? prev);
      toast(done);
    } catch (err) {
      setItems(snapshot ?? null);
      if (rethrow) throw err;
      toast.bad('Could not update that');
    }
  }

  const nextSort = SORTS[(SORTS.findIndex((s) => s.id === sort) + 1) % SORTS.length];

  return (
    <div style={{ paddingBottom: 60 }}>
      <div className="screen-head">
        <h1 className="screen-title">
          Your <em>watchlist</em>
        </h1>
        <p className="screen-sub">What you've saved, what you're partway through, and what you've finished.</p>
      </div>

      <div className="tabs" style={{ marginTop: 28 }}>
        {(['want', 'watching', 'finished'] as WatchStatus[]).map((s) => (
          <button
            key={s}
            type="button"
            className={`tab${tab === s ? ' active' : ''}`}
            onClick={() => setTab(s)}
          >
            {WATCH_STATUS_LABEL[s]}
            <span className="tab-count">{counts[s]}</span>
          </button>
        ))}
      </div>

      <div className="chipbar" style={{ borderBottom: 'none', paddingBottom: 18 }}>
        <div className="chips">
          <button
            type="button"
            className={`chip chip-sm${typeFilter === 'all' ? ' active' : ''}`}
            onClick={() => setTypeFilter('all')}
          >
            All
          </button>
          {(['movie', 'series', 'game'] as ContentType[]).map((t) => (
            <button
              key={t}
              type="button"
              className={`chip chip-sm${typeFilter === t ? ' active' : ''}`}
              onClick={() => setTypeFilter(t)}
            >
              {TYPE_FILTER_LABEL[t]}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="sort-btn"
          onClick={() => setSort(nextSort.id)}
          aria-label={`Sorted by ${SORTS.find((s) => s.id === sort)?.label}. Switch to ${nextSort.label}`}
        >
          <Filter />
          {SORTS.find((s) => s.id === sort)?.label}
        </button>
      </div>

      {items === null ? (
        <PosterGridSkeleton count={10} five />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={tab === 'want' ? '⌾' : tab === 'watching' ? '▶' : '✓'}
          title={
            tab === 'want'
              ? 'Nothing saved yet'
              : tab === 'watching'
                ? 'Nothing in progress'
                : 'Nothing finished yet'
          }
          text={
            tab === 'want'
              ? 'Save something from anywhere in Velvet and it lands here.'
              : tab === 'watching'
                ? 'Start something from Saved and keep track of how far you are.'
                : 'Mark something as finished and it moves here.'
          }
          action={{ label: 'Discover something', href: '/search' }}
        />
      ) : (
        <div className="rail rail-5">
          {visible.map((item) => (
            <div key={item.id} className="poster-card" style={{ position: 'relative' }}>
              <Link href={hrefFor(item.contentType, item.contentId)} className="poster-shell">
                {item.poster ? (
                  <CatalogImage
                    src={item.poster}
                    alt={item.contentTitle}
                    variant="card"
                    sizes={CARD_SIZES}
                  />
                ) : (
                  <div className="poster-fallback">{item.contentTitle.charAt(0)}</div>
                )}

                <div className="poster-type">{TYPE_LABEL[item.contentType]}</div>

                {item.myRating != null && (
                  <div className="poster-score" aria-label={`Your rating: ${item.myRating} out of 5`}>
                    <span aria-hidden>You</span>
                    <StarFilled size={11} aria-hidden />
                    <span aria-hidden>{item.myRating}</span>
                  </div>
                )}
              </Link>

              <button
                type="button"
                className="poster-remove"
                aria-label={`Remove ${item.contentTitle}`}
                onClick={() => void remove(item)}
              >
                <Close />
              </button>

              <div className="poster-title">{item.contentTitle}</div>
              {item.year && <div className="poster-year">{item.year}</div>}

              <ProgressLine item={item} />

              <div className="v2-wl-actions">
                {item.status === 'want' && (
                  <V2Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void update(item, { status: 'watching' }, `Moved ${item.contentTitle} to In progress`)
                    }
                  >
                    {startLabel(item.contentType)}
                  </V2Button>
                )}
                {item.status === 'watching' && (
                  <>
                    <V2Button variant="ghost" size="sm" onClick={() => setEditing(item)}>
                      Update progress
                    </V2Button>
                    <V2Button
                      variant="quiet"
                      size="sm"
                      onClick={() => void update(item, { status: 'finished' }, `Marked ${item.contentTitle} as finished`)}
                    >
                      Mark as finished
                    </V2Button>
                  </>
                )}
                {item.status === 'finished' && (
                  <>
                    <V2Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void update(item, { status: 'watching' }, `Reopened ${item.contentTitle}`)}
                    >
                      Reopen
                    </V2Button>
                    <V2Button variant="quiet" size="sm" onClick={() => setEditing(item)}>
                      Edit progress
                    </V2Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <ProgressDialog
          item={editing}
          onClose={() => setEditing(null)}
          onSave={(patch) => update(editing, patch, 'Progress saved', true)}
        />
      )}
    </div>
  );
}

/** The one-line summary under a card, with a bar when there is an honest fraction. */
function ProgressLine({ item }: { item: WatchlistItem }) {
  const summary = progressSummary(item);
  const fraction = progressFraction(item);
  if (!summary) return null;
  return (
    <div className="v2-wl-progress">
      <p className="v2-wl-summary">{summary}</p>
      {fraction != null && (
        <div
          className="v2-wl-bar"
          role="progressbar"
          aria-label={`${item.contentTitle} progress`}
          aria-valuenow={fraction}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <i style={{ width: `${fraction}%` }} />
        </div>
      )}
    </div>
  );
}
