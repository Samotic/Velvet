import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { Request, Response } from 'express';

import { configured, env } from '../config/env';
import { User } from '../models/User';
import {
  expiresAt,
  hashCredentialToken,
  mintCredentialToken as mintToken,
} from '../services/credentialTokens';
import {
  sendLoginAlertEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
  sendWelcomeEmail,
} from '../services/email';
import * as google from '../services/google';
import { AuthHandoff } from '../models/AuthHandoff';
import { CHALLENGE_RE, consumeHandoff, issueLinkTicket, issueLoginCode } from '../services/authHandoff';
import { describeDevice, displayIp } from '../utils/device';
import { fail, ok } from '../utils/http';
import { signToken } from '../utils/jwt';
import {
  cleanGenres,
  escapeRegex,
  isEmail,
  isGender,
  clean,
  isMood,
  isNonEmptyString,
  isUsername,
  isValidAge,
  isValidPassword,
  MIN_GENRES,
  str,
} from '../utils/validation';

const SALT_ROUNDS = 12;

/** Case-insensitive exact match, so "Sam" and "sam" can't both be registered. */
const ciExact = (value: string) => new RegExp(`^${escapeRegex(value)}$`, 'i');

/* ----------------------------- credential tokens -------------------------- */

/*
 * Minting, hashing and lifetimes live in `services/credentialTokens.ts`, which
 * also writes down what a token may and may not contain. `hashToken` keeps its
 * old exported name because the User model's field docs point here.
 */
export const hashToken = hashCredentialToken;

/** Issues a fresh verification token, stores its hash, and emails the link. */
async function issueVerification(user: {
  id: string;
  email: string;
  displayName: string;
}): Promise<boolean> {
  const { raw, hash } = mintToken();
  await User.updateOne(
    { _id: user.id },
    {
      $set: {
        emailVerificationToken: hash,
        emailVerificationExpires: expiresAt('emailVerification'),
      },
    },
  );
  return sendVerificationEmail({ to: user.email, displayName: user.displayName, token: raw });
}

/* ------------------------------- register -------------------------------- */

export async function register(req: Request, res: Response): Promise<Response> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const displayName = clean(body.displayName, 60);
    const password = typeof body.password === 'string' ? body.password : '';

    // ---- validation (matches the frontend rules) ----
    if (!isEmail(email)) return fail(res, 'Please enter a valid email address', 422);
    if (!isValidPassword(password)) {
      return fail(res, 'Password must be at least 8 characters', 422);
    }

    /**
     * Username and display name are **optional here**.
     *
     * /signup asks only for an email and a password; the handle and name are
     * step 1 of onboarding. The schema still requires a username, so one is
     * derived from the address — the same helper the Google flow uses. The user
     * replaces it moments later, and `onboardingCompleted` stays false until
     * they do, so the middleware gate will not let them into the app with a
     * machine-generated handle.
     *
     * They are still accepted when supplied, so an API client can create a fully
     * formed account in one call.
     */
    if (username && !isUsername(username)) {
      return fail(res, 'Username must be 3–20 characters: letters, numbers or underscores', 422);
    }

    // ---- uniqueness (specific errors so the UI can point at the right field) ----
    if (await User.exists({ email })) {
      return fail(res, 'Email already registered', 409);
    }
    if (username && (await User.exists({ username: ciExact(username) }))) {
      return fail(res, 'Username taken', 409);
    }

    const finalUsername = username || (await uniqueUsernameFrom(email, displayName));
    const finalDisplayName = isNonEmptyString(displayName)
      ? displayName
      : // A readable placeholder beats an empty heading while they finish setup.
        email.split('@')[0];

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const user = await User.create({
      email,
      username: finalUsername,
      displayName: finalDisplayName,
      passwordHash,
      authProvider: 'local',
      emailVerified: false,
      // A new account is never onboarded, even when this call supplied a name
      // and handle. Onboarding is a client flow with two further steps; the
      // server inferring completion from a registration payload would let an
      // account into the app having seen none of it.
      onboardingCompleted: false,
      onboardingStep: 0,
    });

    // Fire the verification email but do not make the signup depend on it: the
    // account exists either way, and an unverified user can still browse and
    // finish onboarding. `issueVerification` never throws.
    await issueVerification({ id: user.id, email: user.email, displayName: user.displayName });

    const token = signToken({
      userId: user.id,
      username: user.username,
      email: user.email,
      // Whatever the account is on now. A fresh sign-in is not a revocation.
      tokenVersion: user.tokenVersion ?? 1,
    });
    // toJSON strips passwordHash — the raw hash never reaches the client.
    return ok(res, { token, user: user.toJSON() }, 201);
  } catch (err) {
    // Fallback for the unique-index race two requests can slip through above.
    if (isDuplicateKeyError(err)) {
      const field = duplicateField(err);
      if (field === 'email') return fail(res, 'Email already registered', 409);
      if (field === 'username') return fail(res, 'Username taken', 409);
      return fail(res, 'Account already exists', 409);
    }
    console.error('register error:', err);
    return fail(res, 'Something went wrong creating your account', 500);
  }
}

