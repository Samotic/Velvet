'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { Bell, Bookmark, Logout, MessageIcon, Profile, Search, Settings, Sparkle } from '@/components/icons';
import { Avatar } from '@/components/ui/Avatar';
import { api } from '@/lib/api';
import { onNotificationsChange } from '@/lib/notifications';
import { onSocket } from '@/lib/socket';

const isAt = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/**
 * The v2 top bar: wordmark left, search centred, Advisor / Messages / Profile
 * right. Below 860px it wraps to two rows (wordmark and icons, then a
 * full-width search) and the labels collapse to icons with aria-labels.
 *
 * Notifications keep a bell here: follow requests are tasks that arrive there,
 * and dropping the only route to them would strand them.
 *
 * Counts follow TopNav exactly: loaded once, bumped by socket pushes, and
 * recounted whenever another screen resolves a notification.
 */
export function V2Nav() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAuthenticated, logout } = useAuth();

  const [q, setQ] = useState('');
  const [unreadMsgs, setUnreadMsgs] = useState(0);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const loadCounts = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const [n, m] = await Promise.all([
        api.get<{ unread: number }>('/api/notifications?limit=1'),
        api.get<{ unread: number }>('/api/messages/unread-count'),
      ]);
      setUnreadNotifs(n.unread);
      setUnreadMsgs(m.unread);
    } catch {
      // A quiet nav beats an error banner for a background count.
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const offNotif = onSocket('notification:new', () => setUnreadNotifs((n) => n + 1));
    const offMsg = onSocket('message:new', () => {
      if (!pathname.startsWith('/messages')) setUnreadMsgs((n) => n + 1);
    });
    const offChange = onNotificationsChange(() => void loadCounts());
    return () => {
      offNotif();
      offMsg();
      offChange();
    };
  }, [isAuthenticated, pathname, loadCounts]);

  useEffect(() => {
    if (pathname.startsWith('/messages')) setUnreadMsgs(0);
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    router.push(term ? `/search?q=${encodeURIComponent(term)}` : '/search');
  };

  const current = (href: string) => (isAt(pathname, href) ? ('page' as const) : undefined);
  const profileHref = user?.username ? `/profile/${user.username}` : '/profile';

  return (
    <header className="v2-nav">
      <nav className="v2-nav-inner" aria-label="Main">
        <Link href="/" className="v2-brand" aria-label="Velvet home">
          VEL<span>VET</span>
        </Link>

        <form className="v2-search" role="search" onSubmit={submit}>
          <Search />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search films, series, games and people"
            aria-label="Search"
          />
        </form>

        <div className="v2-nav-links">
          <Link href="/ai" className="v2-nav-link" aria-current={current('/ai')} aria-label="Advisor">
            <Sparkle />
            <span className="v2-nav-label">Advisor</span>
          </Link>
          <Link
            href="/messages"
            className="v2-nav-link"
            aria-current={current('/messages')}
            aria-label={unreadMsgs ? `Messages, ${unreadMsgs} unread` : 'Messages'}
          >
            <MessageIcon />
            <span className="v2-nav-label">Messages</span>
            {unreadMsgs > 0 && <span className="v2-badge">{unreadMsgs > 99 ? '99+' : unreadMsgs}</span>}
          </Link>
          <Link
            href="/notifications"
            className="v2-nav-link"
            aria-current={current('/notifications')}
            aria-label={unreadNotifs ? `Notifications, ${unreadNotifs} unread` : 'Notifications'}
          >
            <Bell />
            {unreadNotifs > 0 && <span className="v2-badge">{unreadNotifs > 99 ? '99+' : unreadNotifs}</span>}
          </Link>

          <div className="v2-menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="v2-nav-link v2-avatar-btn"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Profile menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Avatar src={user?.profilePhoto} name={user?.displayName ?? user?.username} size="xs" />
              <span className="v2-nav-label">Profile</span>
            </button>
            {menuOpen && (
              <div className="v2-menu" role="menu">
                <Link href={profileHref} role="menuitem">
                  <Profile /> Your profile
                </Link>
                <Link href="/watchlist" role="menuitem">
                  <Bookmark /> Watchlist
                </Link>
                <Link href="/settings" role="menuitem">
                  <Settings /> Settings
                </Link>
                <button type="button" role="menuitem" onClick={() => void logout()}>
                  <Logout /> Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </nav>
    </header>
  );
}
