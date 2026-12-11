/**
 * FRONTEND_URL is a comma-separated list of browser origins the API accepts.
 *
 * The FIRST entry is the canonical frontend: Google sign-in redirects there,
 * and email links fall back to it when APP_URL is unset. Every entry is
 * allowed by CORS and by Socket.io — which is what lets a Vercel preview
 * deployment sign in against the same API as production:
 *
 *   FRONTEND_URL=https://velvet.example,https://velvet-git-redesign-light-samotic.vercel.app
 *
 * Entries are exact origins. There is no wildcard on purpose: a pattern such as
 * `*.vercel.app` would let any Vercel project on the internet call this API
 * from a signed-in user's browser.
 */

const DEFAULT_FRONTEND = 'http://localhost:3000';

/** Splits, trims, drops trailing slashes and blanks, removes duplicates. */
export function parseOrigins(raw: string | undefined): string[] {
  const list = (raw ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const unique = [...new Set(list)];
  return unique.length ? unique : [DEFAULT_FRONTEND];
}

/**
 * The CORS decision shared by Express and Socket.io. No `Origin` header means
 * a same-origin or non-browser request, which CORS does not govern. Outside
 * production any localhost port is accepted, as before.
 */
export function isAllowedOrigin(
  origin: string | undefined,
  allowed: readonly string[],
  isProd: boolean,
): boolean {
  if (!origin) return true;
  if (allowed.includes(origin)) return true;
  return !isProd && /^http:\/\/localhost:\d+$/.test(origin);
}
