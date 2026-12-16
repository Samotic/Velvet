'use client';

import { useRouter } from 'next/navigation';
import { Suspense, useEffect, useRef } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { Loading } from '@/components/ui/States';
import { setToken } from '@/lib/api';
import { exchangeGoogleCode, forgetGoogleVerifier } from '@/lib/auth';

/**
 * Where `/api/auth/google/callback` lands the browser after a successful sign-in.
 *
 * The URL carries a one-time code, never the session: the code works once,
 * for a minute, and only as the body of POST /api/auth/google/exchange. It is
 * wiped from the address bar before anything else happens, and whatever copy
 * history or a log kept is dead by the time anyone could read it. The code
 * arrives after '#', which is never sent to a server, so no request log ever
 * holds it. There is no query form and no `?token=`: a session in the URL is
 * exactly what this page exists to prevent.
 */
function GoogleCallback() {
  const router = useRouter();
  const { checkAuth } = useAuth();

  // Effects can run twice in dev StrictMode; the redirect must only be armed once.
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;

    const code = new URLSearchParams(window.location.hash.slice(1)).get('code');
    // Out of the address bar (and this history entry) before the code is spent.
    window.history.replaceState(null, '', '/auth/callback');

    const finish = (token: string, next: string | null, needsOnboarding: boolean) => {
      setToken(token);
      // Only in-app paths, so a crafted `next` can't bounce someone off-site.
      const safe = next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
      const destination = needsOnboarding ? '/onboarding' : safe;
      // Load the user before routing, so the destination renders signed in
      // rather than flashing its logged-out state for a beat.
      void checkAuth().finally(() => router.replace(destination));
    };

    if (code) {
      exchangeGoogleCode(code)
        .then((r) => {
          forgetGoogleVerifier();
          finish(r.token, r.next, r.onboarding);
        })
        .catch(() => router.replace('/signin?error=google_code'));
      return;
    }
    router.replace('/signin?error=google_failed');
  }, [router, checkAuth]);

  return <Loading label="Signing you in" />;
}

export default function GoogleCallbackPage() {
  return (
    <Suspense fallback={<Loading label="Signing you in" />}>
      <GoogleCallback />
    </Suspense>
  );
}