/* -------------------------------- login ---------------------------------- */

export async function login(req: Request, res: Response): Promise<Response> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!email || !password) {
      // Same generic message — don't reveal which field is empty/wrong.
      return fail(res, 'Invalid email or password', 401);
    }

    // passwordHash is select:false, so pull it in explicitly for the compare.
    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user) return fail(res, 'Invalid email or password', 401);

    // A Google-only account has no password to compare. Say so plainly rather
    // than "invalid password" — the address genuinely has an account, and the
    // generic message would send the user round in circles. This leaks only
    // which provider an address uses, which the Google button reveals anyway.
    if (!user.passwordHash) {
      return fail(res, 'This account uses Google. Use “Continue with Google” to sign in.', 409);
    }

    const match = await bcrypt.compare(password, user.passwordHash);
    if (!match) return fail(res, 'Invalid email or password', 401);

    const token = signToken({
      userId: user.id,
      username: user.username,
      email: user.email,
      // Whatever the account is on now. A fresh sign-in is not a revocation.
      tokenVersion: user.tokenVersion ?? 1,
    });

    // Authentication has succeeded, so there is now a sign-in to report.
    // Fire-and-forget: the response does not wait on the mail server.
    alertNewLogin(user, req, 'password');

    return ok(res, { token, user: user.toJSON() });
  } catch (err) {
    console.error('login error:', err);
    return fail(res, 'Something went wrong signing you in', 500);
  }
}

/* ------------------------------ login alerts ------------------------------ */

/**
 * Emails the account owner that a sign-in just happened.
 *
 * Called only after authentication has succeeded, and never awaited: the alert
 * is a courtesy about the sign-in, not part of it, so a slow, refusing or
 * absent mail server changes nothing about the response. It cannot throw into
 * the caller either — the sender never rejects, and this catches regardless.
 *
 *  - **Whatever transport is configured**, SMTP or Resend, decided in
 *    `emailService` like every other email. With neither, this returns before
 *    rendering anything, so a server with no mail set up does no work and
 *    writes no log line per sign-in.
 *  - **Verified addresses only**, the rule `notify` already applies. Anyone can
 *    register with a stranger's address; mailing login alerts to it would tell
 *    that stranger each time the account is used.
 *  - **What it carries:** the time, in the browser's zone when the client sent
 *    `timeZone` (validated against Intl, UTC otherwise); browser and OS as fixed
 *    labels, never the raw User-Agent; the IP. Never the password, the JWT, or
 *    anything else that could be replayed.
 */
function alertNewLogin(
  user: { email: string; displayName: string; emailVerified?: boolean | null },
  req: Request,
  method: 'password' | 'google',
): void {
  try {
    if (!user.emailVerified || !configured.email()) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    sendLoginAlertEmail({
      to: user.email,
      displayName: user.displayName,
      at: new Date(),
      timeZone: typeof body.timeZone === 'string' ? body.timeZone : null,
      device: describeDevice(req.get('user-agent')),
      ip: displayIp(req.ip),
      method,
    }).catch(() => {
      /* deliver() resolves false rather than rejecting; this is belt and braces. */
    });
  } catch (err) {
    console.error('login alert error:', err instanceof Error ? err.message : 'unknown');
  }
}

