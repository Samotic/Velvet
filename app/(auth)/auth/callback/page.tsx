'use client';

import { useRouter, useSearchParams } from 'next/navigation';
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
 * history or a log kept is dead by the time anyone could read it.
 *
 * `?token=` is still read for the few minutes a deploy can put the new page in
 * front of the old API; remove it once that API is gone.
 */
function GoogleCallback() {
  const router = useRouter();
  const params = useSearchParams();
  const { checkAuth } = useAuth();

  // Effects can run twice in dev StrictMode; the redirect must only be armed once.
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;

    // After '#' (never sent to a server, so never in a request log); the
    // query form is still read for codes issued by the previous API.
    const code = new URLSearchParams(window.location.hash.slice(1)).get('code') ?? params.get('code');
    const legacyToken = params.get('token');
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
    if (legacyToken) {
      finish(legacyToken, params.get('next'), params.get('onboarding') === '1');
      return;
    }
    router.replace('/signin?error=google_failed');
  }, [params, router, checkAuth]);

  return <Loading label="Signing you in" />;
}

export default function GoogleCallbackPage() {
  return (
    <Suspense fallback={<Loading label="Signing you in" />}>
      <GoogleCallback />
    </Suspense>
  );
}
