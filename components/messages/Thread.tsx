'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/components/Toast';
import { ArrowLeft, BellOff, MoreHorizontal } from '@/components/icons';
import { Avatar } from '@/components/ui/Avatar';
import { ApiError, api } from '@/lib/api';
import type { PublicProfile } from '@/lib/authTypes';
import { applyDeleted, applyDeletedForMe, applyEdited } from '@/lib/messageEvents';
import { type ThreadMessage, groupMessages } from '@/lib/messageGroups';
import {
  DELETE_WINDOW_MS,
  type DeleteScope,
  type PendingClear,
  acceptClearForBoth,
  cancelClearForBoth,
  clearConversation,
  declineClearForBoth,
  deleteMessage,
  editMessage,
  getThread,
  markThreadRead,
  newClientId,
  requestClearForBoth,
  sendMessage,
  sendPhoto,
  sendVoiceNote,
  setConversationMuted,
  type Presence,
} from '@/lib/messages';
import { emitSocket, onReconnect, onSocket } from '@/lib/socket';
import { blockUser, unblockUser } from '@/lib/users';
import { presenceText } from '@/lib/v2/presence';
import { setViewingThread } from '@/lib/v2/unread';

import { Composer, type PendingClip } from './Composer';
import { MessageGroup } from './MessageGroup';
import { MessageMenu } from './MessageMenu';
import { ThreadMenu, type ThreadMenuStage } from './ThreadMenu';
import { micMessage, useRecorder } from './useRecorder';

/** Matches the `.msg-row.collapsing` transition in globals.css. */
const COLLAPSE_MS = 150;

/** How long after the last keystroke we tell the other end typing stopped. */
const TYPING_IDLE = 1800;

/**
 * Within this many pixels of the bottom, the thread is "being read live" and
 * new messages scroll into view. Above it the reader is looking at history and
 * the viewport must not be yanked out from under them.
 */
const STICK_THRESHOLD = 120;

/** "10 Sep" — with the year only when it is not this one. */
function noticeDate(iso: string): string {
  const d = new Date(iso);
  const thisYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(
    'en-GB',
    thisYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' },
  );
}