/* --------------------------------- me ------------------------------------ */

export async function me(req: Request, res: Response): Promise<Response> {
  try {
    // requireAuth guarantees req.user is set before this runs.
    const user = await User.findById(req.user!.userId);
    // 401, not 404. The token's signature is valid but the account behind it is
    // gone (deleted by hand, or dropped with the database) — that is a dead
    // session, not a missing resource. Only a 401 trips the global teardown in
    // lib/api.ts, which clears the token and the velvet.session cookie. On a 404
    // both survive, middleware keeps reading a session, and the user is pinned
    // to /onboarding/profile with no route back to /signin.
    if (!user) return fail(res, 'Session no longer valid', 401);
    return ok(res, { user: user.toJSON() });
  } catch (err) {
    console.error('me error:', err);
    return fail(res, 'Something went wrong loading your profile', 500);
  }
}

/* ------------------------------- logout ---------------------------------- */

/**
 * Ends every session on this account, not just this browser's.
 *
 * This used to be a no-op that answered `{ ok: true }` — logout cleared the
 * token locally and the server went on honouring it for the rest of its seven
 * days. Someone who had copied a token kept access through a logout, which is
 * the moment a user believes they have taken it away.
 *
 * Bumping `tokenVersion` invalidates **all** of them, including the caller's
 * other devices. That is the right default for a "log out" a user reaches for
 * when something feels wrong; a per-device logout would need per-device
 * identity, which this token does not carry.
 *
 * Still answers success if the account is gone: the caller wanted to be logged
 * out, and they are.
 */
export async function logout(req: Request, res: Response): Promise<Response> {
  try {
    await User.updateOne({ _id: req.user!.userId }, { $inc: { tokenVersion: 1 } });
    return ok(res, { ok: true });
  } catch (err) {
    console.error('logout error:', err);
    return fail(res, 'Could not end that session', 500);
  }
}

/* --------------------------- username availability ----------------------- */

/**
 * Backs the live "@handle" check in onboarding step 2. Public, because the user
 * doesn't have an account yet when they need it.
 *
 * Returns `available: false` with a reason for malformed handles too, so the UI
 * has one source of truth for the message under the field.
 */
export async function checkUsername(req: Request, res: Response): Promise<Response> {
  try {
    const username = str(req.query.username);
    if (!username) return fail(res, 'Provide a username to check', 422);

    if (!isUsername(username)) {
      return ok(res, {
        available: false,
        reason: 'Username must be 3–20 characters: letters, numbers or underscores',
      });
    }

    const taken = await User.exists({ username: ciExact(username) });
    return ok(res, {
      available: !taken,
      reason: taken ? 'That handle is already taken' : null,
    });
  } catch (err) {
    console.error('checkUsername error:', err);
    return fail(res, 'Could not check that handle', 500);
  }
}

/* ---------------------------- onboarding status --------------------------- */

export async function onboardingStatus(req: Request, res: Response): Promise<Response> {
  try {
    const user = await User.findById(req.user!.userId).select(
      'onboardingCompleted age gender favouriteGenres favouriteMood profilePhoto',
    );
    if (!user) return fail(res, 'User not found', 404);

    return ok(res, {
      onboardingCompleted: user.onboardingCompleted,
      // Which steps already have answers, so a resumed flow can skip ahead.
      progress: {
        about: Boolean(user.age && user.gender),
        taste: user.favouriteGenres.length >= MIN_GENRES && Boolean(user.favouriteMood),
        photo: Boolean(user.profilePhoto),
      },
    });
  } catch (err) {
    console.error('onboardingStatus error:', err);
    return fail(res, 'Could not load your onboarding status', 500);
  }
}

/* --------------------------- complete onboarding -------------------------- */

