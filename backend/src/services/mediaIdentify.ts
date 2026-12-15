/**
 * The non-model half of "what is this clip from?": reading a shared Instagram
 * link's public preview, and verifying the model's candidates against the
 * catalogue.
 *
 * What a link gives us, measured December 2026: Instagram serves a public post
 * or reel's Open Graph tags (title, caption, a 640px thumbnail) to link-preview
 * crawlers, and nothing at all for a private, removed or non-existent one. It
 * never serves the video itself without a login. So a link is a caption and a
 * thumbnail, and the prompt says exactly that — the model is never told it
 * watched a clip it was not given.
 *
 * Fetching a user-supplied URL from the server is an SSRF surface, so only an
 * Instagram post/reel URL is accepted, it is rebuilt from its shortcode rather
 * than fetched as typed, redirects are followed by hand and only to Instagram,
 * and the thumbnail is fetched only from Instagram's own CDN hosts.
 */

import type { CatalogSummary } from './catalogTypes';
import type { IdentifyCandidate } from '../lib/ai/identify';
import * as tmdb from './tmdb';
import * as igdb from './igdb';

const IG_HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com', 'instagr.am', 'www.instagr.am']);
const PATH_RE = /^\/(?:[A-Za-z0-9._]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,40})\/?$/;
const CRAWLER_UA = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';
const PAGE_TIMEOUT_MS = 8_000;
const PAGE_MAX_BYTES = 3 * 1024 * 1024;
const IMAGE_TIMEOUT_MS = 6_000;
const IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export interface InstagramRef {
  kind: 'p' | 'reel';
  code: string;
  url: string;
}

/** An Instagram post or reel URL, normalised; anything else is null. */
export function parseInstagramUrl(input: string): InstagramRef | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (!IG_HOSTS.has(u.hostname.toLowerCase())) return null;
  if (u.username || u.password || (u.port && u.port !== '443' && u.port !== '80')) return null;
  const m = PATH_RE.exec(u.pathname);
  if (!m) return null;
  const kind = m[1] === 'p' ? 'p' : 'reel';
  return { kind, code: m[2], url: `https://www.instagram.com/${kind}/${m[2]}/` };
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#039': "'" };
function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z0-9#]+);/gi, (all, n) => ENTITIES[n.toLowerCase()] ?? all);
}

function metaTag(html: string, prop: string): string {
  const re = new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]*content=["']([^"']*)["']`, 'i');
  const alt = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:${prop}["']`, 'i');
  const m = re.exec(html) ?? alt.exec(html);
  return m ? decodeEntities(m[1]).trim() : '';
}

async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > max) return null;
  if (!res.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export type LinkPreview =
  | { status: 'ok'; title: string; caption: string; imageUrl: string | null; isVideo: boolean }
  | { status: 'unavailable'; reason: 'restricted' | 'missing' | 'error' };

/** Reads a post or reel's public preview. Never throws. */
export async function fetchInstagramPreview(ref: InstagramRef, fetchImpl: typeof fetch = fetch): Promise<LinkPreview> {
  let url = ref.url;
  try {
    for (let hop = 0; hop < 3; hop += 1) {
      const res = await fetchImpl(url, {
        redirect: 'manual',
        headers: { 'user-agent': CRAWLER_UA, accept: 'text/html' },
        signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      });
      if (res.status >= 300 && res.status < 400) {
        const next = res.headers.get('location');
        if (!next) return { status: 'unavailable', reason: 'error' };
        const target = new URL(next, url);
        if (!IG_HOSTS.has(target.hostname.toLowerCase()) || target.protocol !== 'https:') {
          return { status: 'unavailable', reason: 'restricted' };
        }
        if (/\/accounts\/login|\/challenge/.test(target.pathname)) return { status: 'unavailable', reason: 'restricted' };
        url = target.toString();
        continue;
      }
      if (res.status === 404) return { status: 'unavailable', reason: 'missing' };
      if (res.status !== 200) return { status: 'unavailable', reason: 'error' };
      const body = await readCapped(res, PAGE_MAX_BYTES);
      if (!body) return { status: 'unavailable', reason: 'error' };
      const html = body.toString('utf8');
      const title = metaTag(html, 'title');
      const caption = metaTag(html, 'description');
      const image = metaTag(html, 'image');
      const type = metaTag(html, 'type');
      // A private, removed or made-up post answers 200 with no post tags at all.
      if (!title && !caption && !image) return { status: 'unavailable', reason: 'restricted' };
      return {
        status: 'ok',
        title: title.slice(0, 300),
        caption: caption.slice(0, 1500),
        imageUrl: isInstagramCdn(image) ? image : null,
        isVideo: ref.kind === 'reel' || /video/i.test(type),
      };
    }
    return { status: 'unavailable', reason: 'error' };
  } catch {
    return { status: 'unavailable', reason: 'error' };
  }
}

export function isInstagramCdn(raw: string): boolean {
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    return u.protocol === 'https:' && (h.endsWith('.cdninstagram.com') || h.endsWith('.fbcdn.net'));
  } catch {
    return false;
  }
}

/** The preview thumbnail as base64, or null. Only from Instagram's CDN. */
export async function fetchPreviewImage(raw: string, fetchImpl: typeof fetch = fetch): Promise<{ mimeType: string; data: string } | null> {
  if (!isInstagramCdn(raw)) return null;
  try {
    const res = await fetchImpl(raw, { redirect: 'error', signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (res.status !== 200 || !/^image\/(jpeg|png|webp)$/.test(type)) return null;
    const body = await readCapped(res, IMAGE_MAX_BYTES);
    return body && body.length ? { mimeType: type, data: body.toString('base64') } : null;
  } catch {
    return null;
  }
}

/* ------------------------------ verification ------------------------------ */

/** Lowercase, no accents, no punctuation, no leading article. */
export function normaliseTitle(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(the|a|an) /, '');
}

/**
 * Picks the catalogue row the candidate names, or null. Strict on purpose: a
 * wrong card is worse than no card. A title match is required; the year, when
 * the model gave one, must be within a year (release dates differ by region).
 */
export function pickMatch(c: Pick<IdentifyCandidate, 'title' | 'year'>, hits: CatalogSummary[]): CatalogSummary | null {
  const want = normaliseTitle(c.title);
  if (!want) return null;
  const yearOk = (h: CatalogSummary) => !c.year || !h.year || Math.abs(Number(h.year) - Number(c.year)) <= 1;
  const same = hits.filter((h) => normaliseTitle(h.title) === want);
  return same.find(yearOk) ?? null;
}

export interface VerifiedCandidate {
  candidate: IdentifyCandidate;
  match: CatalogSummary | null;
}

/** Looks every candidate up in parallel. A lookup that fails just leaves it unverified. */
export async function verifyCandidates(candidates: IdentifyCandidate[]): Promise<VerifiedCandidate[]> {
  return Promise.all(
    candidates.map(async (candidate) => {
      try {
        const hits =
          candidate.kind === 'game'
            ? await igdb.searchGames(candidate.title)
            : await tmdb.search(candidate.title, candidate.kind === 'series' ? 'series' : 'movie');
        let match = pickMatch(candidate, hits);
        // A film the model filed as a series (or the reverse) is still that title.
        if (!match && candidate.kind !== 'game') {
          match = pickMatch(candidate, await tmdb.search(candidate.title, candidate.kind === 'series' ? 'movie' : 'series'));
        }
        return { candidate, match };
      } catch {
        return { candidate, match: null };
      }
    }),
  );
}
