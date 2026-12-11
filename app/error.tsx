'use client';

import { useEffect } from 'react';

import { V2Button, V2ButtonLink } from '@/components/v2/Button';
import { V2Nav } from '@/components/v2/V2Nav';
import { V2Theme } from '@/components/v2/V2Theme';

/** Anything that throws while rendering a screen lands here, in the app's theme. */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <V2Theme>
      <V2Nav />
      <main className="v2-main v2-state-page">
        <div className="v2-state" role="alert">
          <p className="v2-eyebrow">Something went wrong</p>
          <h1 className="v2-h1">This screen couldn&rsquo;t load</h1>
          <p className="v2-body v2-muted">
            It&rsquo;s usually the catalogue being briefly unavailable. Trying again often works.
          </p>
          <div className="v2-state-actions">
            <V2Button onClick={reset}>Try again</V2Button>
            <V2ButtonLink href="/" variant="ghost">
              Back to Home
            </V2ButtonLink>
          </div>
        </div>
      </main>
    </V2Theme>
  );
}