/**
 * Saves steps 3 and 4 (age, gender, genres, mood) and flips the completion
 * flag. The photo step writes through PUT /api/users/me instead, since it's the
 * same operation as changing your avatar later.
 *
 * Validation mirrors the form: age ≥ 13, a known gender, at least three genres,
 * a known mood.
 */
export async function completeOnboarding(req: Request, res: Response): Promise<Response> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;

    const age = typeof body.age === 'string' ? Number(body.age) : body.age;
    if (!isValidAge(age)) return fail(res, 'You must be at least 13 to use Velvet', 422);

    if (!isGender(body.gender)) return fail(res, 'Please choose one of the gender options', 422);

    const favouriteGenres = cleanGenres(body.favouriteGenres);
    if (favouriteGenres.length < MIN_GENRES) {
      return fail(res, `Pick at least ${MIN_GENRES} genres you love`, 422);
    }

    if (!isMood(body.favouriteMood)) return fail(res, 'Please choose a favourite mood', 422);

    const user = await User.findByIdAndUpdate(
      req.user!.userId,
      {
        age,
        gender: body.gender,
        favouriteGenres,
        favouriteMood: body.favouriteMood,
        onboardingCompleted: true,
      },
      { new: true, runValidators: true },
    );
    if (!user) return fail(res, 'User not found', 404);

    return ok(res, { user: user.toJSON() });
  } catch (err) {
    console.error('completeOnboarding error:', err);
    return fail(res, 'Could not save your profile', 500);
  }
}

/* ---------------------------- onboarding steps ---------------------------- */

/**
 * POST /api/auth/onboarding/profile  { displayName, username }
 *
 * Step 1, and the only required one: it is what flips `onboardingCompleted`,
 * which is the flag the middleware gate reads. Until this succeeds the account
 * exists but cannot reach the app.
 */
export async function onboardingProfile(req: Request, res: Response): Promise<Response> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const displayName = clean(body.displayName, 60);
    const username = str(body.username).trim();

    if (!isNonEmptyString(displayName)) return fail(res, 'Display name is required', 422);
    if (!isUsername(username)) {
      return fail(res, 'Username must be 3–20 characters: letters, numbers or underscores', 422);
    }

    // Anyone but this user holding the handle is a conflict.
    const clash = await User.findOne({ username: ciExact(username) }).select('_id').lean();
    if (clash && String(clash._id) !== req.user!.userId) {
      return fail(res, 'Username taken', 409);
    }

    const user = await User.findByIdAndUpdate(
      req.user!.userId,
      {
        displayName,
        username,
        onboardingCompleted: true,
        // Never move the marker backwards — someone editing step 1 after
        // reaching step 3 must not be sent round the flow again.
        $max: { onboardingStep: 1 },
      },
      { new: true, runValidators: true },
    );
    if (!user) return fail(res, 'User not found', 404);

    // The handle is in the JWT, so a changed username needs a fresh token or
    // every later request would carry a stale one.
    const token = signToken({
      userId: user.id,
      username: user.username,
      email: user.email,
      // Whatever the account is on now. A fresh sign-in is not a revocation.
      tokenVersion: user.tokenVersion ?? 1,
    });
    return ok(res, { token, user: user.toJSON() });
  } catch (err) {
    if (isDuplicateKeyError(err)) return fail(res, 'Username taken', 409);
    console.error('onboardingProfile error:', err);
    return fail(res, 'Could not save your profile', 500);
  }
}

/**
 * POST /api/auth/onboarding/step  { step }
 *
 * Records progress through the two skippable steps so a closed tab resumes
 * where it left off. Deliberately monotonic — skipping still advances, because
 * "I chose not to add a photo" is progress, not an absence of it.
 */
export async function onboardingStep(req: Request, res: Response): Promise<Response> {
  try {
    const step = Number((req.body ?? {}).step);
    if (!Number.isInteger(step) || step < 0 || step > 3) {
      return fail(res, 'Unknown onboarding step', 422);
    }

    const user = await User.findByIdAndUpdate(
      req.user!.userId,
      { $max: { onboardingStep: step } },
      { new: true },
    );
    if (!user) return fail(res, 'User not found', 404);

    return ok(res, { user: user.toJSON() });
  } catch (err) {
    console.error('onboardingStep error:', err);
    return fail(res, 'Could not save your progress', 500);
  }
}

