import type { FeedItem } from '@/lib/feed';
import type { CatalogSummary } from '@/lib/contentTypes';
import { keyOf } from '@/lib/v2/homeRails';

/**
 * One title as the v2 home handles it, whatever rail it came from. `reason` is
 * the one line saying why it is here; `feed` is set only for titles from the
 * personal feed, which are the ones "Not for me" can dismiss.
 */
export interface HomeItem {
  summary: CatalogSummary;
  reason?: string;
  feed?: FeedItem;
}

export const homeKey = (i: HomeItem) => keyOf(i.summary.type, i.summary.id);

/** The feed carries no catalogue metadata, so a feed title becomes a bare summary. */
export function fromFeed(item: FeedItem): HomeItem {
  return {
    summary: {
      id: item.contentId,
      type: item.contentType,
      title: item.title,
      posterUrl: item.poster,
      year: null,
      score: null,
      overview: '',
      genres: [],
    },
    reason: item.reason,
    feed: item,
  };
}
