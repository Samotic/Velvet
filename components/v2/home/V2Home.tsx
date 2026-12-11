'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { TastePicker } from '@/components/home/TastePicker';
import { FriendsActivity } from '@/components/home/FriendsActivity';
import { useToast } from '@/components/Toast';
import { EmptyState } from '@/components/ui/States';
import { Reveal } from '@/components/ui/Reveal';
import { V2Button } from '@/components/v2/Button';
import { V2Chip } from '@/components/v2/Chip';
import { useEnabledTypes } from '@/components/v2/useEnabledTypes';
import { useRailColumns } from '@/components/v2/useRailColumns';
import { browse, getAiPicks } from '@/lib/catalog';
import type { CatalogSummary, ContentType } from '@/lib/contentTypes';
import { dismissItem, getFeed, type FeedItem, type FeedResponse } from '@/lib/feed';
import { isTypeFilter, type TypeFilterId } from '@/lib/homeFilters';
import { orderByRatingAndRecency, planRails, widelyLoved, type RailInput } from '@/lib/v2/homeRails';

import './home.css';

import { GameRow, gamesPerRow } from './GameRow';
import { PosterRow } from './PosterRow';
import { RailHeader } from './RailHeader';
import { RankedRow } from './RankedRow';
import { TonightHero } from './TonightHero';
import { fromFeed, homeKey, type HomeItem } from './types';

/** `undefined` while loading, `null` when the source failed. */
type Source<T> = T | null | undefined;

const FILTER_TYPE: Record<TypeFilterId, ContentType | null> = {
  all: null,
  movies: 'movie',
  series: 'series',
  games: 'game',
};

const CHIPS: { id: TypeFilterId; label: string; tone?: ContentType }[] = [
  { id: 'all', label: 'All' },
  { id: 'movies', label: 'Films', tone: 'movie' },
  { id: 'series', label: 'Series', tone: 'series' },
  { id: 'games', label: 'Games', tone: 'game' },
];

const GRID_TITLE: Record<TypeFilterId, string> = {
  all: 'Browse everything',
  movies: 'Browse films',
  series: 'Browse series',
  games: 'Browse games',
};

/** The browse grid opens at four rows; "Show more" adds four at a time. */
const GRID_ROWS = 4;

/**
 * The feed's "popular" rail is built from ratings made on Velvet. Its own
 * title, "Widely loved", sat beside "Widely loved this week" (trending titles
 * ranked by score) and read as the same rail twice, so it is labelled by where
 * its signal comes from. Its titles and reason line are the API's, unchanged.
 */
const FEED_TITLE: Partial<Record<string, string>> = { popular: 'Loved on Velvet' };

type RailKind = 'poster' | 'ranked' | 'games';
interface HomeRail extends RailInput<HomeItem> {
  kind: RailKind;
  title: string;
  reason?: string;
}

/**
 * The v2 home page.
 *
 * Rail priority, which is also the de-duplication order (a title shown in one
 * place is excluded from everything below it):
 *
 *   1. the hero's featured title and its three fanned posters
 *   2. the personal feed rails, in the order the API ranks them
 *   3. "Picked for your taste", the AI picks the hero did not use
 *   4. "Widely loved this week", ranked
 *   5. "Games to play", landscape
 *   then the browse grid, which de-duplicates against all of the above but is
 *   not a rail, so the five-title floor does not apply to it.
 */
