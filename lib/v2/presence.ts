import type { Presence } from '@/lib/messages';

/**
 * The line under a name in a conversation header. The server has already
 * applied the person's "Last seen" setting (backend/src/services/presence.ts);
 * this only words what it sent.
 *
 *   online   → "Online"
 *   lastSeen → "Last seen today at 14:32" / "yesterday at …" / "12 Dec at …"
 *   recently → the server's coarse label, as is
 *   null     → nothing
 */
export function presenceText(p: Presence | undefined, now: Date = new Date(), locale?: string): string | null {
  if (!p) return null;
  if (p.kind === 'online') return 'Online';
  if (p.kind === 'recently') return p.label;
  const at = new Date(p.at);
  if (Number.isNaN(at.getTime())) return null;
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(now) - day(at)) / 86_400_000);
  if (diff <= 0) return `Last seen today at ${time}`;
  if (diff === 1) return `Last seen yesterday at ${time}`;
  const date = at.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    ...(at.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
  return `Last seen ${date} at ${time}`;
}
