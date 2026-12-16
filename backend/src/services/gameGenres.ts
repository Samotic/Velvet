/**
 * The game genres onboarding offers, keyed by the slug that gets stored.
 *
 * Mirrors `GAME_GENRES` in the frontend's `lib/onboarding.ts`. Each maps to an
 * IGDB genre id (checked against IGDB's /genres endpoint, December 2026), so a
 * saved preference can be turned straight into a catalogue query. An unknown
 * slug is dropped on save rather than stored and silently ignored later.
 */
export const GAME_GENRES: Record<string, { label: string; igdbId: number }> = {
  shooter: { label: 'Shooter', igdbId: 5 },
  rpg: { label: 'RPG', igdbId: 12 },
  adventure: { label: 'Adventure', igdbId: 31 },
  platformer: { label: 'Platformer', igdbId: 8 },
  puzzle: { label: 'Puzzle', igdbId: 9 },
  racing: { label: 'Racing', igdbId: 10 },
  sports: { label: 'Sports', igdbId: 14 },
  strategy: { label: 'Strategy', igdbId: 15 },
  fighting: { label: 'Fighting', igdbId: 4 },
  simulation: { label: 'Simulation', igdbId: 13 },
  indie: { label: 'Indie', igdbId: 32 },
  arcade: { label: 'Arcade', igdbId: 33 },
};

/** Known slugs only, de-duplicated, in the order given. */
export function cleanGameGenres(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const g of v) {
    if (typeof g === 'string' && GAME_GENRES[g] && !out.includes(g)) out.push(g);
  }
  return out;
}
