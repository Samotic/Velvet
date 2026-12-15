'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import { Avatar } from '@/components/ui/Avatar';
import { RowsSkeleton } from '@/components/ui/States';
import { useAuth } from '@/components/auth/AuthProvider';
import { BellOff, Search as SearchIcon } from '@/components/icons';
import { timeAgo } from '@/lib/format';
import { applyPreview, sortConversations } from '@/lib/messageEvents';
import { getConversations, previewLabel } from '@/lib/messages';
import { useUnread } from '@/lib/v2/unread';
import type { Conversation } from '@/lib/contentTypes';
import { onReconnect, onSocket } from '@/lib/socket';

/**
 * The conversations column.
 *
 * Refreshes on every incoming message so previews, ordering and unread dots
 * stay correct while the user is looking at another thread.
 */
export function Inbox({ activeUserId }: { activeUserId?: string }) {
  const { user: me } = useAuth();
  // Live per-row counts. Until the store's first load lands, each row's own
  // count from the list stands in.
  const unread = useUnread(me?.id);
  const countFor = (c: Conversation) => (unread.ready ? unread.byUser[c.user.id] ?? 0 : c.unread);
  const [items, setItems] = useState<Conversation[] | null>(null);
  const [q, setQ] = useState('');

  const load = useCallback((signal?: AbortSignal) => {
    getConversations(signal)
      .then(setItems)
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setItems([]);
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  /**
   * A new message moves its row to the top with the new preview, in place.
   * Reloading the whole list for every message cost a full request (~0.9s on
   * production) each time. Only a first message, which has no row yet, still
   * reloads.
   */
  useEffect(
    () =>
      onSocket('message:new', (raw) => {
        const m = raw as {
          conversationId: string;
          senderId: string;
          kind?: string;
          text?: string;
          createdAt: string;
        };
        setItems((prev) => {
          if (!prev) return prev;
          if (!prev.some((c) => c.id === m.conversationId)) {
            load();
            return prev;
          }
          return sortConversations(
            prev.map((c) =>
              c.id === m.conversationId
                ? {
                    ...c,
                    lastMessage: previewLabel(m.kind, m.text),
                    lastMessageAt: m.createdAt,
                    lastFromMe: m.senderId !== c.user.id,
                  }
                : c,
            ),
          );
        });
      }),
    [load],
  );

  useEffect(
    () =>
      onSocket('conversation:muted', (p) =>
        setItems((prev) => prev && prev.map((c) => (c.user.id === p.withUserId ? { ...c, muted: p.muted } : c))),
      ),
    [],
  );

  /**
   * Edits and deletes patch the affected row in place rather than refetching.
   *
   * The three events already carry this viewer's own preview — computed
   * server-side, because once a message can be hidden for one participant the
   * row has two different correct answers. Applying the payload is therefore
   * both cheaper than a reload *and* the only way to get "You: " right: after
   * a delete the row may belong to a different message by a different person,
   * which nothing on this client can work out for itself.
   *
   * Re-sorted after every patch because `previewAt` can move **backwards** —
   * hiding a message uncovers an older one — so the existing order is not
   * safe to assume.
   */
  useEffect(() => {
    const patch = (p: Parameters<typeof applyPreview>[1]) =>
      setItems((prev) => (prev ? sortConversations(applyPreview(prev, p)) : prev));

    const offEdited = onSocket('message:edited', patch);
    const offDeleted = onSocket('message:deleted', patch);
    const offForMe = onSocket('message:deletedForMe', patch);

    return () => {
      offEdited();
      offDeleted();
      offForMe();
    };
  }, []);

  /**
   * A conversation-level clear refetches instead of patching.
   *
   * The exception to the rule above, and for a reason the other three don't
   * have: clearing moves the **unread count** as well as the preview — to zero
   * for me, and down by however many of my messages were still unread for
   * them — and the payload carries only a preview. Patching would leave a dot
   * on a row whose messages are all gone. It is also a rare, deliberate action,
   * so one extra request costs nothing worth saving.
   */
  useEffect(() => onSocket('message:cleared', () => load()), [load]);
  // Rows that changed while the connection was down were never pushed here.
  useEffect(() => onReconnect(() => load()), [load]);

  const filtered = (items ?? []).filter((c) => {
    const term = q.trim().toLowerCase();
    if (!term) return true;
    return (
      c.user.displayName.toLowerCase().includes(term) ||
      c.user.username.toLowerCase().includes(term)
    );
  });

  return (
    <div className="msg-list">
      <div className="msg-list-head">
        {/* `--search-top` nudges the icon to match this field's shorter height. */}
        <div
          className="search-wrap"
          style={{ paddingBottom: 0, ['--search-top' as string]: '21px' }}
        >
          <SearchIcon className="search-icon" />
          <input
            className="search-field"
            style={{ padding: '12px 16px 12px 44px', fontSize: 14 }}
            placeholder="Search people…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search conversations"
          />
        </div>
      </div>

      <div className="msg-list-scroll">
        {items === null ? (
          <div style={{ padding: 16 }}>
            <RowsSkeleton count={6} height={58} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="msg-list-empty">
            {q ? 'No matches.' : 'No conversations yet.'}
          </div>
        ) : (
          filtered.map((c) => {
            const n = countFor(c);
            return (
            <Link
              key={c.id}
              href={`/messages/${c.user.id}`}
              className={`conv${c.user.id === activeUserId ? ' active' : ''}${
                n > 0 ? ' unread' : ''
              }${c.muted ? ' muted' : ''}`}
              aria-label={`${c.user.displayName}${n > 0 ? `, ${n} unread` : ''}${c.muted ? ', muted' : ''}`}
            >
              <Avatar src={c.user.profilePhoto} name={c.user.displayName} />
              <div className="conv-body">
                <div className="conv-top">
                  <span className="conv-name">
                    {c.user.displayName}
                    {c.muted && <BellOff className="conv-muted" aria-hidden />}
                  </span>
                  <span className="conv-time">{timeAgo(c.lastMessageAt)}</span>
                </div>
                <div className="conv-preview">
                  {c.lastFromMe && 'You: '}
                  {c.lastMessage || 'Say hello'}
                </div>
              </div>
              {n > 0 && (
                <span className="conv-count" aria-hidden>
                  {n > 99 ? '99+' : n}
                </span>
              )}
            </Link>
            );
          })
        )}
      </div>
    </div>
  );
}
