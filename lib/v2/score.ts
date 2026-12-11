/**
 * Velvet speaks in fives: a user's own rating is 1–5 stars, and the community
 * average is on the same scale. Catalogue scores (TMDB, IGDB) arrive out of
 * 10, so the redesign halves them for display, so a poster card and a detail
 * page never put a "7.0" beside a "4 / 5". One decimal, like formatScore.
 */
export const outOfFive = (tenPoint: number): number => Math.round((tenPoint / 2) * 10) / 10;

export const formatFive = (fivePoint: number): string => fivePoint.toFixed(1);
