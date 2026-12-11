'use client';

import { useEffect, useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { getWatchlist, onLibraryChange } from '@/lib/ratings';
import { keyOf } from '@/lib/v2/homeRails';

/**
 * The set of `type:id` keys on the signed-in user's watchlist, kept current by
 * the library broadcast. Saving on a detail page therefore marks the same
 * poster as saved on Home and Discover without a reload.
 */
export function useSavedKeys(): Set<string> {
  const { isAuthenticated } = useAuth();
  const [keys, setKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!isAuthenticated) {
      setKeys(new Set());
      return;
    }
    return onLibraryChange(() => {
      void getWatchlist()
        .then((list) => setKeys(new Set(list.map((w) => keyOf(w.contentType, w.contentId)))))
        .catch(() => {});
    });
  }, [isAuthenticated]);

  return keys;
}
