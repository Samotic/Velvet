/**
 * Watchlist progress: what a PUT /api/watchlist/:id may change, and how.
 *
 * Progress is optional and typed by what the title is:
 *
 *   film    progressMinutes (the minute reached), runtimeMinutes (when known)
 *   series  progressSeason + progressEpisode (the last episode completed)
 *   game    playedMinutes (total time played)
 *
 * Every field is nullable, and null clears it, so "started, no number yet" is
 * a real state rather than a zero. A field that does not apply to the title's
 * type is refused rather than ignored: silently dropping a number the user
 * typed reads as the app losing it.
 *
 * `progressPercent` predates these fields and is still kept, because the old
 * rows and the progress bar read it. For a film with both numbers it is
 * derived; otherwise it is left as it was, so a title saved before this
 * existed keeps the percentage it already had.
 *
 * Ratings and reviews live in their own collection and nothing here touches
 * them, so correcting progress, finishing or reopening can never lose one.
 */

import { WATCH_STATUSES, type WatchStatus } from '../models/WatchlistItem';
import type { ContentType } from '../models/User';

export const PROGRESS_LIMITS = {
  /** A film's minute, and its runtime. Twelve hours covers every cut on record. */
  filmMinutes: 720,
  season: 200,
  episode: 5000,
  /** Total minutes played: 100,000 hours. */
  playedMinutes: 6_000_000,
} as const;

export interface ProgressState {
  status: WatchStatus;
  progressPercent: number;
  progressMinutes: number | null;
  runtimeMinutes: number | null;
  progressSeason: number | null;
  progressEpisode: number | null;
  playedMinutes: number | null;
}

type Field = 'progressMinutes' | 'runtimeMinutes' | 'progressSeason' | 'progressEpisode' | 'playedMinutes';

const FIELDS_FOR: Record<ContentType, Field[]> = {
  movie: ['progressMinutes', 'runtimeMinutes'],
  series: ['progressSeason', 'progressEpisode'],
  game: ['playedMinutes'],
};

const MAX: Record<Field, number> = {
  progressMinutes: PROGRESS_LIMITS.filmMinutes,
  runtimeMinutes: PROGRESS_LIMITS.filmMinutes,
  progressSeason: PROGRESS_LIMITS.season,
  progressEpisode: PROGRESS_LIMITS.episode,
  playedMinutes: PROGRESS_LIMITS.playedMinutes,
};

/** The smallest value each field accepts: a season or a runtime of 0 means nothing. */
const MIN: Record<Field, number> = {
  progressMinutes: 0,
  runtimeMinutes: 1,
  progressSeason: 1,
  progressEpisode: 1,
  playedMinutes: 0,
};

const KIND: Record<ContentType, string> = { movie: 'a film', series: 'a series', game: 'a game' };

export type ProgressResult = { ok: true; patch: Partial<ProgressState> } | { ok: false; error: string };

const isStatus = (v: unknown): v is WatchStatus =>
  typeof v === 'string' && (WATCH_STATUSES as readonly string[]).includes(v);

/** Reads one optional number: undefined = untouched, null or '' = clear. */
function readNumber(raw: unknown, field: Field): { value?: number | null; error?: string } {
  if (raw === undefined) return {};
  if (raw === null || raw === '') return { value: null };
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(n) || !Number.isInteger(n)) return { error: 'Use a whole number' };
  if (n < MIN[field] || n > MAX[field]) {
    return { error: `That number is out of range (${MIN[field]}–${MAX[field].toLocaleString('en-US')})` };
  }
  return { value: n };
}

/**
 * Validates a PUT body against the row it would change, and returns the
 * fields to write. Pure: no database, so every rule is testable on its own.
 */
export function applyProgress(
  body: Record<string, unknown>,
  contentType: ContentType,
  current: ProgressState,
): ProgressResult {
  const patch: Partial<ProgressState> = {};
  const allowed = FIELDS_FOR[contentType];

  for (const field of Object.keys(MAX) as Field[]) {
    if (body[field] === undefined) continue;
    if (!allowed.includes(field)) {
      return { ok: false, error: `That kind of progress doesn't apply to ${KIND[contentType]}` };
    }
    const { value, error } = readNumber(body[field], field);
    if (error) return { ok: false, error };
    patch[field] = value as number | null;
  }

  const next = { ...current, ...patch };

  if (contentType === 'series' && next.progressEpisode != null && next.progressSeason == null) {
    return { ok: false, error: 'Add the season as well as the episode' };
  }
  if (
    contentType === 'movie' &&
    next.progressMinutes != null &&
    next.runtimeMinutes != null &&
    next.progressMinutes > next.runtimeMinutes
  ) {
    return { ok: false, error: `The film is ${next.runtimeMinutes} minutes long` };
  }

  if (body.status !== undefined) {
    if (!isStatus(body.status)) return { ok: false, error: 'Unrecognised status' };
    patch.status = body.status;
  }

  if (body.progressPercent !== undefined) {
    const n = Number(body.progressPercent);
    if (!Number.isFinite(n) || n < 0 || n > 100) return { ok: false, error: 'Progress is 0–100' };
    patch.progressPercent = Math.round(n);
  } else {
    const status = patch.status ?? current.status;
    const derived =
      contentType === 'movie' && next.progressMinutes != null && next.runtimeMinutes
        ? Math.min(100, Math.round((next.progressMinutes / next.runtimeMinutes) * 100))
        : null;

    if (status === 'finished') {
      // Finishing implies completion; a half-filled bar on a finished title reads as a bug.
      patch.progressPercent = 100;
    } else if (derived != null) {
      patch.progressPercent = derived;
    } else if (patch.status && current.status === 'finished') {
      // Reopened with nothing to derive from: the 100 belonged to "finished".
      patch.progressPercent = 0;
    } else if (allowed.some((f) => patch[f] === null)) {
      // A number was cleared: a percentage worked out from it no longer
      // describes anything, and must not linger as "about 41% through".
      patch.progressPercent = 0;
    }
  }

  return { ok: true, patch };
}
