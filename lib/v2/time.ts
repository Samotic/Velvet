/**
 * "Just now", "5 minutes ago", "2 hours ago", "3 days ago", then a date.
 *
 * Its own helper rather than `timeAgo` in lib/format: that one is terse
 * ("5m") for dense chrome, and printed "0m" between 45 and 59 seconds. A
 * review's timestamp is read as a sentence, so it says one.
 */
export function publishedAgo(iso: string | Date | null | undefined, now: Date = new Date()): string {
  if (!iso) return '';
  const then = typeof iso === 'string' ? new Date(iso) : iso;
  const t = then.getTime();
  if (Number.isNaN(t)) return '';

  // A clock a little ahead of ours still reads as just now, never "in 3 s".
  const secs = Math.max(0, Math.floor((now.getTime() - t) / 1000));
  if (secs < 60) return 'Just now';

  // Words, not unit symbols: "2 hours ago" reads as a sentence, "2 h ago" as a gap.
  const mins = Math.floor(secs / 60);
  if (mins < 60) return mins === 1 ? '1 minute ago' : `${mins} minutes ago`;

  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;

  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;

  const sameYear = then.getFullYear() === now.getFullYear();
  return then.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/** The full date and time, for the `title` and `dateTime` of a <time>. */
export function fullStamp(iso: string | Date | null | undefined): string {
  if (!iso) return '';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}
