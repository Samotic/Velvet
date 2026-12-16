'use client';

import { api, API_BASE, ApiError } from './api';
import type { AuthPayload, AuthUser, OnboardingProfileInput } from './authTypes';

/**
 * Email verification, password reset and the Google handoff.
 *
 * Registration and login live on `AuthProvider`, because they set the session.
 * These are the flows around the edges — the ones reached from an inbox or from
 * a signed-out page — so they are plain calls with no context to update.
 */

/* ------------------------------ verification ------------------------------ */

/** The 403 marker `requireVerified` sends. See backend/src/middleware/auth.ts. */
export const EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED';

/** True when a failure was specifically "your address isn't verified yet". */
export function isUnverified(err: unknown): boolean {
  return err instanceof ApiError && err.status === 403 && err.message.includes(EMAIL_NOT_VERIFIED);
}

/**
 * Opens the emailed link's token.
 *
 * Unauthenticated on purpose — the link is followed from a mail client, which
 * may well be a different browser from the one holding the session.
 */
export function verifyEmail(token: string): Promise<{ user: AuthUser }> {
  return api.post<{ user: AuthUser }>('/api/auth/verify-email', { token }, { auth: false });
}

/** Sends a fresh verification link. Requires a session — see the endpoint's note. */
export function resendVerification(): Promise<{ sent: boolean; alreadyVerified: boolean }> {
  return api.post<{ sent: boolean; alreadyVerified: boolean }>('/api/auth/resend-verification');
}

/* ---------------------------- password reset ------------------------------ */

/**
 * Always resolves when the address is well-formed, whether or not it has an
 * account — the API deliberately refuses to say which, so the UI must show the
 * same "check your inbox" either way.
 */
export function forgotPassword(email: string): Promise<{ sent: boolean }> {
  return api.post<{ sent: boolean }>('/api/auth/forgot-password', { email }, { auth: false });
}

/** Sets the new password and returns a session — the reset signs you straight in. */
export function resetPassword(token: string, newPassword: string): Promise<AuthPayload> {
  return api.post<AuthPayload>(
    '/api/auth/reset-password',
    { token, newPassword },
    { auth: false },
  );
}

/* ------------------------------- onboarding ------------------------------- */

/**
 * Step 1 — name and handle. The only required step, and the one that flips
 * `onboardingCompleted`, so the middleware gate opens the moment it succeeds.
 *
 * Returns a fresh token because the username is a JWT claim: keeping the old one
 * would leave every later request carrying a stale handle.
 */
export function saveOnboardingProfile(input: OnboardingProfileInput): Promise<AuthPayload> {
  return api.post<AuthPayload>('/api/auth/onboarding/profile', input);
}

/**
 * Records progress through the two skippable steps, so closing the tab and
 * coming back resumes rather than restarts. Monotonic server-side — skipping
 * still advances, because choosing not to add a photo is a decision.
 */
export function saveOnboardingStep(step: number): Promise<{ user: AuthUser }> {
  return api.post<{ user: AuthUser }>('/api/auth/onboarding/step', { step });
}

/* -------------------------------- google ---------------------------------- */

/**
 * Where the "Continue with Google" button points.
 *
 * A full-page navigation to the API, not a popup or a fetch: the API owns the
 * OAuth exchange (the client secret never reaches the browser), and it needs to
 * redirect to Google and back. `next` survives the round trip so a deep link
 * returns to where it started.
 */
export function googleSignInUrl(next?: string): string {
  const url = new URL(`${API_BASE}/api/auth/google`);
  if (next) url.searchParams.set('next', next);
  return url.toString();
}

/*
 * The sign-in is bound to this tab. Pressing the button makes a random
 * verifier that never leaves the tab, and sends only its SHA-256 (the
 * challenge). The API stores the challenge with the one-time code it issues,
 * and only this verifier redeems it — a code copied from history, a log or a
 * screen is useless anywhere else. sessionStorage survives the round trip to
 * Google and back because it is the same tab.
 */
const VERIFIER_KEY = 'velvet.google.verifier';

const b64url = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Starts "Continue with Google" in this tab. Falls back to the plain link where hashing is unavailable. */
export async function startGoogleSignIn(next?: string): Promise<void> {
  const url = new URL(googleSignInUrl(next));
  try {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    sessionStorage.setItem(VERIFIER_KEY, verifier);
    url.searchParams.set('challenge', b64url(new Uint8Array(digest)));
  } catch {
    // No Web Crypto (an insecure context) or no storage: the API refuses an
    // unbound start, and /signin explains the attempt expired.
  }
  window.location.assign(url.toString());
}

/** The verifier this tab made when it pressed the button, if any. */
export function googleVerifier(): string | null {
  try {
    return sessionStorage.getItem(VERIFIER_KEY);
  } catch {
    return null;
  }
}

export function forgetGoogleVerifier(): void {
  try {
    sessionStorage.removeItem(VERIFIER_KEY);
  } catch {
    /* nothing to forget */
  }
}

/** The `?error=` codes `/api/auth/google/callback` can bounce back to /signin. */
export const GOOGLE_ERRORS: Record<string, string> = {
  google_unavailable: 'Sign in with Google is not set up on this server yet.',
  google_denied: 'Google sign-in was cancelled.',
  google_state: 'That sign-in attempt expired. Please try again.',
  google_unverified: 'That Google account has an unverified email address.',
  google_failed: 'Google sign-in did not complete. Please try again.',
  google_code: 'That sign-in link expired or was already used. Please sign in again.',
  google_other: 'This email is already connected to a different Google account. Sign in with your password, or with that Google account.',
};

/**
 * The page Google returns to gets a one-time code, never the session. This
 * trades it, once, within a minute, for the session and where to go next.
 */
export function exchangeGoogleCode(code: string): Promise<AuthPayload & { next: string | null; onboarding: boolean }> {
  return api.post('/api/auth/google/exchange', { code, verifier: googleVerifier() }, { auth: false });
}

/**
 * Connects the Google identity waiting in `ticket` to the account the user has
 * just signed in to with its password — the proof that the account is theirs.
 */
export function linkGoogle(ticket: string): Promise<{ user: AuthUser; linked: boolean }> {
  return api.post('/api/auth/google/link', { ticket, verifier: googleVerifier() });
}
