import type { ContentType } from '../models/User';
import type { CatalogSummary } from './catalogTypes';
import * as igdb from './igdb';
import * as tmdb from './tmdb';

/**
 * Catalogue grounding for the advisor.
 *
 * A recommendation question is answered from real Velvet catalogue rows: this
 * module reads the request (kind, runtime, years, genres, "like X"), pulls a
 * small set of matching titles with their metadata, and hands them to the
 * model as the list it must choose from. The reply is then checked against
 * that list, so every card and link points at an id that exists, and a hard
 * constraint such as "under two hours" is enforced here rather than trusted
 * to the model.
 *
 * Greetings and follow-ups about what was already said skip all of it.
 */

/* ------------------------------- parsing --------------------------------- */

export interface AdvisorRequest {
  intent: 'recommend' | 'chat';
  /** Kinds the user asked for. Empty = not stated. */
  types: ContentType[];
  /** Hard runtime ceiling in minutes, from an explicit number. */
  maxRuntime: number | null;
  yearFrom: number | null;
  yearTo: number | null;
  /** Keys of TMDB_GENRE_IDS (plus war / western). */
  genres: string[];
  /** How many titles they asked for (1–5). */
  count: number;
  /** "films like Parasite" → "Parasite". */
  likeTitle: string | null;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, couple: 2, few: 3,
};
const num = (w: string): number | null => {
  const n = Number(w);
  if (Number.isFinite(n)) return n;
  return NUMBER_WORDS[w.toLowerCase()] ?? null;
};

/** Words that map onto catalogue genres. Order matters only for display. */
const GENRE_WORDS: [RegExp, string][] = [
  [/\bthrill(er|ers|ing)\b|\bslow[- ]?burn/i, 'thriller'],
  [/\bhorror|\bscary\b|\bspooky\b/i, 'horror'],
  [/\bcomed(y|ies)\b|\bfunny\b|\bfeel[- ]good\b|\blaugh/i, 'comedy'],
  [/\bdrama(s|tic)?\b/i, 'drama'],
  [/\bsci[- ]?fi\b|\bscience fiction\b|\bspace\b/i, 'sci-fi'],
  [/\broman(ce|tic)\b|\blove stor/i, 'romance'],
  [/\bmyster(y|ies)\b|\bwhodunn?it\b|\bdetective\b/i, 'mystery'],
  [/\bcrime\b|\bheist\b|\bnoir\b|\bgangster\b|\bmob\b/i, 'crime'],
  [/\baction\b/i, 'action'],
  [/\banimat(ed|ion)\b|\banime\b/i, 'animation'],
  [/\bdocumentar(y|ies)\b|\bdocs?\b/i, 'documentary'],
  [/\bfantasy\b/i, 'fantasy'],
  [/\badventure\b/i, 'adventure'],
  [/\bwar (film|movie)s?\b|\bwar\b/i, 'war'],
  [/\bwestern\b/i, 'western'],
  [/\bhistor(y|ical)\b|\bperiod piece/i, 'history'],
];

/** Genre ids TMDB uses that the shared map does not carry. */
const EXTRA_GENRE_IDS: Record<string, number> = { war: 10752, western: 37 };
const genreId = (g: string): number | undefined => tmdb.TMDB_GENRE_IDS[g] ?? EXTRA_GENRE_IDS[g];

const RECOMMEND_RE =
  /\b(recommend|suggest|what (should|could|can) i (watch|play|see)|something (to watch|to play|like|new|good|different)|(films?|movies?|shows?|series|games?|anime|documentar(y|ies)) like|similar to|top \d+|best\b|give me|pick (me|something|a)|ideas? for|any good|worth (watching|playing)|watch tonight|play tonight|binge)\b/i;

/** Short, social turns: never worth a catalogue call. */
const SMALL_TALK_RE = /^(hi|hey|hello|yo|thanks|thank you|thx|cheers|ok(ay)?|cool|nice|great|bye|good (morning|evening|night))\b[\s!.?]*$/i;

