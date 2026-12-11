'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useMemo, useState } from 'react';

import { V2PosterCard } from '@/components/v2/PosterCard';
import { V2Chip } from '@/components/v2/Chip';
import { useSavedKeys } from '@/components/v2/useSaved';
import { keyOf } from '@/lib/v2/homeRails';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/components/Toast';
import { Avatar } from '@/components/ui/Avatar';
import { EmptyState, PosterGridSkeleton, RowsSkeleton } from '@/components/ui/States';
import { Search as SearchIcon } from '@/components/icons';
import type { PublicProfile } from '@/lib/authTypes';
import { browse, searchContent, searchPeople } from '@/lib/catalog';
import type { CatalogSummary, ContentType } from '@/lib/contentTypes';
import { compactCount } from '@/lib/format';
import { GENRE_FILTERS } from '@/lib/homeFilters';
import { FollowButton } from '@/components/profile/FollowButton';

type Mode = 'content' | 'people';

const DEBOUNCE = 300;
const THIS_YEAR = new Date().getFullYear();

/** Minimum score, shown out of 5 like every score in the app; stored out of 10. */
const MIN_SCORES = [
  { value: 0, label: 'Any score' },
  { value: 6, label: '3+ out of 5' },
  { value: 7, label: '3.5+ out of 5' },
  { value: 8, label: '4+ out of 5' },
  { value: 9, label: '4.5+ out of 5' },
];

const TYPE_TABS: { id: ContentType | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'movie', label: 'Films' },
  { id: 'series', label: 'Series' },
  { id: 'game', label: 'Games' },
];
const BROWSE_FILTER = { all: undefined, movie: 'movies', series: 'series', game: 'games' } as const;

