/**
 * Poster and cover URLs, in one place.
 *
 * The frontend never receives an image *path* — `tmdb.ts` and `igdb.ts` build a
 * finished URL at one size and that string is what the API returns and, for
 * feed, watchlist, profile and activity rows, what Mongo has stored. So the job
 * here is to *rewrite the size segment* of a URL we are handed, not only to
 * build one from a path. Both are accepted: `tmdbImage` takes `/abc.jpg` or a
 * full `https://image.tmdb.org/t/p/w342/abc.jpg`, and `igdbImage` takes an
 * image id or a full URL.
 *
 * A size is chosen per *variant* rather than read off the URL, because TMDB's
 * ladders differ by kind: a poster has w342/w500/w780, a backdrop has w1280,
 * and a profile has neither — its ladder is w45/w185/h632. Asking for w342 on a
 * profile path returns nothing, which is why the call site names what it is
 * showing and this module owns the ladder.
 */

/** Poster/backdrop sizes TMDB serves. `original` never appears in a grid. */
type TmdbSize = 'w92' | 'w185' | 'w342' | 'w500' | 'w780' | 'w1280' | 'h632' | 'original';
/** IGDB size slugs, without the `t_` prefix. */
type IgdbSize =
  | 'thumb'
  | 'cover_small'
  | 'cover_small_2x'
  | 'cover_big'
  | 'cover_big_2x'
  | '720p'
  | '1080p';

/** What the image is being used for. The variant picks the ladder. */
export type ImageVariant =
  | 'card' // feed, grid, rail, cluster — the 2:3 poster card
  | 'detail' // the detail screen's main poster
  | 'backdrop' // hero and detail backdrops, full-bleed
  | 'thumb' // 42–62px rows: activity, review results
  | 'person'; // cast photos (TMDB profile ladder)

const TMDB_BASE = 'https://image.tmdb.org/t/p';
const IGDB_BASE = 'https://images.igdb.com/igdb/image/upload';

const TMDB_URL = /^https?:\/\/image\.tmdb\.org\/t\/p\/[^/]+\/(.+)$/i;
const IGDB_URL =
  /^https?:\/\/images\.igdb\.com\/igdb\/image\/upload\/t_[^/]+\/([^/]+?)(\.[a-z0-9]+)?$/i;

/** The path part of a TMDB image URL, or null if this isn't one. */
function tmdbPath(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  const matched = TMDB_URL.exec(value);
  if (matched) return matched[1];
  // A bare path, as the TMDB API gives it.
  if (/^\/?[\w./-]+\.(jpg|jpeg|png|webp|svg)$/i.test(value))
    return value.replace(/^\//, '');
  return null;
}

/** The image id and extension of an IGDB URL, or null if this isn't one. */
function igdbId(input: string): { id: string; ext: string } | null {
  const value = input.trim();
  if (!value) return null;
  const matched = IGDB_URL.exec(value);
  if (matched) return { id: matched[1], ext: matched[2] ?? '.jpg' };
  if (/^[a-z0-9_-]+$/i.test(value)) return { id: value, ext: '.jpg' };
  return null;
}

/** A TMDB URL at `size`, from a path or from a URL at any other size. */
export function tmdbImage(pathOrUrl: string, size: TmdbSize): string | null {
  const path = tmdbPath(pathOrUrl);
  return path ? `${TMDB_BASE}/${size}/${path}` : null;
}

/** An IGDB URL at `size`, from an image id or from a URL at any other size. */
export function igdbImage(idOrUrl: string, size: IgdbSize): string | null {
  const found = igdbId(idOrUrl);
  return found ? `${IGDB_BASE}/t_${size}/${found.id}${found.ext}` : null;
}

/**
 * The ladders. Each entry is [size, width descriptor].
 *
 * Every descriptor is the file's *measured* width, not the number in its name,
 * because a wrong descriptor is a wrong choice: the browser multiplies the
 * `sizes` width by the device pixel ratio and takes the first rung that clears
 * it. IGDB's `720p` and `1080p` are height-limited — on a portrait cover they
 * come back 540 and 810 wide, not 720 and 1080 — and TMDB's `original` is
 * 2000px for a poster. Claiming 720 for a 540px file is how an image ends up
 * chosen for a slot it cannot fill.
 */
const TMDB_LADDER: Record<ImageVariant, [TmdbSize, number][]> = {
  card: [
    ['w342', 342],
    ['w500', 500],
    ['w780', 780],
  ],
  detail: [
    ['w780', 780],
    ['original', 2000],
  ],
  // Capped at w1280 deliberately. `original` is 3840px and 800KB, and the only
  // backdrop on screen sits under `filter: blur(3px)` — resolution past 1280
  // is bytes nobody can see. A 1920px viewport stretches w1280 and that is the
  // right trade here; it is not the right trade for a poster, which is why the
  // cap lives on this ladder and not on `detail`.
  backdrop: [['w1280', 1280]],
  thumb: [['w185', 185]],
  // TMDB profiles have their own ladder: no w342, and h632 is the step above
  // w185. Its width is whatever the aspect gives — 422 on a 2:3 headshot.
  person: [
    ['w185', 185],
    ['h632', 422],
  ],
};

const IGDB_LADDER: Record<ImageVariant, [IgdbSize, number][]> = {
  card: [
    ['cover_big', 264],
    ['cover_big_2x', 528],
    ['720p', 540],
  ],
  detail: [
    ['cover_big_2x', 528],
    ['1080p', 810],
  ],
  // A game's backdrop is a landscape screenshot, so here the two slugs really
  // are 1280 and 1920 wide.
  backdrop: [
    ['720p', 1280],
    ['1080p', 1920],
  ],
  thumb: [['cover_small_2x', 180]],
  person: [['cover_small_2x', 180]],
};

export type ImageSources = { src: string; srcSet: string };

/**
 * `src` and `srcSet` for a catalogue image, or null when the URL is not TMDB's
 * or IGDB's — an avatar on Cloudinary, say, which belongs to the optimiser and
 * is left alone.
 *
 * `src` is the smallest rung: it is only read by a client that ignores
 * `srcSet`, and a client that old should not be handed the largest file.
 */
export function catalogSources(
  url: string | null | undefined,
  variant: ImageVariant,
): ImageSources | null {
  if (!url) return null;

  const path = tmdbPath(url);
  if (path) {
    const rungs = TMDB_LADDER[variant].map(
      ([size, w]) => [`${TMDB_BASE}/${size}/${path}`, w] as const,
    );
    return {
      src: rungs[0][0],
      srcSet: rungs.map(([u, w]) => `${u} ${w}w`).join(', '),
    };
  }

  const found = igdbId(url);
  if (found && IGDB_URL.test(url.trim())) {
    const rungs = IGDB_LADDER[variant].map(
      ([size, w]) =>
        [`${IGDB_BASE}/t_${size}/${found.id}${found.ext}`, w] as const,
    );
    return {
      src: rungs[0][0],
      srcSet: rungs.map(([u, w]) => `${u} ${w}w`).join(', '),
    };
  }

  return null;
}

/**
 * The measure of a feed, grid or rail card — one string, because the grid is
 * one grid: `.rail` on the home rails, the search results, the watchlist. Two
 * columns to 560px, four to 1180px, then a fixed ~300px track.
 */
export const CARD_SIZES =
  '(max-width: 560px) 50vw, (max-width: 1180px) 25vw, 300px';
