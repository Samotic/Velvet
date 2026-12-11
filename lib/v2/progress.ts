import type { ContentType, WatchlistItem } from '@/lib/contentTypes';

/** "Start watching" for films and series, "Start playing" for games. */
export function startLabel(type: ContentType): string {
  return type === 'game' ? 'Start playing' : 'Start watching';
}

/** 750 → "12 h 30 min", 45 → "45 min", 120 → "2 h". */
export function formatPlayed(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

type Progress = Pick<
  WatchlistItem,
  | 'contentType'
  | 'status'
  | 'progressPercent'
  | 'progressMinutes'
  | 'runtimeMinutes'
  | 'progressSeason'
  | 'progressEpisode'
  | 'playedMinutes'
>;

/** The detail part of the summary, or null when nothing has been recorded. */
function detail(item: Progress): string | null {
  switch (item.contentType) {
    case 'movie':
      if (item.progressMinutes != null && item.runtimeMinutes) {
        return `${item.progressMinutes} of ${item.runtimeMinutes} min`;
      }
      if (item.progressMinutes != null) return `At ${item.progressMinutes} min`;
      break;
    case 'series':
      if (item.progressSeason != null && item.progressEpisode != null) {
        return `Season ${item.progressSeason}, episode ${item.progressEpisode}`;
      }
      if (item.progressSeason != null) return `Season ${item.progressSeason}`;
      break;
    case 'game':
      if (item.playedMinutes != null) return `Played ${formatPlayed(item.playedMinutes)}`;
      break;
  }
  // A row saved before typed progress existed keeps the percentage it had.
  if (item.status === 'watching' && item.progressPercent > 0 && item.progressPercent < 100) {
    return `About ${item.progressPercent}% through`;
  }
  return null;
}

/** The one-line summary under a watchlist card, or null for a title only saved. */
export function progressSummary(item: Progress): string | null {
  if (item.status === 'want') return null;
  const d = detail(item);
  if (item.status === 'finished') {
    return item.contentType === 'game' && item.playedMinutes != null ? `Finished · ${d}` : 'Finished';
  }
  return d ?? (item.contentType === 'game' ? 'Started playing' : 'Started watching');
}

/** 0–100 for a progress bar, or null when there is no honest number to draw. */
export function progressFraction(item: Progress): number | null {
  if (item.status !== 'watching') return null;
  if (item.contentType === 'movie' && item.progressMinutes != null && item.runtimeMinutes) {
    return Math.min(100, Math.round((item.progressMinutes / item.runtimeMinutes) * 100));
  }
  return item.progressPercent > 0 && item.progressPercent < 100 ? item.progressPercent : null;
}