/* --------------------------- email verification --------------------------- */

/**
 * POST /api/auth/verify-email  { token }
 *
 * Public: the link is opened from an inbox, which may not be the browser the
 * account is signed in on. The token is the credential.
 */
export async function verifyEmail(req: Request, res: Response): Promise<Response> {
  try {
    const token = str((req.body ?? {}).token);
    if (!token) return fail(res, 'That verification link is incomplete', 422);

    const user = await User.findOne({
      emailVerificationToken: hashToken(token),
      emailVerificationExpires: { $gt: new Date() },
    });

    if (!user) {
      // Covers "never existed", "already used" and "expired" with one message —
      // the user's next step is the same in all three: ask for a new link.
      return fail(res, 'That link has expired or already been used. Request a new one.', 400);
    }

    user.emailVerified = true;
    user.emailVerificationToken = null;
    user.emailVerificationExpires = null;
    await user.save();

    // Best-effort, and only ever once: the token is cleared above, so a second
    // open of the same link cannot reach this line.
    await sendWelcomeEmail({
      to: user.email,
      displayName: user.displayName,
      favouriteGenres: user.favouriteGenres ?? [],
      favouriteMood: user.favouriteMood ?? null,
    });

    return ok(res, { user: user.toJSON() });
  } catch (err) {
    console.error('verifyEmail error:', err);
    return fail(res, 'Could not verify that link', 500);
  }
}

/**
 * POST /api/auth/resend-verification
 *
 * Authenticated, deliberately: an open endpoint that emails any address on
 * request is a spam relay pointed at strangers. Registration signs the user in,
 * so the "check your inbox" screen always has a token to send this with.
 */
export async function resendVerification(req: Request, res: Response): Promise<Response> {
  try {
    const user = await User.findById(req.user!.userId);
    if (!user) return fail(res, 'User not found', 404);
    if (user.emailVerified) return ok(res, { sent: false, alreadyVerified: true });

    const sent = await issueVerification({
      id: user.id,
      email: user.email,
      displayName: user.displayName,
    });

    if (!sent && !configured.email()) {
      return fail(res, 'Email is not configured on this server yet', 503);
    }
    if (!sent) return fail(res, 'Could not send that email just now', 502);

    return ok(res, { sent: true, alreadyVerified: false });
  } catch (err) {
    console.error('resendVerification error:', err);
    return fail(res, 'Could not resend that email', 500);
  }
}

/* ----------------------------- password reset ----------------------------- */

/**
 * POST /api/auth/forgot-password  { email }
 *
 * Always answers 200, whether or not the address has an account. Anything else
 * turns this into an oracle for which emails are registered.
 */
export async function forgotPassword(req: Request, res: Response): Promise<Response> {
  const generic = { sent: true } as const;

  try {
    const email = str((req.body ?? {}).email).trim().toLowerCase();
    if (!isEmail(email)) return fail(res, 'Please enter a valid email address', 422);

    const user = await User.findOne({ email });

    // No account, or a Google account with no password to reset — say nothing.
    // A document written before `authProvider` existed reads back undefined;
    // that is a legacy local account, so only an explicit 'google' is excluded.
    if (!user || user.authProvider === 'google') return ok(res, generic);

    const { raw, hash } = mintToken();
    await User.updateOne(
      { _id: user.id },
      {
        $set: {
          passwordResetToken: hash,
          passwordResetExpires: expiresAt('passwordReset'),
        },
      },
    );

    await sendPasswordResetEmail({
      to: user.email,
      displayName: user.displayName,
      token: raw,
    });

    return ok(res, generic);
  } catch (err) {
    console.error('forgotPassword error:', err);
    // Still generic — an error here must not distinguish itself from success.
    return ok(res, generic);
  }
}

