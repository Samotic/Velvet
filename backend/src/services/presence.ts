import { Types } from 'mongoose';

import { User, type LastSeenVisibility } from '../models/User';

/**
 * What one person may see of another's activity, after the owner's
 * "Last seen" setting has been applied. This is the only place that turns
 * `lastSeenAt` into anything a client receives.
 *
 *  - `exact`    → `{ kind: 'online' }` while a tab is open, otherwise
 *                 `{ kind: 'lastSeen', at }` with the real time.
 *  - `recently` → `{ kind: 'recently', label }`: a coarse bucket and never
 *                 "Online", which would itself be an exact signal.
 *  - `hidden`   → `null`: no indicator at all.
 *
 * Accounts created before the setting existed have no value and read as
 * `recently`, the same default new accounts get.
 */
export type Presence =
  | { kind: 'online' }
  | { kind: 'lastSeen'; at: string }
  | { kind: 'recently'; label: string }
  | null;

const DAY = 86_400_000;

/** Telegram's buckets: precise enough to be useful, too coarse to track someone. */
export function recentlyLabel(lastSeenAt: Date | null | undefined, online: boolean, now: number): string | null {
  const t = online ? now : lastSeenAt ? new Date(lastSeenAt).getTime() : null;
  if (t === null || Number.isNaN(t)) return null;
  const age = Math.max(0, now - t);
  if (age <= 3 * DAY) return 'Active recently';
  if (age <= 7 * DAY) return 'Active this week';
  if (age <= 30 * DAY) return 'Active this month';
  return 'Active a long time ago';
}

export function presenceFor(
  visibility: LastSeenVisibility | null | undefined,
  online: boolean,
  lastSeenAt: Date | null | undefined,
  now: number = Date.now(),
): Presence {
  const v = visibility ?? 'recently';
  if (v === 'hidden') return null;
  if (v === 'exact') {
    if (online) return { kind: 'online' };
    return lastSeenAt ? { kind: 'lastSeen', at: new Date(lastSeenAt).toISOString() } : null;
  }
  const label = recentlyLabel(lastSeenAt, online, now);
  return label ? { kind: 'recently', label } : null;
}

/**
 * Stamps "last active now". Called when the first tab connects and when the
 * last one goes away, so `lastSeenAt` is the moment Velvet was closed, and a
 * session left open for days still reads as recent. Never throws: presence is
 * a courtesy, and a failed write must not disturb the socket.
 */
export async function touchLastSeen(userId: string): Promise<void> {
  if (!Types.ObjectId.isValid(userId)) return;
  try {
    await User.updateOne({ _id: userId }, { $set: { lastSeenAt: new Date() } });
  } catch (err) {
    console.error('presence write failed:', (err as Error).message);
  }
}
