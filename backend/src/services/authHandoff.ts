import crypto from 'node:crypto';

import { AuthHandoff, type IAuthHandoff } from '../models/AuthHandoff';
import { hashCredentialToken, mintCredentialToken } from './credentialTokens';

/** Long enough for a slow phone to load /auth/callback; short enough that a copy in history or a log is dead before anyone reads it. */
export const LOGIN_CODE_TTL_MS = 60_000;
/** Long enough to type a password, or to reset a forgotten one in another tab. */
export const LINK_TICKET_TTL_MS = 10 * 60_000;

const sweep = () => {
  void AuthHandoff.deleteMany({ expiresAt: { $lt: new Date() } }).catch(() => {});
};

/**
 * PKCE-style binding. The browser that presses "Continue with Google" makes a
 * random verifier, keeps it, and sends only its SHA-256 (the challenge). Every
 * code and ticket is stored with that challenge and is only redeemed by the
 * verifier, so a code copied out of history, a log or someone's screen is
 * useless to any other session.
 */
export const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_RE = /^[A-Za-z0-9_-]{43,128}$/;
export const challengeFor = (verifier: string) => crypto.createHash('sha256').update(verifier).digest('base64url');

export async function issueLoginCode(
  userId: string,
  opts: { next?: string | null; onboarding?: boolean; challenge: string },
): Promise<string> {
  sweep();
  const { raw, hash } = mintCredentialToken();
  await AuthHandoff.create({
    codeHash: hash,
    purpose: 'login',
    userId,
    next: opts.next ?? null,
    challenge: opts.challenge,
    onboarding: !!opts.onboarding,
    expiresAt: new Date(Date.now() + LOGIN_CODE_TTL_MS),
  });
  return raw;
}

export async function issueLinkTicket(
  profile: { googleId: string; email: string; picture: string | null },
  next: string | null,
  challenge: string,
): Promise<string> {
  sweep();
  const { raw, hash } = mintCredentialToken();
  await AuthHandoff.create({
    codeHash: hash,
    purpose: 'link',
    googleId: profile.googleId,
    email: profile.email.toLowerCase(),
    picture: profile.picture,
    next: next ?? null,
    challenge,
    expiresAt: new Date(Date.now() + LINK_TICKET_TTL_MS),
  });
  return raw;
}

const RAW_RE = /^[a-f0-9]{64}$/;

/**
 * Takes the handoff out of the store in one atomic read-and-delete, so a code
 * works exactly once even when two requests race with it. Expired, reused,
 * malformed and wrong-purpose codes all come back null.
 */
export async function consumeHandoff(
  raw: unknown,
  purpose: IAuthHandoff['purpose'],
  verifier: unknown,
): Promise<IAuthHandoff | null> {
  if (typeof raw !== 'string' || !RAW_RE.test(raw)) return null;
  if (typeof verifier !== 'string' || !VERIFIER_RE.test(verifier)) return null;
  // A wrong verifier matches nothing and so spends nothing: someone holding a
  // stolen code cannot burn it before its owner uses it.
  const doc = await AuthHandoff.findOneAndDelete({
    codeHash: hashCredentialToken(raw),
    purpose,
    challenge: challengeFor(verifier),
    expiresAt: { $gt: new Date() },
  }).lean();
  return (doc as IAuthHandoff | null) ?? null;
}
