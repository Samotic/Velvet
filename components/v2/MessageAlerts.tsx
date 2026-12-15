'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { Close } from '@/components/icons';
import { Avatar } from '@/components/ui/Avatar';
import { previewLabel } from '@/lib/messages';
import { onSocket } from '@/lib/socket';

/** Long enough to read a line and decide; short enough not to pile up. */
const SHOW_MS = 6000;
/** One card per person, three at most: a burst from one chat is one alert. */
const MAX = 3;

interface Alert {
  id: string;
  fromId: string;
  name: string;
  photo: string | null;
  text: string;
}

/**
 * The in-app pop-up for a new message while Velvet is open.
 *
 * Shown for any incoming message the server did not mark `muted` (the
 * recipient muted that conversation or all messages), except in the
 * conversation already on screen, where the message simply appears in place.
 * Clicking it opens the conversation. Bottom-right on desktop, under the header
 * on phones, so it never covers the composer.
 */
export function MessageAlerts() {
  const { user } = useAuth();
  const pathname = usePathname();
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const timers = useRef(new Map<string, number>());
  const where = useRef(pathname);
  where.current = pathname;

  const dismiss = useCallback((fromId: string) => {
    setAlerts((prev) => prev.filter((a) => a.fromId !== fromId));
    const t = timers.current.get(fromId);
    if (t) window.clearTimeout(t);
    timers.current.delete(fromId);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    const me = user.id;
    return onSocket('message:new', (raw) => {
      const m = raw as {
        id: string;
        senderId: string;
        receiverId: string;
        kind?: string;
        text?: string;
        muted?: boolean;
        from?: { id: string; displayName: string; profilePhoto: string | null } | null;
      };
      if (m.receiverId !== me || m.muted || !m.from) return;
      if (where.current === `/messages/${m.senderId}`) return;

      const alert: Alert = {
        id: m.id,
        fromId: m.senderId,
        name: m.from.displayName,
        photo: m.from.profilePhoto,
        text: previewLabel(m.kind, m.text),
      };
      setAlerts((prev) => [alert, ...prev.filter((a) => a.fromId !== m.senderId)].slice(0, MAX));
      const old = timers.current.get(m.senderId);
      if (old) window.clearTimeout(old);
      timers.current.set(
        m.senderId,
        window.setTimeout(() => dismiss(m.senderId), SHOW_MS),
      );
    });
  }, [user?.id, dismiss]);

  // Opening the conversation by any route clears its card.
  useEffect(() => {
    const m = pathname.match(/^\/messages\/([^/]+)/);
    if (m) dismiss(m[1]);
  }, [pathname, dismiss]);

  useEffect(() => {
    const t = timers.current;
    return () => t.forEach((id) => window.clearTimeout(id));
  }, []);

  if (!alerts.length) return null;
  return (
    <div className="v2-msg-alerts" role="region" aria-label="New messages" aria-live="polite">
      {alerts.map((a) => (
        <div className="v2-msg-alert" key={a.id}>
          <Link href={`/messages/${a.fromId}`} className="v2-msg-alert-link" onClick={() => dismiss(a.fromId)}>
            <Avatar src={a.photo} name={a.name} size="sm" />
            <span className="v2-msg-alert-body">
              <span className="v2-msg-alert-name">{a.name}</span>
              <span className="v2-msg-alert-text">{a.text}</span>
            </span>
          </Link>
          <button
            type="button"
            className="v2-msg-alert-close"
            aria-label={`Dismiss message from ${a.name}`}
            onClick={() => dismiss(a.fromId)}
          >
            <Close />
          </button>
        </div>
      ))}
    </div>
  );
}
