'use client';

import { usePathname } from 'next/navigation';

import { VerifyBanner } from './auth/VerifyBanner';
import { BottomNav } from './BottomNav';
import { MessageAlerts } from './v2/MessageAlerts';
import { V2Nav } from './v2/V2Nav';
import { V2Theme } from './v2/V2Theme';

/**
 * Routes that manage their own scrolling and drop the page gutter entirely:
 * the AI advisor and the message threads are two-pane apps whose panels run
 * to the glass, not documents that want padding around them.
 */
const FLUSH_ROUTES = ['/ai', '/messages'];

const matches = (routes: string[], pathname: string) =>
  routes.some((r) => pathname === r || pathname.startsWith(`${r}/`));

/**
 * The application shell, for the `(app)` route group only.
 *
 * Every screen behind sign-in renders inside <V2Theme>: the slim header
 * (V2Nav) on top and, on phones, the existing bottom navigation. Screens that
 * predate v2 pick up the warm palette through the token bridge in v2.css.
 *
 * It does not decide whether to render chrome; the route groups do that. A
 * screen with no nav belongs in `(auth)`, whose layout renders nothing at all,
 * so the nav cannot leak onto a sign-in page.
 *
 * A client component only because it needs the current pathname; the
 * server-rendered page tree passes straight through as children.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const flush = matches(FLUSH_ROUTES, pathname);

  return (
    <V2Theme>
      <V2Nav />
      <main className={`v2-main${flush ? ' v2-main--flush' : ''}`}>
        <VerifyBanner />
        {children}
      </main>
      <BottomNav />
      <MessageAlerts />
    </V2Theme>
  );
}