/** Three bubbles at alternating edges. No shimmer — a thread is not a feed. */
function ThreadSkeleton() {
  return (
    <div className="thread-inner" aria-hidden="true">
      {['in', 'out', 'in'].map((side, i) => (
        <div className={`msg-group ${side}`} key={i}>
          <div className="msg-row">
            {side === 'in' && <div className="msg-gutter" />}
            <div className="bubble-skeleton" style={{ width: i === 1 ? '38%' : '52%' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Thread({ userId }: { userId: string }) {
  const toast = useToast();
  const { user: me } = useAuth();

  const [messages, setMessages] = useState<ThreadMessage[] | null>(null);
  const [other, setOther] = useState<PublicProfile | null>(null);
  const [draft, setDraft] = useState('');
  /**
   * Text sends never lock the composer: each message is queued and goes out in
   * order while the next one is being typed. Kept as a constant for the
   * composer's prop, which photos and voice notes still drive through `attaching`.
   */
  const sending = false;
  /** One send at a time, in the order typed, so messages land in order. */
  const sendQueue = useRef<Promise<void>>(Promise.resolve());
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [muted, setMuted] = useState(false);
  const [hasConversation, setHasConversation] = useState(false);
  const [presence, setPresence] = useState<Presence>(null);
  const [attaching, setAttaching] = useState(false);
  const [theyType, setTheyType] = useState(false);
  const [following, setFollowing] = useState(false);
  // Starts open so the composer doesn't flash shut for the ordinary case; the
  // server's verdict lands a moment later, and the server is what enforces it.
  const [canMessage, setCanMessage] = useState(true);
  /**
   * Whether receipts are live for this pair. Starts false so nothing flashes
   * on before the server has said the other person is opted in — the wrong
   * direction to be optimistic in.
   */
  const [receipts, setReceipts] = useState(false);
  /**
   * Why the thread could not be loaded, if it could not.
   *
   * Held separately from `canMessage` because the two mean different things to
   * the reader: "you are not mutual" is a state of a working conversation,
   * while this is the conversation itself being unavailable. Both close the
   * composer; only one of them can be fixed by following someone.
   */
  const [loadError, setLoadError] = useState<string | null>(null);
  /**
   * A clear-for-both request waiting on this thread, from either side, and
   * when both people last agreed to clear it. Both come from the server on
   * every load and neither is ever set optimistically: the answer can arrive
   * from the other person at any moment.
   */
  const [clearRequest, setClearRequest] = useState<PendingClear | null>(null);
  const [clearedAt, setClearedAt] = useState<string | null>(null);

  /** The open ⋯ menu, and where it was opened from. */
  const [menu, setMenu] = useState<{ m: ThreadMessage; at: { x: number; y: number } } | null>(
    null,
  );
  /**
   * The header ⋯ menu: where it was opened from, and which step it opens on.
   * The banner's "Clear for both" opens it straight on the confirm.
   */
  const [threadMenu, setThreadMenu] = useState<{
    at: { x: number; y: number };
    stage: ThreadMenuStage;
  } | null>(null);
  /** A conversation-level clear in flight, so the confirm cannot be double-tapped. */
  const [clearing, setClearing] = useState(false);
  /** The message being reworded, plus the draft that was displaced to do it. */
  const [editing, setEditing] = useState<{ id: string; before: string } | null>(null);
  /** Ids still on screen while their removal animates. */
  const [collapsing, setCollapsing] = useState<ReadonlySet<string>>(new Set());
  /** Their pending removal timers, so a failed delete can call one off. */
  const collapseTimers = useRef(new Map<string, number>());

  const logRef = useRef<HTMLDivElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingSent = useRef(false);
  /** Whether the log is pinned to the bottom. Updated on every scroll. */
  const stick = useRef(true);

  /**
   * The ceiling can end a recording at any moment, and the sender is defined
   * further down this component. A ref keeps the hook's dependency on it stable
   * instead of reordering the whole body around a two-minute timer.
   */
  const sendClipRef = useRef<(clip: Blob | null) => void>(() => {});
  const recorder = useRecorder({
    onAutoStop: (clip, discarded) => {
      if (clip) sendClipRef.current(clip);
      else if (!discarded) {
        toast.bad('The recording stopped before any sound was captured — the microphone was interrupted. Try again.');
      }
    },
  });
  /** A finished recording waiting to be checked and sent — or kept after a failed send. */
  const [pendingClip, setPendingClip] = useState<PendingClip | null>(null);
  /** The recorder's last reading, for the preview's length (a WebM blob has none). */
  const lastSecondsRef = useRef(0);
  lastSecondsRef.current = recorder.recording ? recorder.seconds : lastSecondsRef.current;

  /* --- load ------------------------------------------------------------- */

  useEffect(() => {
    const controller = new AbortController();
    setMessages(null);
    setLoadError(null);
    setClearRequest(null);
    setClearedAt(null);
    stick.current = true;

    getThread(userId, controller.signal)
      .then(({ messages: list, user, canMessage: allowed, readReceipts, ...clear }) => {
        setMessages(list);
        setOther(user);
        setFollowing(user.isFollowing);
        setCanMessage(allowed);
        setReceipts(readReceipts);
        setBlockedByMe(Boolean(clear.blockedByMe));
        setMuted(Boolean(clear.muted));
        setHasConversation(Boolean(clear.hasConversation ?? list.length));
        setPresence(clear.presence ?? null);
        setClearRequest(clear.clearRequest);
        setClearedAt(clear.clearedAt);
        // Opening the thread is what marks it read.
        void markThreadRead(userId).catch(() => {});
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setMessages([]);
        /**
         * The composer must close.
         *
         * `canMessage` starts optimistically true so it does not flash shut on
         * an ordinary load, and nothing used to set it back when the load
         * *failed* — so a thread that 404s rendered as an empty conversation
         * with a working-looking composer, and every send died at the same
         * 404. The screen has to stop offering an action it cannot perform.
         */
        setCanMessage(false);
        setLoadError(
          err instanceof ApiError && err.status === 404
            ? 'This account no longer exists, so this conversation can’t be opened.'
            : 'This conversation could not be loaded.',
        );
      });

    return () => controller.abort();
  }, [userId]);

  /**
   * Refetches the thread without blanking it first.
   *
   * Used after a conversation-level clear, which is the one change too broad to
   * replay into local state: "everything I can see is now hidden" is not a list
   * of edits, and a bulk change applied optimistically has to guess at exactly
   * the rules — sender, window, tombstone-or-remove — that the server has just
   * finished applying for real. Asking again is both shorter and correct.
   *
   * No skeleton, deliberately: the messages on screen are stale for one round
   * trip, which is a better frame than an empty thread that may be about to
   * refill.
   */
  const reload = useCallback(() => {
    getThread(userId)
      .then(({ messages: list, canMessage: allowed, readReceipts, ...clear }) => {
        // Unsent bubbles are local only; a reload must not drop one the user
        // is still waiting on or about to retry.
        setMessages((prev) => [...list, ...(prev ?? []).filter((x) => x.sendState)]);
        setCanMessage(allowed);
        setReceipts(readReceipts);
        setBlockedByMe(Boolean(clear.blockedByMe));
        setMuted(Boolean(clear.muted));
        setHasConversation(Boolean(clear.hasConversation ?? list.length));
        setPresence(clear.presence ?? null);
        setClearRequest(clear.clearRequest);
        setClearedAt(clear.clearedAt);
      })
      .catch(() => {});
  }, [userId]);

  /**
   * Marks a row for the collapse transition, then drops it.
   *
   * Two steps rather than an immediate filter so the gap closes over 150ms
   * instead of the thread jumping. Declared before the socket effect that
   * calls it, and stable, so that effect does not resubscribe on every render.
   */
  const collapseThenRemove = useCallback((messageId: string) => {
    setCollapsing((prev) => new Set(prev).add(messageId));
    const id = window.setTimeout(() => {
      collapseTimers.current.delete(messageId);
      setMessages((prev) => (prev ? applyDeletedForMe(prev, { messageId }) : prev));
      setCollapsing((prev) => {
        const next = new Set(prev);
        next.delete(messageId);
        return next;
      });
    }, COLLAPSE_MS);
    collapseTimers.current.set(messageId, id);
  }, []);

  /**
   * Calls off a collapse that has not finished.
   *
   * Needed because the removal is on a timer while the request that justifies
   * it is on the network. A delete that fails **faster** than the animation —
   * a 403 from a closed window is immediate — would otherwise be rolled back
   * into the list and then removed anyway a few milliseconds later by a timer
   * nobody cancelled, and the message would vanish despite the failure.
   */
  const cancelCollapse = useCallback((messageId: string) => {
    const id = collapseTimers.current.get(messageId);
    if (id !== undefined) {
      window.clearTimeout(id);
      collapseTimers.current.delete(messageId);
    }
    setCollapsing((prev) => {
      if (!prev.has(messageId)) return prev;
      const next = new Set(prev);
      next.delete(messageId);
      return next;
    });
  }, []);

  // Timers outlive the component otherwise, and each one holds a setState that
  // would fire against an unmounted tree when the user navigates mid-animation.
  useEffect(() => {
    const timers = collapseTimers.current;
    return () => {
      // `forEach`, not `for…of`: this tsconfig targets below ES2015 without
      // downlevelIteration, so iterating a Map directly does not compile.
      timers.forEach((id) => window.clearTimeout(id));
      timers.clear();
    };
  }, []);

  /**
   * While this thread is on screen, the unread store does not count its
   * incoming messages (they are read as they land). Coming back to the tab
   * refreshes presence and anything missed while it was hidden.
   */
  useEffect(() => {
    const mark = () => setViewingThread(document.visibilityState === 'visible' ? userId : null);
    mark();
    const onVisible = () => {
      mark();
      if (document.visibilityState === 'visible') {
        reload();
        void markThreadRead(userId).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    // A dropped connection missed whatever arrived meanwhile.
    const offReconnect = onReconnect(() => {
      reload();
      if (document.visibilityState === 'visible') void markThreadRead(userId).catch(() => {});
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      offReconnect();
      setViewingThread(null);
    };
  }, [userId, reload]);

  // Muting from another tab.
  useEffect(
    () =>
      onSocket('conversation:muted', (p) => {
        if (p.withUserId === userId) setMuted(p.muted);
      }),
    [userId],
  );

  /* --- realtime --------------------------------------------------------- */

  useEffect(() => {
    const offNew = onSocket('message:new', (raw) => {
      const m = raw as ThreadMessage;
      // Only the open thread's traffic; the navbar handles the rest.
      if (m.senderId !== userId && m.receiverId !== userId) return;

      setMessages((prev) => {
        if (!prev) return prev;
        // The socket echoes our own sends back — don't double-render them.
        if (prev.some((x) => x.id === m.id)) return prev;
        /**
         * The echo can beat the send's own response (it does over a real
         * network, never on localhost). Matched by clientId, it takes the
         * place of the bubble still saying "Sending…" rather than landing
         * after the messages queued behind it; deliver() then finds the id
         * already present and only drops the temporary row, which is gone.
         */
        if (m.clientId) {
          const at = prev.findIndex((x) => x.clientId === m.clientId && x.id !== m.id);
          if (at !== -1) return prev.map((x, i) => (i === at ? m : x));
        }
        return [...prev, m];
      });
      setTheyType(false);

      if (m.senderId === userId) void markThreadRead(userId).catch(() => {});
    });

    /**
     * Edits and deletes from the other end, and from my own other tabs.
     *
     * All three reconcile by `messageId` through the pure helpers in
     * `lib/messageEvents.ts`, which return the list unchanged when nothing
     * matched — so an event for a conversation this thread is not showing
     * costs a comparison and no re-render. That also makes the optimistic
     * path safe: the echo of my own edit lands on a row that already says the
     * same thing, and a duplicate is impossible by construction.
     */
    const offEdited = onSocket('message:edited', (p) => {
      setMessages((prev) => (prev ? applyEdited(prev, p) : prev));
    });

    const offDeleted = onSocket('message:deleted', (p) => {
      setMessages((prev) => (prev ? applyDeleted(prev, p) : prev));
    });

    // Mine only — the server never sends this to the other participant. The
    // row is collapsed first and removed after, so it does not vanish out of
    // a reader's peripheral vision.
    const offDeletedForMe = onSocket('message:deletedForMe', (p) => {
      collapseThenRemove(p.messageId);
    });

    /**
     * A whole conversation was cleared — by me on another device, by them
     * retracting their recent half, or by the two of us agreeing to clear it.
     *
     * `withUserId` is the only way to tell whether this thread is the one
     * affected: unlike every event above it there is no message id to match,
     * and the component is addressed by person rather than by conversation.
     */
    const offCleared = onSocket('message:cleared', (p) => {
      if (p.withUserId !== userId) return;
      reload();
    });

    /**
     * A clear-for-both request on this thread was made or withdrawn, or I
     * declined one in another tab. The banner reloads with everything else.
     */
    const offClearChanged = onSocket('clear:changed', (p) => {
      if (p.withUserId !== userId) return;
      reload();
    });

    /**
     * They opened the thread. Marks everything I sent as read.
     *
     * Applied to the whole thread rather than a message list, because that is
     * what the event carries — opening a conversation reads all of it, and the
     * server has already written exactly that. Guarded on `readerId` so a
     * receipt from a different conversation cannot tick this one over.
     *
     * The server only sends this when both sides are opted in, so there is no
     * check here: if it arrives, it is meant.
     */
    const offRead = onSocket('message:read', (p) => {
      if (p.readerId !== userId) return;
      setMessages((prev) =>
        prev ? prev.map((m) => (m.senderId === userId ? m : { ...m, read: true })) : prev,
      );
    });

    const offStart = onSocket('typing:start', (p) => {
      if ((p as { userId: string }).userId === userId) setTheyType(true);
    });
    const offStop = onSocket('typing:stop', (p) => {
      if ((p as { userId: string }).userId === userId) setTheyType(false);
    });

    return () => {
      offNew();
      offEdited();
      offDeleted();
      offDeletedForMe();
      offCleared();
      offClearChanged();
      // Was missing: without it every thread visited in a session left a live
      // `message:read` listener behind, and each one setState'd against a tree
      // that had moved on.
      offRead();
      offStart();
      offStop();
    };
  }, [userId, collapseThenRemove, reload]);

  /* --- scroll ----------------------------------------------------------- */

  /**
   * Follow the conversation only while the reader is already at the bottom.
   *
   * An unconditional scroll-to-bottom is why chat apps snatch the view away
   * mid-sentence when a message lands: the person reading yesterday's history
   * did not ask to be moved.
   */
  useEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages, theyType]);

  const onScroll = useCallback(() => {
    const el = logRef.current;
    if (!el) return;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD;
  }, []);

  // Never leave the other end with a stuck "is typing…".
  useEffect(
    () => () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (typingSent.current) emitSocket('typing:stop', { to: userId });
    },
    [userId],
  );

  /* --- typing ----------------------------------------------------------- */

  const onType = useCallback(
    (value: string) => {
      setDraft(value);

      if (!typingSent.current) {
        emitSocket('typing:start', { to: userId });
        typingSent.current = true;
      }
      if (typingTimer.current) clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => {
        emitSocket('typing:stop', { to: userId });
        typingSent.current = false;
      }, TYPING_IDLE);
    },
    [userId],
  );

  /* --- edit and delete -------------------------------------------------- */

  /** Loads a message into the composer, parking whatever was already typed. */
  const startEdit = useCallback(
    (m: ThreadMessage) => {
      setEditing({ id: m.id, before: draft });
      setDraft(m.text);
      setMenu(null);
    },
    [draft],
  );

  /** Leaves edit mode and puts the displaced draft back exactly as it was. */
  const cancelEdit = useCallback(() => {
    setEditing((cur) => {
      if (cur) setDraft(cur.before);
      return null;
    });
  }, []);

  /**
   * Saves a reword, optimistically.
   *
   * On failure the previous body is restored and the composer is *not*
   * reopened: the user has already seen their text land in the bubble, so
   * dropping them back into edit mode with the same string would read as the
   * edit having half-worked. The toast says what happened instead.
   */
  const submitEdit = useCallback(
    async (id: string, text: string) => {
      const before = messages?.find((m) => m.id === id);
      if (!before) return;

      const at = new Date().toISOString();
      setMessages((prev) => (prev ? applyEdited(prev, { messageId: id, text, editedAt: at }) : prev));
      setEditing(null);
      setDraft('');

      try {
        const saved = await editMessage(id, text);
        // The server's copy wins. An identical edit is answered 200 with
        // `editedAt` untouched, so this is what removes an "edited" label the
        // optimistic write had already painted.
        setMessages((prev) =>
          prev
            ? applyEdited(prev, {
                messageId: id,
                text: saved.text,
                editedAt: saved.editedAt ?? '',
              }).map((m) => (m.id === id ? { ...m, editedAt: saved.editedAt } : m))
            : prev,
        );
      } catch (err) {
        setMessages((prev) =>
          prev
            ? applyEdited(prev, {
                messageId: id,
                text: before.text,
                editedAt: before.editedAt ?? '',
              }).map((m) => (m.id === id ? { ...m, editedAt: before.editedAt } : m))
            : prev,
        );
        toast.bad(err instanceof ApiError ? err.message : "Couldn't edit message");
      }
    },
    [messages, toast],
  );

  /**
   * Deletes, optimistically, and rolls the whole list back on failure.
   *
   * The snapshot is the entire array rather than the one message: a retraction
   * clears several fields at once, and restoring them one by one is a second
   * description of the tombstone that could disagree with `applyDeleted`.
   */
  const removeMessage = useCallback(
    async (m: ThreadMessage, scope: DeleteScope) => {
      const snapshot = messages;
      setMenu(null);

      if (scope === 'me') collapseThenRemove(m.id);
      else {
        setMessages((prev) =>
          prev ? applyDeleted(prev, { messageId: m.id, deletedAt: new Date().toISOString() }) : prev,
        );
      }

      // A retracted message cannot still be being edited.
      setEditing((cur) => (cur?.id === m.id ? null : cur));

      try {
        await deleteMessage(m.id, scope);
      } catch (err) {
        // Call the timer off *before* restoring, or a fast failure gets the
        // list back and then loses the row again when the timer fires.
        cancelCollapse(m.id);
        if (snapshot) setMessages(snapshot);
        toast.bad(err instanceof ApiError ? err.message : "Couldn't delete message");
      }
    },
    [messages, collapseThenRemove, cancelCollapse, toast],
  );

  /**
   * Clears the whole conversation, one way or the other.
   *
   * Not optimistic, unlike every other write on this screen. A single delete
   * can be rolled back from a snapshot because it is one row; a clear touches
   * an unknown number of them under rules — sender, window, tombstone or
   * removal — that only the server has fully applied. Guessing at the outcome
   * and then correcting it would flash a wrong thread at exactly the moment
   * the user is watching to see what their irreversible action did.
   *
   * The counts are reported rather than swallowed. "Delete my recent messages"
   * routinely leaves some behind, and a silent partial looks like a bug or, far
   * worse, like the older ones were deleted when they were not.
   */
  const clearAll = useCallback(
    async (scope: DeleteScope) => {
      if (clearing) return;
      setClearing(true);
      try {
        const { retracted, skippedTooOld } = await clearConversation(userId, scope);
        setThreadMenu(null);
        // The socket echo will reload this tab too, but not reliably first and
        // not at all when the connection is down.
        reload();
        setEditing(null);

        if (scope === 'me') {
          toast.ok('Chat cleared for you');
        } else if (retracted === 0) {
          toast.ok(
            skippedTooOld > 0
              ? `Nothing deleted — your ${skippedTooOld === 1 ? 'message is' : `${skippedTooOld} messages are`} past the ${Math.round(DELETE_WINDOW_MS / 3_600_000)}-hour window`
              : 'You had nothing to delete here',
          );
        } else {
          const deleted = `${retracted} ${retracted === 1 ? 'message' : 'messages'} deleted`;
          toast.ok(
            skippedTooOld > 0
              ? `${deleted}, ${skippedTooOld} too old`
              : deleted,
          );
        }
      } catch (err) {
        toast.bad(err instanceof ApiError ? err.message : "Couldn't clear this chat");
      } finally {
        setClearing(false);
      }
    },
    [clearing, userId, reload, toast],
  );

  /**
   * Clearing for both of you: ask, withdraw, agree, keep.
   *
   * None is optimistic. Each reaches another person's account or waits on
   * their answer, so the screen shows what the server says and nothing ahead
   * of it — on failure too, where a reload is what corrects a banner the
   * other person has already acted on (a 409 means exactly that).
   */
  const askClearForBoth = useCallback(async () => {
    if (clearing) return;
    setClearing(true);
    try {
      setClearRequest(await requestClearForBoth(userId));
      setThreadMenu(null);
      toast.ok(`Asked ${other?.displayName ?? 'them'} to clear this chat`);
    } catch (err) {
      toast.bad(err instanceof ApiError ? err.message : "Couldn't send that request");
      reload();
    } finally {
      setClearing(false);
    }
  }, [clearing, userId, other?.displayName, reload, toast]);

  const acceptClear = useCallback(async () => {
    if (clearing || !clearRequest) return;
    setClearing(true);
    try {
      await acceptClearForBoth(userId, clearRequest.id);
      setThreadMenu(null);
      setEditing(null);
      toast.ok('Chat cleared for both of you');
    } catch (err) {
      toast.bad(err instanceof ApiError ? err.message : "Couldn't clear this chat");
    } finally {
      setClearing(false);
      reload();
    }
  }, [clearing, clearRequest, userId, reload, toast]);

  const declineClear = useCallback(async () => {
    if (clearing || !clearRequest) return;
    setClearing(true);
    try {
      await declineClearForBoth(userId, clearRequest.id);
      setClearRequest(null);
    } catch (err) {
      toast.bad(err instanceof ApiError ? err.message : "Couldn't answer that request");
      reload();
    } finally {
      setClearing(false);
    }
  }, [clearing, clearRequest, userId, reload, toast]);

  const cancelClear = useCallback(async () => {
    if (clearing) return;
    setClearing(true);
    try {
      await cancelClearForBoth(userId);
      setClearRequest(null);
    } catch (err) {
      toast.bad(err instanceof ApiError ? err.message : "Couldn't withdraw that request");
      reload();
    } finally {
      setClearing(false);
    }
  }, [clearing, userId, reload, toast]);

  // A confirm for a request that has since been withdrawn has nothing left to
  // confirm; close it rather than leave a dead "Clear for both" on screen.
  useEffect(() => {
    if (!clearRequest) setThreadMenu((cur) => (cur?.stage === 'accept' ? null : cur));
  }, [clearRequest]);

  /* --- sending ---------------------------------------------------------- */

  /** Appends whatever the server saved, unless the socket echo beat us to it. */
  const absorb = useCallback((saved: ThreadMessage) => {
    setMessages((prev) => {
      if (!prev) return [saved];
      return prev.some((x) => x.id === saved.id) ? prev : [...prev, saved];
    });
  }, []);

  /**
   * Sends text optimistically.
   *
   * The bubble appears immediately with a temporary id and is swapped for the
   * server's copy on success. On failure it stays exactly where it is, marked
   * failed — the message the user wrote is not thrown away because a request
   * did not land.
   */
  const deliver = useCallback(
    async (text: string, tempId: string, clientId: string) => {
      try {
        // The same clientId on every attempt: a retry after a lost response
        // gets the stored message back, never a second copy.
        const saved = await sendMessage(userId, text, clientId);
        setHasConversation(true);
        setMessages((prev) =>
          (prev ?? []).some((x) => x.id === saved.id)
            ? (prev ?? []).filter((x) => x.id !== tempId)
            : (prev ?? []).map((x) => (x.id === tempId ? saved : x)),
        );
      } catch (err) {
        setMessages((prev) =>
          (prev ?? []).map((x) => (x.id === tempId ? { ...x, sendState: 'failed' as const } : x)),
        );
        /**
         * Every failure says something.
         *
         * This used to toast on 403 alone, so a 404 — the other account gone —
         * a 422, a 429 or a 500 all produced a bare "Not sent · Retry" with no
         * reason anywhere on screen, and Retry hit the same wall each time.
         * The photo and voice paths already reported everything; text was the
         * odd one out. `ApiError.message` is the server's own sentence, which
         * is more useful than any wording invented here.
         */
        toast.bad(
          err instanceof ApiError || err instanceof Error ? err.message : 'Message not sent',
        );
      }
    },
    [userId, toast],
  );

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;

    /**
     * In edit mode the same key and the same button save a reword instead of
     * sending. One entry point rather than two, because the composer has one
     * primary action at any moment and the mode decides what it is — a second
     * handler would mean two places that could disagree about which is live.
     */
    if (editing) {
      await submitEdit(editing.id, text);
      return;
    }

    setDraft('');
    stick.current = true;

    if (typingSent.current) {
      emitSocket('typing:stop', { to: userId });
      typingSent.current = false;
    }

    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const clientId = newClientId();
    setMessages((prev) => [
      ...(prev ?? []),
      {
        id: tempId,
        conversationId: '',
        senderId: me?.id ?? '',
        receiverId: userId,
        kind: 'text',
        text,
        mediaUrl: null,
        mediaDuration: null,
        mediaWidth: null,
        mediaHeight: null,
        read: false,
        // An unsent bubble has never been edited or retracted. Spelled out
        // rather than left off so the optimistic row is the same shape as the
        // server's copy that replaces it — a partial one would make every
        // renderer guard against undefined on fields that are never absent.
        editedAt: null,
        deletedForEveryone: false,
        deletedAt: null,
        deletedBy: null,
        createdAt: new Date().toISOString(),
        sendState: 'sending',
        clientId,
      },
    ]);

    // Queued, not awaited: the composer is free for the next message at once,
    // and the queue keeps them in the order they were typed.
    sendQueue.current = sendQueue.current.then(() => deliver(text, tempId, clientId));
  }

  /** Re-sends a failed bubble in place, reusing its slot rather than adding one. */
  const retry = useCallback(
    (m: ThreadMessage) => {
      setMessages((prev) =>
        (prev ?? []).map((x) => (x.id === m.id ? { ...x, sendState: 'sending' as const } : x)),
      );
      const clientId = m.clientId ?? newClientId();
      sendQueue.current = sendQueue.current.then(() => deliver(m.text, m.id, clientId));
    },
    [deliver],
  );

  async function onPickPhoto(file: File | undefined) {
    if (!file || attaching) return;
    setAttaching(true);
    stick.current = true;
    try {
      absorb(await sendPhoto(userId, file));
    } catch (err) {
      toast.bad(err instanceof ApiError || err instanceof Error ? err.message : 'Photo not sent');
    } finally {
      setAttaching(false);
    }
  }

  /**
   * A finished clip goes to the preview, not straight out. Shared by the two
   * ways recording ends — the user pressing stop, and the recorder hitting its
   * two-minute ceiling — so a clip that ran the full duration is kept rather
   * than silently dropped.
   */
  const holdClip = useCallback(
    (clip: Blob | null, heard: boolean) => {
      if (!clip || clip.size === 0) return;
      setPendingClip((prev) => {
        if (prev) URL.revokeObjectURL(prev.url);
        return {
          blob: clip,
          url: URL.createObjectURL(clip),
          seconds: lastSecondsRef.current,
          clientId: `vn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`,
          heard,
          error: null,
        };
      });
    },
    [],
  );

  useEffect(() => {
    sendClipRef.current = (clip) => holdClip(clip, recorder.wasHeard());
  }, [holdClip, recorder]);

  // The preview's object URL goes with the thread.
  const pendingUrl = pendingClip?.url;
  useEffect(() => () => { if (pendingUrl) URL.revokeObjectURL(pendingUrl); }, [pendingUrl]);

  /**
   * Sends the previewed clip. On failure the recording stays, with the reason,
   * for another try under the same `clientId` — so a send whose response was
   * lost cannot become two messages when it is retried.
   */
  const sendPendingClip = useCallback(async () => {
    const clip = pendingClip;
    if (!clip || attaching) return;
    setAttaching(true);
    stick.current = true;
    try {
      absorb(await sendVoiceNote(userId, clip.blob, clip.clientId));
      setPendingClip((cur) => (cur?.clientId === clip.clientId ? null : cur));
    } catch (err) {
      const reason =
        err instanceof ApiError || err instanceof Error ? err.message : 'Voice message not sent.';
      setPendingClip((cur) =>
        cur?.clientId === clip.clientId ? { ...cur, error: /[.!?]$/.test(reason) ? reason : `${reason}.` } : cur,
      );
    } finally {
      setAttaching(false);
    }
  }, [absorb, attaching, pendingClip, userId]);

  function discardPendingClip() {
    setPendingClip(null);
  }

  /** Starts recording, or ends the one in progress and shows it for checking. */
  async function onVoiceNote() {
    if (recorder.recording) {
      const clip = await recorder.stop();
      holdClip(clip, recorder.wasHeard());
      return;
    }

    if (attaching || pendingClip) return;
    const started = await recorder.start();
    if (!started.ok) toast.bad(micMessage(started.reason));
  }

  async function toggleFollow() {
    if (!other) return;
    const next = !following;
    setFollowing(next);
    try {
      if (next) await api.post(`/api/users/${other.id}/follow`);
      else await api.del(`/api/users/${other.id}/follow`);
    } catch {
      setFollowing(!next);
      toast.bad('Could not update follow');
    }
  }

  const groups = useMemo(() => groupMessages(messages ?? [], me?.id), [messages, me?.id]);
  const profileHref = other ? `/profile/${other.username}` : undefined;

  /**
   * Which bubble, if any, carries the "Seen" mark.
   *
   * The last message I sent **in the whole thread**, and only when it has
   * actually been read. Null when receipts are off for this pair — the client
   * renders nothing at all rather than a disabled indicator, because a visibly
   * greyed-out tick still discloses that the other person has receipts off.
   *
   * A tombstone is skipped: a retracted message has no content left to have
   * been seen, and marking one "Seen" reads as a claim about something that is
   * no longer there.
   */
  const status = useMemo(() => {
    if (!messages?.length || !me?.id) return null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.senderId !== me.id || m.deletedForEveryone) continue;
      // Sending → Sent (the server has it) → Seen (only with receipts on for
      // both). A failed send says so under its group, with Retry.
      if (m.sendState === 'sending') return { id: m.id, label: 'Sending…' };
      if (m.sendState === 'failed') return null;
      return { id: m.id, label: receipts && m.read ? 'Seen' : 'Sent' };
    }
    return null;
  }, [receipts, messages, me?.id]);

  const presenceLine = blockedByMe ? null : presenceText(presence);

  async function toggleMute() {
    const next = !muted;
    setMuted(next);
    setThreadMenu(null);
    try {
      await setConversationMuted(userId, next);
      toast.ok(next ? 'Conversation muted' : 'Conversation unmuted');
    } catch (err) {
      setMuted(!next);
      toast.bad(err instanceof Error ? err.message : 'Could not change that setting');
    }
  }

  async function block() {
    setThreadMenu(null);
    try {
      await blockUser(userId);
      setBlockedByMe(true);
      setCanMessage(false);
      setFollowing(false);
      toast.ok(`${other?.displayName ?? 'They'} can no longer message you`);
    } catch (err) {
      toast.bad(err instanceof Error ? err.message : 'Could not block');
    }
  }

  async function unblock() {
    setThreadMenu(null);
    try {
      await unblockUser(userId);
      setBlockedByMe(false);
      toast.ok(`Unblocked ${other?.displayName ?? 'them'}`);
      reload();
    } catch (err) {
      toast.bad(err instanceof Error ? err.message : 'Could not unblock');
    }
  }

  return (
    <div className="msg-thread">
      {/* Sibling of the scroll container, not inside it. */}
      <div className="thread-head">
        {/* Back only matters on phones, where the inbox is a separate screen. */}
        <Link href="/messages" className="chat-icon" aria-label="Back to conversations">
          <ArrowLeft />
        </Link>

        <Avatar src={other?.profilePhoto} name={other?.displayName} href={profileHref} />

        <div className="thread-id">
          <Link href={profileHref ?? '#'} className="thread-name">
            {other?.displayName ?? 'Conversation'}
          </Link>
          {/*
            Presence, after their "Last seen" setting (applied by the server).
            Nothing at all when they chose Hidden, or across a block.
          */}
          {presenceLine && <span className="thread-presence">{presenceLine}</span>}
        </div>

        {muted && <BellOff className="thread-muted" aria-label="Muted" />}

        {other && !other.isMe && !blockedByMe && (
          <button
            type="button"
            className={`btn-ghost${following ? ' on' : ''}`}
            onClick={() => void toggleFollow()}
          >
            {following ? 'Following' : 'Follow'}
          </button>
        )}

        {/*
          Anchored to the button rather than the pointer: unlike a bubble's
          menu this one has a fixed home in the chrome, and opening it under
          the cursor would put it in a different place each time.
        */}
        <button
          type="button"
          className="chat-icon"
          aria-label="Conversation actions"
          aria-haspopup="menu"
          aria-expanded={threadMenu !== null}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setThreadMenu((cur) =>
              cur ? null : { at: { x: r.right - 200, y: r.bottom + 6 }, stage: 'menu' },
            );
          }}
        >
          <MoreHorizontal />
        </button>
      </div>

      {/*
        A pending request, pinned under the header rather than scrolled away
        with the log: it is waiting on an answer. "Clear for both" does not
        clear — it opens the confirm, which is the only guard on a wipe that
        cannot be undone.
      */}
      {clearRequest && !loadError && (
        <div className="clear-banner" role="status">
          {clearRequest.requestedByMe ? (
            <>
              <p className="clear-banner-line">
                You asked {other?.displayName ?? 'them'} to clear this chat for both of you
              </p>
              <div className="clear-banner-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={clearing}
                  onClick={() => void cancelClear()}
                >
                  Cancel request
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="clear-banner-line">
                {other?.displayName ?? 'They'} asked to clear this chat for both of you
              </p>
              <div className="clear-banner-actions">
                <button
                  type="button"
                  className="btn-ghost on"
                  disabled={clearing}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setThreadMenu({ at: { x: r.right - 200, y: r.bottom + 6 }, stage: 'accept' });
                  }}
                >
                  Clear for both
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={clearing}
                  onClick={() => void declineClear()}
                >
                  Keep
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="thread-log" ref={logRef} onScroll={onScroll}>
        {messages === null ? (
          <ThreadSkeleton />
        ) : (
          <div className="thread-inner">
            {/* One line for both people, not a tombstone per message. */}
            {clearedAt && (
              <div className="thread-notice" role="note">
                <span>
                  You and {other?.displayName ?? 'the other person'} cleared this chat ·{' '}
                  {noticeDate(clearedAt)}
                </span>
              </div>
            )}

            {messages.length === 0 && (
              <div className="thread-empty">
                <Avatar
                  src={other?.profilePhoto}
                  name={other?.displayName}
                  size="lg"
                  href={profileHref}
                />
                <div className="thread-empty-name">
                  {other?.displayName ?? (loadError ? 'Unavailable' : 'This person')}
                </div>
                {/* An unopenable thread is not an empty one waiting for a first
                    message, and inviting one here is how a dead conversation
                    got a composer in the first place. */}
                <p className="thread-empty-line">
                  {loadError ?? 'Send a message to start the conversation.'}
                </p>
              </div>
            )}

            {groups.map((g) => (
              <MessageGroup
                key={g.id}
                group={g}
                otherName={other?.displayName}
                otherPhoto={other?.profilePhoto}
                otherHref={profileHref}
                collapsing={collapsing}
                /**
                 * The id of the last message I sent in the whole thread, or
                 * null when receipts are off for this pair.
                 *
                 * Computed here rather than per group because "last in the
                 * thread" is not something a group can know — each one only
                 * sees its own messages, and every group would mark its own
                 * final bubble. One indicator, at the bottom, the way every
                 * messenger does it.
                 */
                status={status}
                onRetry={retry}
                onOpenMenu={(m, at) => setMenu({ m, at })}
              />
            ))}

            {theyType && (
              <div className="typing-line">{other?.displayName ?? 'They'} is typing…</div>
            )}
          </div>
        )}
      </div>

      {loadError ? (
        /* Not the same as "not mutual": there is no conversation to add to. */
        <div className="chat-composer">
          <div className="chat-composer-inner">
            <p className="chat-locked">{loadError}</p>
          </div>
        </div>
      ) : !canMessage ? (
        /* History above stays readable — only the ability to add to it stops. */
        <div className="chat-composer">
          <div className="chat-composer-inner">
            <p className="chat-locked">
              {blockedByMe
                ? `You blocked ${other?.displayName ?? 'this person'}. Unblock them from the ⋯ menu to message again.`
                : `You and ${other?.displayName ?? 'this person'} need to follow each other before you can message.`}
            </p>
          </div>
        </div>
      ) : (
        <Composer
          draft={draft}
          onDraft={onType}
          onSend={() => void send()}
          onPickPhoto={(f) => void onPickPhoto(f)}
          onVoiceNote={() => void onVoiceNote()}
          recorder={recorder}
          sending={sending}
          attaching={attaching}
          editing={editing !== null}
          onCancelEdit={cancelEdit}
          pendingClip={pendingClip}
          onSendClip={() => void sendPendingClip()}
          onDiscardClip={discardPendingClip}
        />
      )}

      {/*
        Rendered here rather than inside the row so exactly one can be open at
        a time — a menu owned by each bubble would let a second open behind the
        first on a fast right-click.
      */}
      {menu && (
        <MessageMenu
          message={menu.m}
          myId={me?.id ?? null}
          anchor={menu.at}
          onEdit={() => startEdit(menu.m)}
          onDelete={(scope) => void removeMessage(menu.m, scope)}
          onClose={() => setMenu(null)}
        />
      )}

      {threadMenu && (
        <ThreadMenu
          otherName={other?.displayName}
          anchor={threadMenu.at}
          initialStage={threadMenu.stage}
          busy={clearing}
          canAskBoth={!clearRequest && !loadError && messages !== null}
          canMute={hasConversation && !loadError}
          muted={muted}
          canBlock={Boolean(other && !other.isMe) && !loadError}
          blockedByMe={blockedByMe}
          onToggleMute={() => void toggleMute()}
          onBlock={() => void block()}
          onUnblock={() => void unblock()}
          onClear={(scope) => void clearAll(scope)}
          onAskBoth={() => void askClearForBoth()}
          onAcceptBoth={() => void acceptClear()}
          onClose={() => setThreadMenu(null)}
        />
      )}
    </div>
  );
}