export function parseRequest(raw: string, now: Date = new Date()): AdvisorRequest {
  const text = raw.trim();
  const out: AdvisorRequest = {
    intent: 'chat',
    types: [],
    maxRuntime: null,
    yearFrom: null,
    yearTo: null,
    genres: [],
    count: 3,
    likeTitle: null,
  };
  if (!text || SMALL_TALK_RE.test(text)) return out;

  // Kinds.
  if (/\b(films?|movies?|cinema)\b/i.test(text)) out.types.push('movie');
  if (/\b(series|shows?|tv|sitcoms?|miniseries|anime series)\b/i.test(text)) out.types.push('series');
  if (/\b(games?|gaming|to play|play tonight|rpgs?|indie game)\b/i.test(text)) out.types.push('game');

  // Runtime ceiling — only from an explicit amount, so "something short" stays soft.
  const half = /\b(an?|one) hour and a half\b/i.test(text) ? 90 : null;
  const rt =
    /\b(?:under|less than|shorter than|below|no (?:more|longer) than|at most|max(?:imum)?|within|<)\s*(\d+(?:\.\d+)?|an?|one|two|three|four)\s*(?:-|\s)?(h|hrs?|hours?|m|mins?|minutes?)\b/i.exec(
      text,
    );
  if (half) out.maxRuntime = 90;
  else if (rt) {
    const n = num(rt[1]);
    if (n !== null) out.maxRuntime = Math.round(/^h/i.test(rt[2]) ? n * 60 : n);
  }

  // Years.
  const decade = /\b(?:the\s+)?(19|20)?(\d)0'?s\b/i.exec(text);
  if (decade) {
    const century = decade[1] ? Number(decade[1]) * 100 : Number(decade[2]) >= 3 ? 1900 : 2000;
    const from = century + Number(decade[2]) * 10;
    out.yearFrom = from;
    out.yearTo = from + 9;
  }
  const after = /\b(?:after|since|from|newer than)\s+((?:19|20)\d{2})\b/i.exec(text);
  if (after) out.yearFrom = Number(after[1]);
  const before = /\b(?:before|older than|pre-?)\s*((?:19|20)\d{2})\b/i.exec(text);
  if (before) out.yearTo = Number(before[1]);
  if (/\b(this year|new releases?|just came out|recent)\b/i.test(text) && !out.yearFrom) out.yearFrom = now.getFullYear() - 1;

  // Genres.
  for (const [re, g] of GENRE_WORDS) if (re.test(text) && !out.genres.includes(g)) out.genres.push(g);

  // How many.
  const count = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a few|a couple of)\s+(?:\w+[- ]?){0,3}?(films?|movies?|shows?|series|games?|titles?|picks?|options?|thrillers?|comedies|dramas?)\b/i.exec(
    text,
  );
  if (count) {
    const n = num(count[1].replace(/^a (few|couple of)$/i, (_, w) => (w === 'few' ? 'few' : 'couple')));
    if (n) out.count = Math.max(1, Math.min(5, n));
  }
  const top = /\btop\s+(\d+)\b/i.exec(text);
  if (top) out.count = Math.max(1, Math.min(5, Number(top[1])));

  // "like X" / "similar to X" — a title-cased phrase or a quoted one.
  const like = /\b(?:like|similar to)\s+["“']?((?:[A-Z0-9][\w'’:&.-]*)(?:\s+(?:[A-Z0-9][\w'’:&.-]*|of|the|and|a|in|on|to|for|from))*)/.exec(text);
  if (like && !/^(I|It|That|This|Me)$/.test(like[1])) out.likeTitle = like[1].replace(/[’']s$/, '').trim();

  const constrained = out.maxRuntime !== null || out.yearFrom !== null || out.yearTo !== null || out.genres.length > 0;
  out.intent = RECOMMEND_RE.test(text) || out.likeTitle || (constrained && out.types.length > 0) ? 'recommend' : 'chat';
  // Asking about something already on screen ("tell me more about X",
  // "which of those first?") is conversation, not a fresh search.
  // So is a verdict on one title ("is Heat worth watching?").
  if (
    /^(tell me more|more about|which (one|of (those|these|them))|why (did|do|would)|what about the (first|second|third|last))/i.test(text) ||
    /^(is|was|are|were)\b.*\bworth (watching|playing|it|the time)\b/i.test(text)
  ) {
    out.intent = 'chat';
  }
  return out;
}

/* ------------------------------ retrieval -------------------------------- */

export interface Candidate {
  id: string;
  type: ContentType;
  title: string;
  year: string | null;
  posterUrl: string | null;
  score: number | null;
  genres: string[];
  overview: string;
  runtimeMinutes: number | null;
  /** True when the title is already on the user's Watchlist. */
  onWatchlist: boolean;
}

export interface Retrieval {
  request: AdvisorRequest;
  candidates: Candidate[];
  /** Plain-language notes on what could not be checked or found. */
  notes: string[];
  timings: Record<string, number>;
}

export interface Signals {
  /** `type:id` of everything the user has rated — they have seen it. */
  rated: Set<string>;
  /** `type:id` of their Watchlist. */
  watchlist: Set<string>;
  /** Genres they rate most, strongest first. */
  genres: string[];
  /** The kind they rate most, if one dominates. */
  dominantType: ContentType | null;
}

const MAX_CANDIDATES = 8;
const DETAIL_FETCH = 12;
const key = (type: string, id: string) => `${type}:${id}`;

/** Runs a lookup, returning [] (and a note) instead of throwing. */
async function safe<T>(label: string, notes: string[], fn: () => Promise<T[]>): Promise<T[]> {
  try {
    return await fn();
  } catch {
    notes.push(`${label} lookup failed`);
    return [];
  }
}

export async function retrieve(request: AdvisorRequest, signals: Signals): Promise<Retrieval> {
  const t0 = Date.now();
  const notes: string[] = [];
  const timings: Record<string, number> = {};
  const types: ContentType[] = request.types.length
    ? request.types.slice(0, 2)
    : [signals.dominantType ?? 'movie'];

  const wantGenres = request.genres.length ? request.genres : [];
  const ids = wantGenres.map(genreId).filter((g): g is number => !!g);

  /* Independent lookups, all at once. */
  const lookups: Promise<CatalogSummary[]>[] = [];
  for (const type of types) {
    if (type === 'game') {
      lookups.push(safe('Game', notes, () => igdb.getTopRatedGames()));
      lookups.push(safe('Game', notes, () => igdb.getPopularGames()));
      continue;
    }
    const base = {
      type,
      genreIds: ids,
      yearFrom: request.yearFrom ?? undefined,
      yearTo: request.yearTo ?? undefined,
      runtimeMax: type === 'movie' ? request.maxRuntime ?? undefined : undefined,
    };
    lookups.push(safe('Catalogue', notes, () => tmdb.discover({ ...base, sort: 'vote_average.desc', voteCountMin: 600, minScore: 6.8 })));
    lookups.push(safe('Catalogue', notes, () => tmdb.discover({ ...base, sort: 'popularity.desc', voteCountMin: 200, minScore: 6.5 })));
  }
  if (request.likeTitle) {
    lookups.push(
      safe('Similar-title', notes, async () => {
        const hits = await tmdb.search(request.likeTitle!, 'all');
        const best = hits.find((h) => h.title.toLowerCase() === request.likeTitle!.toLowerCase()) ?? hits[0];
        if (!best || best.type === 'game') return [];
        const detail = await tmdb.getDetail(best.id, best.type);
        return detail?.similar ?? [];
      }),
    );
  }
  const pools = await Promise.all(lookups);
  timings.search = Date.now() - t0;

  /* Merge, dedupe, drop what they've rated, match the requested kinds. */
  const seen = new Set<string>();
  let merged: CatalogSummary[] = [];
  for (const pool of pools) {
    for (const item of pool) {
      const k = key(item.type, item.id);
      if (seen.has(k) || signals.rated.has(k)) continue;
      if (request.types.length && !request.types.includes(item.type)) continue;
      seen.add(k);
      merged.push(item);
    }
  }
  if (types.includes('game') && wantGenres.length) {
    const g = merged.filter((m) => m.type !== 'game' || m.genres.some((x) => wantGenres.some((w) => x.toLowerCase().includes(w))));
    if (g.length) merged = g;
  }
  if (request.yearFrom || request.yearTo) {
    merged = merged.filter((m) => {
      const y = Number(m.year);
      if (!y) return true;
      return (!request.yearFrom || y >= request.yearFrom) && (!request.yearTo || y <= request.yearTo);
    });
  }

  /* Rank: their genres first, then the catalogue score. */
  const liked = signals.genres.map((g) => g.toLowerCase());
  const rank = (m: CatalogSummary) =>
    (m.score ?? 0) + m.genres.filter((g) => liked.includes(g.toLowerCase())).length * 0.6 + (signals.watchlist.has(key(m.type, m.id)) ? 0.3 : 0);
  merged.sort((a, b) => rank(b) - rank(a));

  /* Runtime for the top few — cached detail reads, in parallel. */
  const t1 = Date.now();
  const top = merged.slice(0, DETAIL_FETCH);
  const details = await Promise.all(
    top.map(async (m) => {
      if (m.type === 'game') return null;
      try {
        return await tmdb.getDetail(m.id, m.type);
      } catch {
        return null;
      }
    }),
  );
  timings.details = Date.now() - t1;

  let candidates: Candidate[] = top.map((m, i) => ({
    id: m.id,
    type: m.type,
    title: m.title,
    year: m.year,
    posterUrl: m.posterUrl,
    score: m.score,
    genres: m.genres,
    overview: m.overview.slice(0, 160),
    runtimeMinutes: details[i]?.runtimeMinutes ?? null,
    onWatchlist: signals.watchlist.has(key(m.type, m.id)),
  }));

  if (request.maxRuntime !== null) {
    const before = candidates.length;
    const unknown = candidates.filter((c) => c.runtimeMinutes === null).length;
    candidates = candidates.filter((c) => c.runtimeMinutes !== null && c.runtimeMinutes <= request.maxRuntime!);
    if (unknown) notes.push(`${unknown} match${unknown === 1 ? '' : 'es'} left out because the catalogue has no runtime for ${unknown === 1 ? 'it' : 'them'}`);
    if (types.some((t) => t !== 'movie')) notes.push('Runtime limits are only checked for films; series and games list no single runtime');
    void before;
  }
  if (types.includes('game')) notes.push('Platform information is not available in the catalogue');

  candidates = candidates.slice(0, MAX_CANDIDATES);
  timings.total = Date.now() - t0;
  return { request, candidates, notes, timings };
}

/* ------------------------------- prompting ------------------------------- */

const KIND = { movie: 'film', series: 'series', game: 'game' } as const;

export function describeCandidate(c: Candidate): string {
  const bits = [KIND[c.type], c.year, c.runtimeMinutes ? `${c.runtimeMinutes} min` : null, c.genres.slice(0, 3).join('/'), c.score !== null ? `${c.score.toFixed(1)}/10` : null, c.onWatchlist ? 'already on their Watchlist' : null].filter(Boolean);
  return `[[${c.title}]] — ${bits.join(', ')}${c.overview ? `. ${c.overview}` : ''}`;
}

/** The block appended to the system prompt for a grounded answer. */
export function groundingPrompt(r: Retrieval): string {
  const { request: q, candidates } = r;
  const rules: string[] = [];
  if (q.maxRuntime !== null) rules.push(`runtime of at most ${q.maxRuntime} minutes`);
  if (q.yearFrom || q.yearTo) rules.push(`released ${q.yearFrom ?? '…'}–${q.yearTo ?? 'now'}`);
  if (q.types.length) rules.push(`kind: ${q.types.map((t) => KIND[t]).join(' or ')}`);

  if (!candidates.length) {
    return `CATALOGUE CHECK: no Velvet catalogue titles matched this request${rules.length ? ` (${rules.join('; ')})` : ''}.
Say plainly that you could not find verified matches, suggest how to loosen the request, and do not invent titles or wrap anything in [[ ]].`;
  }
  return `CATALOGUE MATCHES — verified Velvet catalogue entries for this request. Recommend ONLY from this list, ${q.count} title${q.count === 1 ? '' : 's'} unless fewer fit well. Write each chosen title exactly as shown inside [[ ]].
${candidates.map((c, i) => `${i + 1}. ${describeCandidate(c)}`).join('\n')}
${rules.length ? `Hard constraints the user stated, already satisfied by every title above: ${rules.join('; ')}. Mention the runtime when it matters.\n` : ''}${r.notes.length ? `Not available: ${r.notes.join('; ')}. Say so briefly if it affects the answer.\n` : ''}For each pick, one or two sentences on why it fits THIS user. Keep it under 160 words.`;
}

/* ------------------------------ validation ------------------------------- */

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The candidate a `[[Title]]` marker names, if it is one of them. */
export function matchCandidate(title: string, candidates: Candidate[]): Candidate | null {
  const n = norm(title);
  return candidates.find((c) => norm(c.title) === n) ?? candidates.find((c) => n.length > 3 && (norm(c.title).startsWith(n) || n.startsWith(norm(c.title)))) ?? null;
}

/** A reply written without the model, from verified matches alone. */
export function fallbackReply(r: Retrieval): string {
  const picks = r.candidates.slice(0, r.request.count);
  const lines = picks.map((c) => `• ${describeCandidate(c).replace(/\. .*$/, '')}`);
  return `I couldn't finish a full answer just now, so here are verified catalogue matches for your request:\n${lines.join('\n')}`;
}
