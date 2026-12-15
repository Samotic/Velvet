'use client';

import { useEffect, useSyncExternalStore } from 'react';

import { getUnreadSummary } from '@/lib/messages';
import { getSocket } from '@/lib/socket';

/**
 * Unread messages, per conversation and in total, for the signed-in user.
 *
 * One store for every place that shows a number: the Messages link in the
 * header, Chats in the phone's bottom bar, and each inbox row. It loads from
 * `GET /api/messages/unread` (the same per-reader counters the inbox rows come
 * from) and then follows the socket:
 *
 *  - `message:new` addressed to me adds one to that sender's row, unless that
 *    conversation is open on screen, where the thread marks it read at once.
 *  - `conversation:read` clears a row. The server sends it to **every** tab of
 *    mine when any of them opens the thread, which is what keeps several open
 *    tabs in step without any tab talking to another.
 *  - Deletes and clears change the counters server-side, so they refetch.
 *  - A reconnect or the tab coming back into view refetches, in case events
 *    were missed while the socket was down.
 *
 * Muted conversations count like any other: muting silences alerts, not
 * messages.
 */
export interface UnreadState {
  total: number;
  byUser: Record<string, number>;
  /** False until the first load lands, so rows can fall back to their own count. */
  ready: boolean;
}

const EMPTY: UnreadState = { total: 0, byUser: {}, ready: false };
let state: UnreadState = EMPTY;
const listeners = new Set<() => void>();
/** The conversation open on screen, by the other person's id. */
let viewing: string | null = null;
/** The socket and account the listeners are bound to. A new login is a new socket. */
let bound: { socket: unknown; me: string } | null = null;

function publish(byUser: Record<string, number>, ready = true) {
  const clean: Record<string, number> = {};
  let total = 0;
  for (const [id, n] of Object.entries(byUser)) {
    if (n > 0) {
      clean[id] = n;
      total += n;
    }
  }
  state = { total, byUser: clean, ready };
  listeners.forEach((l) => l());
}

let inflight: Promise<void> | null = null;
export function refreshUnread(): Promise<void> {
  if (inflight) return inflight;
  inflight = getUnreadSummary()
    .then((s) => publish(s.byUser))
    .catch(() => {
      // A quiet badge beats an error for a background count.
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Drops one conversation's count locally (the server is told by markRead). */
export function clearUnread(userId: string): void {
  if (!state.byUser[userId]) return;
  const next = { ...state.byUser };
  delete next[userId];
  publish(next, state.ready);
}

/** The thread calls this while it is on screen, and null when it leaves. */
export function setViewingThread(userId: string | null): void {
  viewing = userId;
  if (userId) clearUnread(userId);
}

function bind(me: string) {
  const socket = getSocket();
  if (!socket) return;
  if (bound && bound.socket === socket && bound.me === me) return;
  if (bound?.me !== me) publish({}, false);
  bound = { socket, me };

  socket.on('message:new', (raw: unknown) => {
    const m = raw as { senderId?: string; receiverId?: string };
    if (m.receiverId !== me || !m.senderId) return;
    if (m.senderId === viewing && typeof document !== 'undefined' && document.visibilityState === 'visible') {
      return;
    }
    publish({ ...state.byUser, [m.senderId]: (state.byUser[m.senderId] ?? 0) + 1 }, state.ready);
  });
  socket.on('conversation:read', (p: { withUserId?: string }) => {
    if (p?.withUserId) clearUnread(p.withUserId);
  });
  for (const ev of ['message:deleted', 'message:deletedForMe', 'message:cleared']) {
    socket.on(ev, () => void refreshUnread());
  }
  socket.on('connect', () => void refreshUnread());
  void refreshUnread();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && bound) void refreshUnread();
  });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/**
 * The live unread state. Pass the signed-in user's id; with none (signed out)
 * it reads as empty and binds nothing.
 */
export function useUnread(me: string | null | undefined): UnreadState {
  useEffect(() => {
    if (me) bind(me);
    else if (bound) {
      bound = null;
      publish({}, false);
    }
  }, [me]);
  return useSyncExternalStore(
    subscribe,
    () => (me ? state : EMPTY),
    () => EMPTY,
  );
}