export function V2Home() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const toast = useToast();
  const columns = useRailColumns();
  const enabled = useEnabledTypes();

  const raw = params.get('filter') ?? 'all';
  let filter: TypeFilterId = isTypeFilter(raw) ? raw : 'all';
  if (filter === 'games' && !enabled.game) filter = 'all';
  const only = FILTER_TYPE[filter];
  useEffect(() => setGridRows(GRID_ROWS), [filter]);

  const [feed, setFeed] = useState<Source<FeedResponse>>(undefined);
  const [picks, setPicks] = useState<Source<HomeItem[]>>(undefined);
  const [trending, setTrending] = useState<Source<CatalogSummary[]>>(undefined);
  const [games, setGames] = useState<Source<CatalogSummary[]>>(undefined);
  const [typed, setTyped] = useState<Source<CatalogSummary[]>>(undefined);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [gridRows, setGridRows] = useState(GRID_ROWS);

  /* --- sources ----------------------------------------------------------- */

  useEffect(() => {
    const c = new AbortController();
    getFeed({ signal: c.signal }).then(setFeed, () => !c.signal.aborted && setFeed(null));
    getAiPicks(c.signal).then(
      (p) => setPicks(p.map((x) => ({ summary: x.item, reason: x.reason }))),
      () => !c.signal.aborted && setPicks(null),
    );
    browse({ signal: c.signal }).then(setTrending, () => !c.signal.aborted && setTrending(null));
    return () => c.abort();
  }, []);

  useEffect(() => {
    if (!enabled.game) return setGames([]);
    const c = new AbortController();
    browse({ filter: 'games', signal: c.signal }).then(setGames, () => !c.signal.aborted && setGames(null));
    return () => c.abort();
  }, [enabled.game]);

  // A single-type grid comes from the API filtered at source, not from the
  // mixed list, which holds only a slice of each type.
  useEffect(() => {
    if (filter === 'all') return setTyped(undefined);
    if (filter === 'games') return setTyped(games);
    const c = new AbortController();
    setTyped(undefined);
    browse({ filter, signal: c.signal }).then(setTyped, () => !c.signal.aborted && setTyped(null));
    return () => c.abort();
  }, [filter, games]);

  /* --- "Not for me" -------------------------------------------------------- */

  const dismiss = useCallback(
    async (item: FeedItem) => {
      const k = `${item.contentType}:${item.contentId}`;
      // Optimistic: the card goes at once. A dismissal that waits on a round
      // trip feels like the button did nothing, and people press it again.
      setDismissed((prev) => new Set(prev).add(k));
      try {
        await dismissItem({ contentId: item.contentId, contentType: item.contentType, title: item.title });
        void getFeed({ refresh: true }).then(setFeed, () => {});
      } catch {
        setDismissed((prev) => {
          const next = new Set(prev);
          next.delete(k);
          return next;
        });
        toast.bad('Could not dismiss that');
      }
    },
    [toast],
  );

  /* --- the plan ------------------------------------------------------------ */

  const settled = feed !== undefined && picks !== undefined && trending !== undefined && games !== undefined;

  const plan = useMemo(() => {
    if (!settled) return null;
    // A single row of two or three looks thin on a phone, so narrow screens get two.
    const row = columns <= 3 ? columns * 2 : columns;
    const keep = (i: HomeItem) =>
      enabled[i.summary.type] && (!only || i.summary.type === only) && !dismissed.has(homeKey(i));
    const wrap = (xs: CatalogSummary[] | null | undefined): HomeItem[] => (xs ?? []).map((summary) => ({ summary }));

    const pickItems = (picks ?? []).filter(keep);
    const orderedTrending = wrap(orderByRatingAndRecency(trending ?? [])).filter(keep);
    const heroSource = [...pickItems, ...orderedTrending].filter((i) => i.summary.posterUrl);
    const lead = heroSource[0] ?? null;
    const fan = heroSource.slice(1, 4);
    const heroKeys = [lead, ...fan].filter(Boolean).map((i) => homeKey(i as HomeItem));

    const rails: HomeRail[] = [
      ...(feed?.rails ?? []).map((r) => ({
        id: `feed-${r.id}`,
        kind: 'poster' as const,
        title: FEED_TITLE[r.kind] ?? r.title,
        reason: r.reason,
        items: r.items.map(fromFeed).filter(keep),
        take: row,
      })),
      {
        id: 'picks',
        kind: 'poster',
        title: 'Picked for your taste',
        reason: 'From the genres you told Velvet you love.',
        items: pickItems,
        take: row,
      },
      {
        id: 'loved',
        kind: 'ranked',
        title: 'Widely loved this week',
        reason: 'This week’s trending titles, ranked by how highly people rate them.',
        items: wrap(widelyLoved(trending ?? [])).filter(keep),
        take: row,
      },
      ...(enabled.game
        ? [
            {
              id: 'games',
              kind: 'games' as const,
              title: 'Games to play',
              reason: 'What players are picking up right now.',
              items: wrap(games).filter(keep),
              take: gamesPerRow(columns) * 2,
            },
          ]
        : []),
    ];

    const { rails: shown, claimed } = planRails(rails, homeKey, heroKeys);
    const byId = new Map(rails.map((r) => [r.id, r]));

    const gridBase = filter === 'all' ? orderedTrending : wrap(typed).filter(keep);
    const gridAll = gridBase.filter((i) => !claimed.has(homeKey(i)));
    // Whole rows only, so the last row never ends in an empty slot.
    const grid = gridAll.length > columns ? gridAll.slice(0, gridAll.length - (gridAll.length % columns)) : gridAll;

    return {
      lead,
      fan,
      rails: shown.map((s) => ({ ...byId.get(s.id)!, items: s.items })),
      grid,
      gridLoading: filter !== 'all' && typed === undefined,
      catalogueDown: trending === null && (filter === 'all' || typed === null),
    };
  }, [settled, feed, picks, trending, games, typed, filter, only, enabled, dismissed, columns]);

  /* --- render ---------------------------------------------------------------- */

  if (feed?.needsSeeding) return <TastePicker onSeeded={setFeed} />;

  const setFilter = (id: TypeFilterId) =>
    router.replace(id === 'all' ? pathname : `${pathname}?filter=${id}`, { scroll: false });

  return (
    <div className="v2-home">
      <TonightHero lead={plan?.lead ?? null} fan={plan?.fan ?? []} />

      <div className="v2-chips" role="group" aria-label="Show">
        {CHIPS.filter((c) => c.id !== 'games' || enabled.game).map((c) => (
          <V2Chip key={c.id} tone={c.tone} pressed={filter === c.id} onClick={() => setFilter(c.id)}>
            {c.label}
          </V2Chip>
        ))}
      </div>

      {!plan ? (
        <RailSkeleton columns={columns} />
      ) : (
        plan.rails.map((rail, i) => (
          <Reveal as="section" key={rail.id} className="v2-rail">
            <RailHeader num={i + 1} id={`rail-${rail.id}`} title={rail.title} reason={rail.reason} />
            {rail.kind === 'ranked' ? (
              <RankedRow items={rail.items} columns={columns} />
            ) : rail.kind === 'games' ? (
              <GameRow items={rail.items} columns={columns} />
            ) : (
              <PosterRow items={rail.items} columns={columns} onDismiss={dismiss} />
            )}
          </Reveal>
        ))
      )}

      {plan && (
        <section className="v2-rail" aria-labelledby="rail-grid">
          <RailHeader num={plan.rails.length + 1} id="rail-grid" title={GRID_TITLE[filter]} />
          {plan.gridLoading ? (
            <RailSkeleton columns={columns} rows={2} bare />
          ) : plan.grid.length > 0 ? (
            <>
              <PosterRow items={plan.grid.slice(0, columns * gridRows)} columns={columns} />
              {plan.grid.length > columns * gridRows && (
                <div className="v2-more">
                  <V2Button variant="ghost" onClick={() => setGridRows((r) => r + GRID_ROWS)}>
                    Show more
                  </V2Button>
                </div>
              )}
            </>
          ) : plan.catalogueDown ? (
            <EmptyState
              icon="◎"
              title="Catalogue unavailable"
              text="Velvet can't reach its catalogue right now. Try again in a moment."
              action={{ label: 'Ask the advisor', href: '/ai' }}
            />
          ) : (
            <EmptyState
              icon="◷"
              title="You've seen everything here"
              text="Every title in this view is already in a rail above."
              action={{ label: 'Show everything', href: '/' }}
            />
          )}
        </section>
      )}

      <Reveal as="section" className="v2-rail v2-legacy">
        <FriendsActivity />
      </Reveal>
    </div>
  );
}

function RailSkeleton({ columns, rows = 1, bare = false }: { columns: number; rows?: number; bare?: boolean }) {
  const body = (
    <div className="rail v2-row" aria-hidden>
      {Array.from({ length: columns * rows }, (_, i) => (
        <div key={i} className="v2-skeleton v2-skel-poster" />
      ))}
    </div>
  );
  if (bare) return body;
  return (
    <section className="v2-rail" aria-busy="true" aria-label="Loading">
      <div className="v2-skeleton" style={{ height: 34, width: 280, marginBottom: 18 }} />
      {body}
    </section>
  );
}