/** POST /api/auth/reset-password  { token, newPassword } */
export async function resetPassword(req: Request, res: Response): Promise<Response> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const token = str(body.token);
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (!token) return fail(res, 'That reset link is incomplete', 422);
    if (!isValidPassword(newPassword)) {
      return fail(res, 'Password must be at least 8 characters', 422);
    }

    const user = await User.findOne({
      passwordResetToken: hashToken(token),
      passwordResetExpires: { $gt: new Date() },
    });

    if (!user) {
      return fail(res, 'That link has expired or already been used. Request a new one.', 400);
    }

    user.passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    user.passwordResetToken = null;
    user.passwordResetExpires = null;
    // Reaching the inbox proves the address, so a reset doubles as verification.
    user.emailVerified = true;

    /**
     * Every session issued before this moment dies here.
     *
     * A password reset is what someone does when they think an account is
     * compromised, and until now it changed nothing for whoever already held a
     * token — they kept access for the rest of the seven days. This is the
     * line that makes the reset mean what the user thinks it means.
     */
    user.tokenVersion = (user.tokenVersion ?? 1) + 1;
    await user.save();

    /**
     * Signed **after** the bump, and from the same in-memory document.
     *
     * The ordering is the whole race: sign first and the new token carries the
     * old version, so the user is logged out by their own password change on
     * their very next request — with no way to get back in except another
     * reset. Reading `user.tokenVersion` after `save()` guarantees the token
     * matches what was persisted, rather than a value computed separately and
     * hoped to agree.
     */
    const authToken = signToken({
      userId: user.id,
      username: user.username,
      email: user.email,
      tokenVersion: user.tokenVersion,
    });
    return ok(res, { token: authToken, user: user.toJSON() });
  } catch (err) {
    console.error('resetPassword error:', err);
    return fail(res, 'Could not reset that password', 500);
  }
}

/* ------------------------------ google oauth ------------------------------ */

/**
 * GET /api/auth/google
 *
 * Bounces the browser to Google's consent screen. A redirect rather than a JSON
 * URL because the button is a plain link — no popup, no client-side SDK, and it
 * works with JavaScript half-loaded.
 */
export function googleStart(req: Request, res: Response): void {
  if (!configured.google()) {
    res.redirect(`${env.frontendUrl}/signin?error=google_unavailable`);
    return;
  }
  // `next` lets a deep link come back to where it started.
  const next = str(req.query.next) || undefined;
  // The browser's challenge rides in the signed state, so the code issued at
  // the end can only be redeemed by the browser that started here.
  const challenge = str(req.query.challenge);
  if (!CHALLENGE_RE.test(challenge)) {
    res.redirect(`${env.frontendUrl}/signin?error=google_state`);
    return;
  }
  res.redirect(google.authUrl(google.signState(next, challenge)));
}

/**
 * GET /api/auth/google/callback
 *
 * Google returns the user here with `?code&state`. Everything ends in a redirect
 * back to the frontend — the user is mid-navigation in a browser, so a JSON
 * error body would be a dead end. Failure carries a reason for /signin to show.
 *
 * Success carries a **one-time code**, never the session. It used to carry the
 * seven-day JWT itself, which then sat in browser history, the host's access
 * logs and anything else that records URLs. The code works once, for 60
 * seconds, and only as the body of POST /api/auth/google/exchange.
 *
 * A Google identity whose email matches a Velvet account that has never been
 * linked to Google is NOT linked here. That account's owner has to prove it
 * is theirs — by signing in with its password — and only then is Google
 * attached (POST /api/auth/google/link). The redirect carries a link ticket
 * that is useless without that password.
 */
