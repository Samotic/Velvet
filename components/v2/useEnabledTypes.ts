'use client';

import type { ContentType } from '@/lib/contentTypes';

/**
 * Which kinds of title this user wants to see.
 *
 * Every v2 screen asks this one hook, so switching games off (Phase 5) is a
 * change here and nowhere else. Until that preference exists, everything is on,
 * which is also what every existing account must keep seeing.
 */
export function useEnabledTypes(): Record<ContentType, boolean> {
  return { movie: true, series: true, game: true };
}