export function SearchScreen() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const initialQ = params.get('q') ?? '';
  const initialMode: Mode = params.get('mode') === 'people' ? 'people' : 'content';

  const [q, setQ] = useState(initialQ);
  const [mode, setMode] = useState<Mode>(initialMode);

  const [content, setContent] = useState<CatalogSummary[] | null>(null);
  const [people, setPeople] = useState<PublicProfile[] | null>(null);

  // filters (content mode only)
  const [type, setType] = useState<ContentType | 'all'>('all');
  const [genre, setGenre] = useState<string | null>(null);
  const [fromYear, setFromYear] = useState('');
  const [toYear, setToYear] = useState('');
  const [minRating, setMinRating] = useState(0);

  const saved = useSavedKeys();

  // With no query, Discover shows what is popular in the chosen type rather
  // than an empty page; the filters below refine it the same way.
  const [popular, setPopular] = useState<CatalogSummary[] | null>(null);
  useEffect(() => {
    if (mode !== 'content') return;
    const c = new AbortController();
    setPopular(null);
    browse({ filter: BROWSE_FILTER[type], signal: c.signal }).then(setPopular, (err) => {
      if (!(err instanceof DOMException && err.name === 'AbortError')) setPopular([]);
    });
    return () => c.abort();
  }, [mode, type]);

  /* --- debounced query -------------------------------------------------- */

  useEffect(() => {
    const term = q.trim();

    // Keep the URL in step so a search is shareable and survives a refresh.
    const next = new URLSearchParams();
    if (term) next.set('q', term);
    if (mode === 'people') next.set('mode', 'people');
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });

    if (!term) {
      setContent([]);
      setPeople([]);
      return;
    }

    setContent(null);
    setPeople(null);

    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (mode === 'people') {
        searchPeople(term, controller.signal)
          .then(setPeople)
          .catch((err) => {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            setPeople([]);
          });
      } else {
        searchContent(term, {
          type: type === 'all' ? null : type,
          signal: controller.signal,
        })
          .then(setContent)
          .catch((err) => {
            if (err instanceof DOMException && err.name === 'AbortError') return;
            setContent([]);
          });
      }
    }, DEBOUNCE);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [q, mode, type, router, pathname]);

  /* --- client-side refinement ------------------------------------------- */

  // Genre, year range and minimum rating are applied here rather than sent to
  // the API: the sources don't offer a combined filter across all three, so
  // narrowing the returned page keeps the behaviour consistent between TMDB
  // and IGDB results.
  const browsing = !q.trim();
  const refined = useMemo(() => {
    let list = (browsing ? popular : content) ?? [];
    if (genre) list = list.filter((i) => i.genres.includes(genre));
    if (fromYear) list = list.filter((i) => !i.year || Number(i.year) >= Number(fromYear));
    if (toYear) list = list.filter((i) => !i.year || Number(i.year) <= Number(toYear));
    if (minRating > 0) list = list.filter((i) => (i.score ?? 0) >= minRating);
    return list;
  }, [browsing, popular, content, genre, fromYear, toYear, minRating]);

  const term = q.trim();

  const results = browsing ? popular : content;
  const filtersOn = Boolean(genre || fromYear || toYear || minRating);

  return (
    <div className="v2-discover">
      <h1 className="v2-h1">Discover</h1>

      <div className="tabs" role="tablist" aria-label="What to search" style={{ marginTop: 18 }}>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'content'}
          className={`tab${mode === 'content' ? ' active' : ''}`}
          onClick={() => setMode('content')}
        >
          Films, series &amp; games
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'people'}
          className={`tab${mode === 'people' ? ' active' : ''}`}
          onClick={() => setMode('people')}
        >
          People
        </button>
      </div>

      <div className="v2-search-field">
        <SearchIcon />
        <input
          className="v2-input"
          type="search"
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={mode === 'people' ? 'Search people by name or handle' : 'Search films, series and games'}
          aria-label={mode === 'people' ? 'Search people' : 'Search films, series and games'}
        />
      </div>

      {mode === 'people' ? (
        <PeopleResults term={term} people={people} />
      ) : (
        <>
          <div className="v2-type-tabs" role="group" aria-label="Type">
            {TYPE_TABS.map((t) => (
              <V2Chip key={t.id} pressed={type === t.id} onClick={() => setType(t.id)}>
                {t.label}
              </V2Chip>
            ))}
          </div>

          <div className="v2-filter-row">
            <label>
              <span className="v2-sr">Genre</span>
              <select className="v2-select" value={genre ?? ''} onChange={(e) => setGenre(e.target.value || null)}>
                <option value="">All genres</option>
                {GENRE_FILTERS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="v2-sr">Minimum score</span>
              <select className="v2-select" value={minRating} onChange={(e) => setMinRating(Number(e.target.value))}>
                {MIN_SCORES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <span className="v2-year">
              <input
                className="v2-input"
                type="number"
                placeholder="From year"
                min={1900}
                max={THIS_YEAR}
                value={fromYear}
                onChange={(e) => setFromYear(e.target.value)}
                aria-label="From year"
              />
              <span aria-hidden>–</span>
              <input
                className="v2-input"
                type="number"
                placeholder="To year"
                min={1900}
                max={THIS_YEAR}
                value={toYear}
                onChange={(e) => setToYear(e.target.value)}
                aria-label="To year"
              />
            </span>
            {filtersOn && (
              <button
                type="button"
                className="v2-link-btn"
                onClick={() => {
                  setGenre(null);
                  setFromYear('');
                  setToYear('');
                  setMinRating(0);
                }}
              >
                Clear filters
              </button>
            )}
          </div>

          <h2 className="v2-discover-label">
            {browsing ? 'Popular right now' : results === null ? 'Searching…' : `Results for “${term}”`}
          </h2>

          {results === null ? (
            <PosterGridSkeleton count={12} />
          ) : refined.length === 0 ? (
            <EmptyState
              icon="🎞"
              title="No matches"
              text={
                results.length > 0
                  ? 'Nothing survived your filters. Try loosening the genre, year or score.'
                  : `Nothing came back for “${term}”. Try a different spelling.`
              }
            />
          ) : (
            <div className="rail">
              {refined.map((item) => (
                <V2PosterCard
                  key={`${item.type}-${item.id}`}
                  item={item}
                  saved={saved.has(keyOf(item.type, item.id))}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* -------------------------------- people --------------------------------- */

function PeopleResults({ term, people }: { term: string; people: PublicProfile[] | null }) {
  const toast = useToast();
  const { isAuthenticated, user: me } = useAuth();

  if (!term) {
    return (
      <EmptyState
        icon="◈"
        title="Find people"
        text="Search by name or handle, then follow the ones whose taste you trust."
      />
    );
  }

  if (people === null) {
    return (
      <div style={{ marginTop: 26 }}>
        <RowsSkeleton count={6} height={58} />
      </div>
    );
  }

  if (people.length === 0) {
    return <EmptyState icon="◈" title="Nobody found" text={`No Velvet user matches “${term}”.`} />;
  }

  // The API already ranks handle matches above name-only matches. The boundary
  // is recomputed here rather than widening the response shape just to carry a
  // divider — the same term that produced the list can locate it.
  const needle = term.trim().toLowerCase();
  const handleCount = people.filter((u) => u.username.toLowerCase().startsWith(needle)).length;
  const showDivider = handleCount > 0 && handleCount < people.length;

  return (
    <div style={{ marginTop: 18 }}>
      {people.map((u, i) => (
        <Fragment key={u.id}>
        {showDivider && i === handleCount && (
          <div className="people-divider">also matching name</div>
        )}
        <div className="user-row" style={{ paddingLeft: 0, paddingRight: 0 }}>
          <Avatar
            src={u.profilePhoto}
            name={u.displayName}
            href={`/profile/${u.username}`}
          />
          <a href={`/profile/${u.username}`} className="user-row-body" style={{ textDecoration: 'none' }}>
            <div className="user-row-name">{u.displayName}</div>
            <div className="user-row-handle">
              @{u.username} · {compactCount(u.followerCount)} followers
            </div>
          </a>
          {u.id !== me?.id &&
            (isAuthenticated ? (
              /* The same three states as the profile, so a request sent from
                 search reads "Requested" here too rather than claiming a
                 follow that has not been granted. */
              <FollowButton
                userId={u.id}
                username={u.username}
                isFollowing={u.isFollowing}
                requested={u.followRequested}
                compact
              />
            ) : (
              <button
                type="button"
                className="follow-button follow-button-none follow-button-sm"
                onClick={() => toast.bad('Sign in to follow people')}
              >
                Follow
              </button>
            ))}
        </div>
        </Fragment>
      ))}
    </div>
  );
}
