/**
 * The v2 home page's ordering and rail rules, as plain functions so they can
 * be tested without a renderer.
 *
 * Relative type imports only (no `@/`): the test runner resolves this file
 * without the app's path aliases.
 */
import type { CatalogSummary, ContentType } from '../contentTypes';

export const keyOf = (type: ContentType, id: string) => `${type}:${id}`;

/* ------------------------------------------------------------------------ */
/* The main grid's order                                                      */
/* ------------------------------------------------------------------------ */

/**
 * The API's mixed grid (`/api/tmdb/trending` with no type) is a strict
 * round-robin — film, series, game, film, series, game — built by
 * `interleave()` in the catalogue controller. That alternation says nothing
 * about which title is worth a look; it only says which source it came from.
 *
 * This re-orders it by rating and recency, on the client, so the API is
 * unchanged:
 *
 *   rank = 0.75 × rating + 0.25 × recency
 *
 *   rating   score / 10. A title with no score yet (often one not released)
 *            gets a neutral 0.6, so it neither tops the grid nor sinks to it.
 *   recency  1 for this year or later, then −0.12 per year of age, floored at
 *            0. The catalogue carries only a year, so a year is the unit. No
 *            year at all counts as 0.3.
 *
 * Rating leads, so a 9.0 classic still outranks a fresh 5.0; recency settles
 * near-ties, so a 7.4 from this year edges a 7.5 from ten years ago.
 *
 * Ties keep the API's own order, which is the source's trending position.
 */
export const UNRATED_PRIOR = 0.6;
const RATING_WEIGHT = 0.75;
const RECENCY_WEIGHT = 0.25;
const DECAY_PER_YEAR = 0.12;
const NO_YEAR = 0.3;

export function recencyOf(year: string | null, currentYear: number): number {
  const y = year ? Number.parseInt(year, 10) : Number.NaN;
  if (!Number.isFinite(y)) return NO_YEAR;
  const age = currentYear - y;
  if (age <= 0) return 1;
  return Math.max(0, 1 - age * DECAY_PER_YEAR);
}

export function rankOf(item: Pick<CatalogSummary, 'score' | 'year'>, currentYear: number): number {
  const rating = item.score == null ? UNRATED_PRIOR : Math.min(10, Math.max(0, item.score)) / 10;
  return RATING_WEIGHT * rating + RECENCY_WEIGHT * recencyOf(item.year, currentYear);
}

/** A new array, best first. Stable: equal ranks keep their incoming order. */
export function orderByRatingAndRecency<T extends Pick<CatalogSummary, 'score' | 'year'>>(
  items: readonly T[],
  now: Date = new Date(),
): T[] {
  const year = now.getFullYear();
  return items
    .map((item, index) => ({ item, index, rank: rankOf(item, year) }))
    .sort((a, b) => b.rank - a.rank || a.index - b.index)
    .map((r) => r.item);
}

/** "Widely loved this week": this week's trending titles that have a score, highest first. */
export function widelyLoved<T extends Pick<CatalogSummary, 'score'>>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .filter((r) => r.item.score != null)
    .sort((a, b) => (b.item.score as number) - (a.item.score as number) || a.index - b.index)
    .map((r) => r.item);
}

/* ------------------------------------------------------------------------ */
/* Rails: de-duplication, the five-item floor, and the never-empty rule       */
/* ------------------------------------------------------------------------ */

export const MIN_RAIL_ITEMS = 5;

export interface RailInput<T> {
  id: string;
  items: readonly T[];
  /** How many of its items this rail will actually put on screen. */
  take: number;
}

export interface PlannedRail<T> {
  id: string;
  /** What to render: de-duplicated, then cut to `take`. */
  items: T[];
}

/**
 * Decides which rails show and what each one holds.
 *
 * Rails arrive in priority order. Each one drops any title already *shown*
 * higher up (the `seen` keys start with the hero's titles), then:
 *
 *  - with at least MIN_RAIL_ITEMS left, it shows, and the titles it actually
 *    displays are claimed: lower rails cannot repeat them. Titles it holds but
 *    does not display are not claimed, so they stay free for rails below.
 *  - with fewer, it is hidden, and claims nothing.
 *
 * If that hides every rail, the fullest one shows anyway (ties go to the
 * higher-priority rail), because a home page with no rails at all is worse
 * than one short rail. A rail with nothing left after de-duplication never
 * shows.
 *
 * Returns the shown rails in priority order, plus the final set of claimed
 * keys, so a grid below can de-duplicate against everything above it.
 */
export function planRails<T>(
  rails: readonly RailInput<T>[],
  keyFor: (item: T) => string,
  seen: Iterable<string> = [],
  min: number = MIN_RAIL_ITEMS,
): { rails: PlannedRail<T>[]; claimed: Set<string> } {
  const claimed = new Set(seen);
  const shown: PlannedRail<T>[] = [];
  const hidden: { id: string; available: T[]; take: number; order: number }[] = [];

  rails.forEach((rail, order) => {
    const available: T[] = [];
    const local = new Set<string>();
    for (const item of rail.items) {
      const k = keyFor(item);
      if (claimed.has(k) || local.has(k)) continue;
      local.add(k);
      available.push(item);
    }
    if (available.length >= min) {
      const items = available.slice(0, Math.max(0, rail.take));
      items.forEach((i) => claimed.add(keyFor(i)));
      shown.push({ id: rail.id, items });
    } else {
      hidden.push({ id: rail.id, available, take: rail.take, order });
    }
  });

  if (shown.length === 0) {
    const fullest = hidden
      .filter((h) => h.available.length > 0)
      .sort((a, b) => b.available.length - a.available.length || a.order - b.order)[0];
    if (fullest) {
      const items = fullest.available.slice(0, Math.max(0, fullest.take));
      items.forEach((i) => claimed.add(keyFor(i)));
      shown.push({ id: fullest.id, items });
    }
  }

  return { rails: shown, claimed };
}
