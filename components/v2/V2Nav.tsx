'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { Bell, Bookmark, ChevronRight, Logout, Moon, Profile, Settings, Sun } from '@/components/icons';
import { ThemeConfirm } from '@/components/v2/ThemeConfirm';
import { Avatar } from '@/components/ui/Avatar';
import { api } from '@/lib/api';
import { onNotificationsChange } from '@/lib/notifications';
import { onSocket } from '@/lib/socket';
import { setTheme, useTheme, type Theme } from '@/lib/theme';

const isAt = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The four places the header names, in the reference's order. Discover is
 *  the search screen: filtering and catalogue search live there, not on Home. */
const SECTIONS = [
  { href: '/', label: 'Home' },
  { href: '/search', label: 'Discover' },
  { href: '/ai', label: 'AI Advisor' },
  { href: '/messages', label: 'Messages' },
];

/**
 * The v2 header: a slim brown-charcoal bar with the wordmark, the four
 * sections (an underline marks the current one), then notifications, the
 * watchlist and the account menu. The header icon is the one Watchlist entry,
 * so the menu does not repeat it.
 *
 * Below 900px the four sections hide and the existing bottom navigation
 * (BottomNav) takes over, so a phone keeps the navigation it always had.
 *
 * Notifications keep a bell here: follow requests are tasks that arrive there,
 * and dropping the only route to them would strand them.
 *
 * Counts follow TopNav exactly: loaded once, bumped by socket pushes, and
 * recounted whenever another screen resolves a notification.
 */
export function V2Nav() {
  const pathname = usePathname();
  const { user, isAuthenticated, logout } = useAuth();

  const [unreadMsgs, setUnreadMsgs] = useState(0);
  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const theme = useTheme();
  /** The mode waiting on "Yes, switch". Owned here, not by the menu, so it
   *  outlives the menu closing behind it. */
  const [askTheme, setAskTheme] = useState<Theme | null>(null);
  const accountBtn = useRef<HTMLButtonElement>(null);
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

  const current = (href: string) =>
    (href === '/' ? pathname === '/' : isAt(pathname, href)) ? ('page' as const) : undefined;
  const profileHref = user?.username ? `/profile/${user.username}` : '/profile';

  return (
    <header className="v2-nav">
      <nav className="v2-nav-inner" aria-label="Main">
        <Link href="/" className="v2-brand" aria-label="Velvet, home">
          {/* The mark is the word's V: square + "elvet" reads "Velvet". The link's
              label carries the full name, so screen readers never hear "elvet". */}
          <img className="v2-brand-mark" src="/brand/velvet-mark.png" alt="" width={32} height={32} />
          <span className="v2-brand-word" aria-hidden="true">elvet</span>
        </Link>

        <div className="v2-nav-links">
          {SECTIONS.map((s) => (
            <Link key={s.href} href={s.href} className="v2-nav-link" aria-current={current(s.href)}>
              {s.label}
              {s.href === '/messages' && unreadMsgs > 0 && (
                <span className="v2-badge" aria-label={`${unreadMsgs} unread`}>
                  {unreadMsgs > 99 ? '99+' : unreadMsgs}
                </span>
              )}
            </Link>
          ))}
        </div>

        <div className="v2-nav-tools">
          <Link
            href="/notifications"
            className="v2-icon-btn"
            aria-current={current('/notifications')}
            aria-label={unreadNotifs ? `Notifications, ${unreadNotifs} unread` : 'Notifications'}
          >
            <Bell />
            {unreadNotifs > 0 && (
              <span className="v2-badge" aria-hidden>
                {unreadNotifs > 99 ? '99+' : unreadNotifs}
              </span>
            )}
          </Link>
          <Link href="/watchlist" className="v2-icon-btn" aria-current={current('/watchlist')} aria-label="Watchlist" title="Watchlist">
            <Bookmark />
          </Link>

          <div className="v2-menu-wrap" ref={menuRef}>
            <button
              ref={accountBtn}
              type="button"
              className="v2-account"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Account menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Avatar src={user?.profilePhoto} name={user?.displayName ?? user?.username} size="md" />
              <ChevronRight className="v2-chev" />
            </button>
            {menuOpen && (
              <div className="v2-menu" role="menu">
                <Link href={profileHref} role="menuitem">
                  <Profile /> Your profile
                </Link>
                <Link href="/notifications" role="menuitem">
                  <Bell /> Notifications
                </Link>
                <Link href="/settings" role="menuitem">
                  <Settings /> Settings
                </Link>
                <hr />
                <div className="v2-appearance" role="group" aria-labelledby="v2-appearance-label">
                  <span className="v2-appearance-label" id="v2-appearance-label">
                    Appearance
                  </span>
                  <div className="v2-appearance-seg">
                    {(
                      [
                        { id: 'light', label: 'Light', Icon: Sun },
                        { id: 'dark', label: 'Dark', Icon: Moon },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={theme === id}
                        onClick={() => {
                          // The active mode is already on: nothing to confirm.
                          if (theme === id) return;
                          setMenuOpen(false);
                          setAskTheme(id);
                        }}
                      >
                        <Icon /> {label}
                      </button>
                    ))}
                  </div>
                </div>
                <hr />
                <button type="button" role="menuitem" onClick={() => void logout()}>
                  <Logout /> Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </nav>
      {askTheme && (
        <ThemeConfirm
          target={askTheme}
          onCancel={() => {
            setAskTheme(null);
            accountBtn.current?.focus();
          }}
          onConfirm={() => {
            setAskTheme(null);
            setTheme(askTheme);
            accountBtn.current?.focus();
          }}
        />
      )}
    </header>
  );
}