export async function googleCallback(req: Request, res: Response): Promise<void> {
  const bounce = (path: string) => res.redirect(`${env.frontendUrl}${path}`);

  try {
    if (!configured.google()) return bounce('/signin?error=google_unavailable');

    // Google reports a declined consent screen as ?error=access_denied.
    if (str(req.query.error)) return bounce('/signin?error=google_denied');

    const code = str(req.query.code);
    const state = verifyStateOrNull(str(req.query.state));
    if (!code) return bounce('/signin?error=google_failed');
    if (!state || !state.challenge || !CHALLENGE_RE.test(state.challenge)) return bounce('/signin?error=google_state');

    const profile = await google.exchangeCode(code);

    // Google will not vouch for the address — refuse rather than trust it, since
    // an unverified Google address could belong to someone else entirely.
    if (!profile.emailVerified) return bounce('/signin?error=google_unverified');

    const next = state.next && state.next.startsWith('/') && !state.next.startsWith('//') ? state.next : '';
    const resolved = await resolveGoogleUser(profile);

    if (resolved.kind === 'conflict') return bounce('/signin?error=google_other');
    if (resolved.kind === 'link') {
      const ticket = await issueLinkTicket(profile, next || null, state.challenge);
      // After '#': a fragment is never sent to a server, so the ticket stays
      // out of the website host's request logs.
      const query = next ? `?${new URLSearchParams({ next }).toString()}` : '';
      return bounce(`/signin${query}#google_link=${ticket}`);
    }

    const { user, existed } = resolved;
    // A sign-in to an account that already existed. A brand-new account is a
    // signup, not a login, and gets no alert.
    if (existed) alertNewLogin(user, req, 'google');

    const handoff = await issueLoginCode(user.id, {
      next: next || null,
      onboarding: !user.onboardingCompleted,
      challenge: state.challenge,
    });
    // After '#', for the same reason: the code never reaches a request log.
    return bounce(`/auth/callback#code=${handoff}`);
  } catch (err) {
    console.error('google callback error:', err);
    return bounce('/signin?error=google_failed');
  }
}

/** Why a link ticket was not redeemed, for the log. Names a category, never a value. */
async function linkRefusal(raw: unknown, verifier: unknown): Promise<string> {
  if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) return 'no ticket sent';
  if (typeof verifier !== 'string' || !verifier) return 'no verifier sent (the tab lost it, or the page predates binding)';
  const live = await AuthHandoff.exists({
    codeHash: hashCredentialToken(raw),
    purpose: 'link',
    expiresAt: { $gt: new Date() },
  });
  return live ? 'verifier did not match this ticket (a different tab or attempt)' : 'ticket expired, used or unknown';
}

const verifyStateOrNull = (state: string) => (state ? google.verifyState(state) : null);

/**
 * POST /api/auth/google/exchange — `{ code }` → the session.
 *
 * The code is taken out of the store in the same read that finds it, so it
 * works exactly once; expired, reused and made-up codes get one answer.
 */
export async function googleExchange(req: Request, res: Response): Promise<Response> {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    const handoff = await consumeHandoff(body?.code, 'login', body?.verifier);
    if (!handoff?.userId) return fail(res, 'That sign-in link has expired or was already used. Please sign in again.', 400);
    const user = await User.findById(handoff.userId);
    if (!user) return fail(res, 'That sign-in link has expired or was already used. Please sign in again.', 400);
    const token = signToken({
      userId: user.id,
      username: user.username,
      email: user.email,
      // Whatever the account is on now. A fresh sign-in is not a revocation.
      tokenVersion: user.tokenVersion ?? 1,
    });
    return ok(res, { token, user: user.toJSON(), next: handoff.next, onboarding: handoff.onboarding });
  } catch (err) {
    console.error('google exchange error:', err);
    return fail(res, 'Could not finish signing in. Please try again.', 500);
  }
}

/**
 * POST /api/auth/google/link — `{ ticket }`, signed in.
 *
 * The second half of linking: the caller has just proved they own this
 * account by signing in to it, and the ticket says which Google identity
 * asked to join it. Both must name the same email address, and neither side
 * may already be linked elsewhere.
 */
