import { notFound } from 'next/navigation';
import { Suspense } from 'react';

import { Preview } from './Preview';

/**
 * TEMPORARY — the Phase 1 palette and type review page. Delete once a palette
 * is approved.
 *
 * Lives outside both route groups so neither the old nav nor the auth shell
 * wraps it, and 404s in production builds so it cannot ship.
 */
export default function V2PreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <Suspense fallback={null}>
      <Preview />
    </Suspense>
  );
}
