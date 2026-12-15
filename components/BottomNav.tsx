'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { useUnread } from '@/lib/v2/unread';

import { useAuth } from './auth/AuthProvider';
import { isActive, MOBILE_NAV } from './navItems';

/** Full-bleed screens where a floating bar would break the illusion. */
const HIDDEN_ON = ['/signin', '/signup', '/onboarding'];

/**
 * Mobile navigation. Fixed to the bottom below the `md` breakpoint; hidden by
 * CSS above it, where the TopNav takes over.
 *
 * The Profile entry resolves to the signed-in user's own handle so the link is
 * the same public profile everyone else sees, rather than a private variant.
 */
export function BottomNav() {
  const pathname = usePathname();
  const { user } = useAuth();
  const unread = useUnread(user?.id).total;

  if (HIDDEN_ON.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return null;
  // An open conversation is its own screen on a phone, with a Back action in
  // its header; the bar would sit on top of the message composer.
  if (pathname.startsWith('/messages/')) return null;

  return (
    <nav className="nav">
      {MOBILE_NAV.map(({ href, label, Icon }) => {
        const target = href === '/profile' && user ? `/profile/${user.username}` : href;
        return (
          <Link
            key={href}
            href={target}
            className={`nav-item${isActive(href, pathname) ? ' active' : ''}`}
          >
            {Icon && <Icon />}
            {label}
            {href === '/messages' && unread > 0 && (
              <span className="v2-badge nav-badge" aria-label={`${unread} unread ${unread === 1 ? 'message' : 'messages'}`}>
                {unread > 99 ? '99+' : unread}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
