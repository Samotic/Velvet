'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

import { useToast } from '@/components/Toast';
import { Reveal } from '@/components/ui/Reveal';
import { V2ButtonLink } from '@/components/v2/Button';
import { useEnabledTypes } from '@/components/v2/useEnabledTypes';
import { useRailColumns } from '@/components/v2/useRailColumns';
import { useSavedKeys } from '@/components/v2/useSaved';
import { browse, getAiPicks } from '@/lib/catalog';
import type { CatalogSummary } from '@/lib/contentTypes';
import { dismissItem, getFeed, type FeedItem, type FeedResponse } from '@/lib/feed';
import { planRails, type RailInput } from '@/lib/v2/homeRails';

import './home.css';

import { FeaturedTitle } from './FeaturedTitle';
import { FriendsList } from './FriendsList';
import { PosterRow } from './PosterRow';
import { RailHeader } from './RailHeader';
import { fromFeed, homeKey, type HomeItem } from './types';

/** `undefined` while loading, `null` when the source failed. */
type Source<T> = T | null | undefined;

/**
 * The feed's "popular" rail is built from ratings made on Velvet; its own
 * title, "Widely loved", read as a repeat of "Popular this week".
 */
const FEED_TITLE: Partial<Record<string, string>> = { popular: 'Loved on Velvet' };

interface HomeRail extends RailInput<HomeItem> {
  title: string;
  reason?: string;
}

/**
 * Home, in the reference's order:
 *
 *   1. one featured title (the top AI pick, else the top trending title)
 *   2. "Popular this week": one row of trending titles
 *   3. "From your friends": a few readable entries
 *   4. the personal discovery rows that already existed (the feed's rails,
 *      "Picked for your taste", games), each one row, below the fold
 *
 * Filters, sorting and the full catalogue live on Discover (/search), and
 * statistics on the profile, so Home stays a short read.
 *
 * Titles appear once: each section excludes what a section above it showed,
 * in the order listed, and a personal row with fewer than five titles left
 * after that is hidden (the fullest one is always kept).
 */
export function V2Home() {
  const toast = useToast();
  const columns = useRailColumns();
  const enabled = useEnabledTypes();
  const saved = useSavedKeys();

  const [feed, setFeed] = useState<Source<FeedResponse>>(undefined);
  const [picks, setPicks] = useState<Source<HomeItem[]>>(undefined);
  const [trending, setTrending] = useState<Source<CatalogSummary[]>>(undefined);
  const [games, setGames] = useState<Source<CatalogSummary[]>>(undefined);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());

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

  /* --- "Not for me" -------------------------------------------------------- */

  const dismiss = useCallback(
    async (item: FeedItem) => {
      const k = `${item.contentType}:${item.contentId}`;
      // Optimistic: the card goes at once, or people press it again.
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

  const plan = useMemo(() => {
    // One row of two or three posters looks thin on a phone, so narrow screens get two rows.
    const row = columns <= 3 ? columns * 2 : columns;
    const keep = (i: HomeItem) => enabled[i.summary.type] && !dismissed.has(homeKey(i));
    const wrap = (xs: CatalogSummary[] | null | undefined): HomeItem[] => (xs ?? []).map((summary) => ({ summary }));

    const pickItems = (picks ?? []).filter(keep);
    const trendItems = wrap(trending).filter(keep);

    // The featured title needs artwork; it waits for picks so it does not
    // swap from a trending title to a pick a moment after the page draws.
    const lead =
      picks === undefined || trending === undefined
        ? null
        : ([...pickItems, ...trendItems].find((i) => i.summary.posterUrl) ?? null);
    const taken = new Set(lead ? [homeKey(lead)] : []);

    const popular = trendItems.filter((i) => !taken.has(homeKey(i))).slice(0, row);
    popular.forEach((i) => taken.add(homeKey(i)));

    const rails: HomeRail[] = [
      ...(feed?.rails ?? []).map((r) => ({
        id: `feed-${r.id}`,
        title: FEED_TITLE[r.kind] ?? r.title,
        reason: r.reason,
        items: r.items.map(fromFeed).filter(keep),
        take: row,
      })),
      {
        id: 'picks',
        title: 'Picked for your taste',
        reason: 'From the genres you told Velvet you love.',
        items: pickItems,
        take: row,
      },
      ...(enabled.game
        ? [
            {
              id: 'games',
              title: 'Games to play',
              reason: 'What players are picking up right now.',
              items: wrap(games).filter(keep),
              take: row,
            },
          ]
        : []),
    ];

    const settled = feed !== undefined && picks !== undefined && games !== undefined;
    const shown = settled ? planRails(rails, homeKey, taken).rails : [];
    const byId = new Map(rails.map((r) => [r.id, r]));

    return {
      lead,
      leadReason: lead && pickItems[0] === lead ? lead.reason : undefined,
      popular,
      popularLoading: trending === undefined,
      catalogueDown: trending === null,
      rails: shown.map((s) => ({ ...byId.get(s.id)!, items: s.items })),
      railsLoading: !settled,
    };
  }, [feed, picks, trending, games, enabled, dismissed, columns]);

  /* --- render ---------------------------------------------------------------- */

  /*
   * No rating gate. A new account used to be shown a "rate five titles" picker
   * here instead of Home, whenever the feed reported `needsSeeding`. Now Home
   * renders for everyone: with zero ratings the feed simply has no personal
   * rails yet, and the featured title, Popular this week and the genre picks
   * (from onboarding's answers) carry the page. Rating stays available on every
   * title page, whenever the user chooses.
   */

  return (
    <div className="v2-home">
      <FeaturedTitle lead={plan.lead} reason={plan.leadReason} />

      <section className="v2-section" aria-labelledby="rail-popular">
        <RailHeader id="rail-popular" title="Popular this week" link={{ href: '/search', label: 'Discover more' }} />
        {plan.popularLoading ? (
          <RowSkeleton columns={columns} />
        ) : plan.popular.length > 0 ? (
          <PosterRow items={plan.popular} columns={columns} saved={saved} />
        ) : (
          <div className="v2-empty">
            <p>
              <b>{plan.catalogueDown ? 'The catalogue is unavailable.' : 'Nothing here yet.'}</b>
              {plan.catalogueDown ? ' Velvet can’t reach it right now. Try again in a moment.' : ''}
            </p>
            <V2ButtonLink href="/ai" variant="ghost" size="sm">
              Ask the AI Advisor
            </V2ButtonLink>
          </div>
        )}
      </section>

      <section className="v2-section" aria-labelledby="rail-friends">
        <FriendsList />
      </section>

      {plan.railsLoading ? (
        <section className="v2-section" aria-busy="true" aria-label="Loading">
          <div className="v2-skeleton" style={{ height: 30, width: 260, marginBottom: 18 }} />
          <RowSkeleton columns={columns} />
        </section>
      ) : (
        plan.rails.map((rail) => (
          <Reveal as="section" key={rail.id} className="v2-section">
            <RailHeader id={`rail-${rail.id}`} title={rail.title} reason={rail.reason} />
            <PosterRow items={rail.items} columns={columns} onDismiss={dismiss} saved={saved} />
          </Reveal>
        ))
      )}
    </div>
  );
}

function RowSkeleton({ columns }: { columns: number }) {
  return (
    <div className="rail v2-row" aria-hidden style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {Array.from({ length: columns }, (_, i) => (
        <div key={i} className="v2-skeleton v2-skel-poster" />
      ))}
    </div>
  );
}