export async function googleLink(req: Request, res: Response): Promise<Response> {
  try {
    const body = req.body as Record<string, unknown> | undefined;
    const ticket = await consumeHandoff(body?.ticket, 'link', body?.verifier);
    if (!ticket?.googleId || !ticket.email) {
      // Which of the three it was, by category only — never the values.
      console.warn(`google link refused: ${await linkRefusal(body?.ticket, body?.verifier)}`);
      return fail(res, 'That Google connection request has expired. Use Continue with Google again.', 400);
    }
    const user = await User.findById(req.user!.userId);
    if (!user) return fail(res, 'User not found', 404);
    if (user.email.toLowerCase() !== ticket.email) {
      return fail(res, 'That Google account uses a different email address, so it was not connected.', 403);
    }
    if (user.googleId && user.googleId !== ticket.googleId) {
      return fail(res, 'This Velvet account is already connected to a different Google account.', 409);
    }
    const taken = await User.exists({ googleId: ticket.googleId, _id: { $ne: user._id } });
    if (taken) return fail(res, 'That Google account is already connected to another Velvet account.', 409);

    user.googleId = ticket.googleId;
    // Google vouched for the address, and the owner just proved the password.
    user.emailVerified = true;
    user.emailVerificationToken = null;
    user.emailVerificationExpires = null;
    if (!user.profilePhoto && ticket.picture) user.profilePhoto = ticket.picture;
    await user.save();
    return ok(res, { user: user.toJSON(), linked: true });
  } catch (err) {
    console.error('google link error:', err);
    return fail(res, 'Could not connect Google. Please try again.', 500);
  }
}

/**
 * Resolves a Google profile to a Velvet account.
 *
 *  1. Known googleId → sign in (every account already linked keeps working).
 *  2. Known email, not linked to Google → `link`: the owner must prove the
 *     account is theirs first. This used to link silently, which handed an
 *     account to whoever controlled a Google identity with that address.
 *  3. Known email, linked to a *different* Google identity → `conflict`.
 *     This used to overwrite the stored googleId.
 *  4. Neither → create, verified, with a derived handle.
 */
async function resolveGoogleUser(profile: google.GoogleProfile) {
  const byGoogleId = await User.findOne({ googleId: profile.googleId });
  if (byGoogleId) return { kind: 'login' as const, user: byGoogleId, existed: true };

  const byEmail = await User.findOne({ email: profile.email.toLowerCase() });
  if (byEmail) {
    if (byEmail.googleId) return { kind: 'conflict' as const };
    return { kind: 'link' as const };
  }

  const created = await User.create({
    email: profile.email,
    username: await uniqueUsernameFrom(profile.email, profile.name),
    displayName: profile.name,
    profilePhoto: profile.picture,
    authProvider: 'google',
    googleId: profile.googleId,
    emailVerified: true,
    // No passwordHash: the schema only requires one for local accounts.
  });
  return { kind: 'login' as const, user: created, existed: false };
}

/**
 * Derives a free handle from a Google profile.
 *
 * The email's local part is the best starting point (it is what people expect
 * their handle to be), falling back to the display name, then to a generic stem
 * if neither survives the character rules. A numeric suffix resolves collisions.
 */
async function uniqueUsernameFrom(email: string, name: string): Promise<string> {
  const clean = (value: string) =>
    value
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 16);

  const stem = clean(email.split('@')[0]) || clean(name) || 'velvet';
  // The schema demands at least 3 characters.
  const base = stem.length >= 3 ? stem : `${stem}user`.slice(0, 16);

  if (!(await User.exists({ username: ciExact(base) }))) return base;

  for (let i = 1; i < 1000; i += 1) {
    const candidate = `${base.slice(0, 20 - String(i).length)}${i}`;
    if (!(await User.exists({ username: ciExact(candidate) }))) return candidate;
  }

  // Vanishingly unlikely; a random tail is still better than throwing.
  return `${base.slice(0, 12)}${crypto.randomBytes(3).toString('hex')}`;
}

/* ------------------------------- helpers --------------------------------- */

function isDuplicateKeyError(
  err: unknown,
): err is { code: number; keyPattern?: Record<string, unknown> } {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;
}

function duplicateField(err: { keyPattern?: Record<string, unknown> }): string | null {
  const keys = err.keyPattern ? Object.keys(err.keyPattern) : [];
  return keys[0] ?? null;
}
