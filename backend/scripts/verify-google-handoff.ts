/**
 * Google sign-in without a session token in the URL, and linking only with proof.
 *
 * Real Express app, real (in-memory) MongoDB; Google's token and userinfo
 * endpoints are answered here, so every case — new account, linked account,
 * existing password account, a different email, a reused or expired code — can
 * be driven exactly.
 *
 *   npm run verify:google        (from backend/)
 */
import './testEnv';
import './testEnvGoogle';

import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

import { createApp } from '../src/app';
import { connectDb, disconnectDb } from '../src/lib/db';
import { AuthHandoff } from '../src/models/AuthHandoff';
import { User } from '../src/models/User';
import crypto from 'node:crypto';

import { challengeFor, issueLoginCode, LOGIN_CODE_TTL_MS } from '../src/services/authHandoff';
import { signState } from '../src/services/google';

// Everything the API writes to the console during the run, so the end can
// prove no code, ticket, verifier or session ever reached a log line.
const logged: string[] = [];
for (const k of ['log', 'info', 'warn', 'error'] as const) {
  const orig = console[k].bind(console);
  console[k] = (...a: unknown[]) => {
    logged.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
    orig(...a);
  };
}
const secrets = new Set<string>();
const keep = <T extends string | null | undefined>(v: T): T => {
  if (v) secrets.add(v);
  return v;
};
// The browser's half of the binding: a verifier it keeps, a challenge it sends.
const newVerifier = () => keep(crypto.randomBytes(32).toString('base64url'))!;
const V = newVerifier();
const C = challengeFor(V);

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = '') {
  if (condition) {
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } else {
    failed++;
    console.log(`  \x1b[31m✗ ${name}\x1b[0m${detail ? ` — ${detail}` : ''}`);
  }
}

/* ---- a stand-in for Google: each auth code names a profile ---- */
type Profile = { sub: string; email: string; email_verified: boolean; name: string; picture?: string };
const PROFILES: Record<string, Profile> = {
  newbie: { sub: 'g-newbie', email: 'newbie@example.com', email_verified: true, name: 'New Person' },
  owner: { sub: 'g-owner', email: 'owner@example.com', email_verified: true, name: 'Owner', picture: 'https://lh3.googleusercontent.com/a/x' },
  other: { sub: 'g-other', email: 'owner@example.com', email_verified: true, name: 'Someone else' },
  linked2: { sub: 'g-linked', email: 'linked@example.com', email_verified: true, name: 'Linked' },
  intruder: { sub: 'g-intruder', email: 'taken@example.com', email_verified: true, name: 'Intruder' },
  relay: { sub: 'g-relay', email: 'x7k2p9@privaterelay.appleid.com', email_verified: true, name: 'Hidden Email' },
  unverified: { sub: 'g-unv', email: 'unv@example.com', email_verified: false, name: 'Unverified' },
};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const code = new URLSearchParams(String(init?.body)).get('code') ?? '';
    if (!PROFILES[code]) return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
    return new Response(JSON.stringify({ access_token: `at-${code}` }), { status: 200 });
  }
  if (url.startsWith('https://www.googleapis.com/oauth2/v3/userinfo')) {
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    const p = PROFILES[auth.replace('Bearer at-', '')];
    return p ? new Response(JSON.stringify(p), { status: 200 }) : new Response('{}', { status: 401 });
  }
  return realFetch(input as string, init);
}) as typeof fetch;

async function run() {
  const mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri());
  const app = createApp();

  const startState = async (next?: string, challenge: string = C) => {
    const q = new URLSearchParams({ challenge });
    if (next) q.set('next', next);
    const res = await request(app).get(`/api/auth/google?${q}`);
    return new URL(res.headers.location).searchParams.get('state') ?? '';
  };
  const callbackWith = async (who: string, state: string) => {
    const res = await request(app).get(`/api/auth/google/callback?code=${who}&state=${encodeURIComponent(state)}`);
    const loc = new URL(res.headers.location ?? 'http://x/');
    // Code and ticket travel after '#'; fold them into `frag` for the checks.
    const frag = new URLSearchParams(loc.hash.slice(1));
    keep(frag.get('code'));
    keep(frag.get('google_link'));
    return Object.assign(loc, { frag });
  };
  const callback = async (who: string, next?: string, challenge: string = C) => callbackWith(who, await startState(next, challenge));
  const exchange = async (code: unknown, verifier: unknown = V) => {
    const res = await request(app).post('/api/auth/google/exchange').send({ code, verifier });
    keep(res.body?.data?.token);
    return res;
  };
  const link = (token: string | null, ticket: unknown, verifier: unknown = V) => {
    const req = request(app).post('/api/auth/google/link');
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.send({ ticket, verifier });
  };
  const me = (token: string) => request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
  const register = async (email: string, username: string) =>
    request(app).post('/api/auth/register').send({ email, username, displayName: username, password: 'supersecret1' });
  const login = async (email: string) =>
    (await request(app).post('/api/auth/login').send({ email, password: 'supersecret1' })).body?.data?.token as string;

  console.log('\nNEW GOOGLE ACCOUNT');
  {
    const loc = await callback('newbie', '/watchlist');
    const code = loc.frag.get('code') ?? '';
    check('callback lands on /auth/callback', loc.pathname === '/auth/callback', loc.toString());
    check('the URL carries a one-time code, not a session', /^[a-f0-9]{64}$/.test(code) && !loc.searchParams.has('token') && !/eyJ/.test(loc.toString()));
    check('the code is after #, so no server request log ever sees it', loc.search === '' && loc.hash.startsWith('#code='));
    check('only the hash is stored', (await AuthHandoff.countDocuments({ codeHash: code })) === 0 && (await AuthHandoff.countDocuments({ purpose: 'login' })) === 1);
    const r = await exchange(code);
    check('exchange → 200 with a session', r.status === 200 && typeof r.body?.data?.token === 'string', `${r.status}`);
    check('exchange keeps next and onboarding', r.body?.data?.next === '/watchlist' && r.body?.data?.onboarding === true);
    check('the session works', (await me(r.body.data.token)).body?.data?.user?.email === 'newbie@example.com');
    const again = await exchange(code);
    check('the same code a second time → 400', again.status === 400, `${again.status}`);
    check('…and the store is empty', (await AuthHandoff.countDocuments({ purpose: 'login' })) === 0);
  }

  console.log('\nCODES THAT MUST NOT WORK');
  {
    const u = await User.findOne({ email: 'newbie@example.com' });
    const expired = keep(await issueLoginCode(u!.id, { challenge: C }));
    await AuthHandoff.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    check('an expired code → 400', (await exchange(expired)).status === 400);
    check('a made-up code → 400', (await exchange('a'.repeat(64))).status === 400);
    check('a malformed code → 400', (await exchange({ $ne: null })).status === 400);
    check('no code → 400', (await exchange(undefined)).status === 400);
    const loc = await callback('newbie');
    const code = loc.frag.get('code')!;
    const [a, b] = await Promise.all([exchange(code), exchange(code)]);
    check('two exchanges racing with one code → exactly one succeeds', [a.status, b.status].sort().join(',') === '200,400', `${a.status},${b.status}`);
    const ticketAsLogin = await callback('linked2'); // creates; just to have a code
    const c2 = ticketAsLogin.frag.get('code')!;
    const asLink = await link((await exchange(c2)).body.data.token, c2);
    check('a login code cannot be used as a link ticket', asLink.status === 400, `${asLink.status}`);
  }

  console.log('\nBOUND TO THE SIGN-IN ATTEMPT THAT CREATED IT');
  {
    const noChallenge = await request(app).get('/api/auth/google');
    check('starting without a browser challenge is refused', new URL(noChallenge.headers.location).searchParams.get('error') === 'google_state');
    const bad = await request(app).get('/api/auth/google?challenge=short');
    check('a malformed challenge is refused', new URL(bad.headers.location).searchParams.get('error') === 'google_state');
    const unbound = await callbackWith('newbie', signState('/x'));
    check('a state with no challenge in it (an old or forged one) issues no code', unbound.searchParams.get('error') === 'google_state' && !unbound.frag.has('code'));
    const code = (await callback('newbie')).frag.get('code')!;
    const thief = await exchange(code, newVerifier());
    check('another session holding the code, without the verifier → 400', thief.status === 400 && !thief.body?.data?.token, `${thief.status}`);
    check('no verifier at all → 400', (await exchange(code, null)).status === 400);
    check('a malformed verifier → 400', (await exchange(code, { $ne: null })).status === 400);
    const owner = await exchange(code);
    check('…the thief did not burn it: the starting browser still signs in once', owner.status === 200);
    check('…and only once', (await exchange(code)).status === 400);
    const doc = await (async () => {
      const c = (await callback('newbie')).frag.get('code')!;
      const d = await AuthHandoff.findOne({ purpose: 'login' }).sort({ _id: -1 }).lean();
      await exchange(c);
      return d!;
    })();
    const ttl = doc.expiresAt.getTime() - (doc as unknown as { _id: { getTimestamp(): Date } })._id.getTimestamp().getTime();
    check(`a code is stored with a 60 s lifetime (${Math.round(ttl / 1000)} s)`, LOGIN_CODE_TTL_MS === 60_000 && ttl > 58_000 && ttl <= 61_000);
  }

  console.log('\nACCOUNT ALREADY LINKED TO GOOGLE');
  {
    const before = await User.findOne({ email: 'linked@example.com' }).lean();
    const loc = await callback('linked2');
    const r = await exchange(loc.frag.get('code'));
    check('signs straight in to the same account', r.status === 200 && r.body?.data?.user?.id === String(before!._id));
    check('onboarding flag only when unfinished', r.body?.data?.onboarding === true);
  }

  console.log('\nEXISTING WEBSITE ACCOUNT, SAME EMAIL, NOT LINKED');
  {
    const reg = await register('owner@example.com', 'owner_acct');
    const ownerId = reg.body?.data?.user?.id;
    const loc = await callback('owner', '/profile');
    const ticket = loc.frag.get('google_link') ?? '';
    check('Google is NOT linked silently: back to /signin with a link request', loc.pathname === '/signin' && /^[a-f0-9]{64}$/.test(ticket), loc.toString());
    check('no session in the URL, and the ticket is after #', !loc.searchParams.has('token') && !loc.searchParams.has('code') && !loc.searchParams.has('google_link'));
    check('next survives', loc.searchParams.get('next') === '/profile');
    check('the account is untouched until proof', !(await User.findById(ownerId).lean())!.googleId);
    const anon = await link(null, ticket);
    check('linking without signing in → 401', anon.status === 401, `${anon.status}`);
    const token = keep(await login('owner@example.com'));
    const otherBrowser = await link(token, ticket, newVerifier());
    check('the right account, but from a browser that did not start it → 400', otherBrowser.status === 400, `${otherBrowser.status}`);
    const linked = await link(token, ticket);
    check('after password sign-in, the link → 200', linked.status === 200, `${linked.status} ${JSON.stringify(linked.body)}`);
    const after = await User.findById(ownerId).lean();
    check('googleId attached and email verified', after!.googleId === 'g-owner' && after!.emailVerified === true);
    check('Google photo adopted only because there was none', after!.profilePhoto === 'https://lh3.googleusercontent.com/a/x');
    const reuse = await link(token, ticket);
    check('the ticket works once', reuse.status === 400);
    const next = await exchange((await callback('owner')).frag.get('code'));
    check('the next Google sign-in goes straight in, same account', next.status === 200 && next.body?.data?.user?.id === ownerId);
    check('the password still works', typeof (await login('owner@example.com')) === 'string');
  }

  console.log('\nA TICKET USED BY THE WRONG ACCOUNT');
  {
    await register('taken@example.com', 'taken_acct');
    await register('bystander@example.com', 'bystander');
    const ticket = (await callback('intruder')).frag.get('google_link');
    const wrong = await link(keep(await login('bystander@example.com')), ticket);
    check('a different signed-in account cannot take the link → 403', wrong.status === 403, `${wrong.status}`);
    check('neither account was changed', !(await User.findOne({ email: 'bystander@example.com' }).lean())!.googleId && !(await User.findOne({ email: 'taken@example.com' }).lean())!.googleId);
  }

  console.log('\nEMAIL ALREADY LINKED TO A DIFFERENT GOOGLE IDENTITY');
  {
    const loc = await callback('other');
    check('refused with google_other', loc.pathname === '/signin' && loc.searchParams.get('error') === 'google_other', loc.toString());
    check('the stored identity is not overwritten', (await User.findOne({ email: 'owner@example.com' }).lean())!.googleId === 'g-owner');
  }

  console.log('\nHIDDEN-EMAIL STYLE ADDRESS (stand-in for Apple until that route exists)');
  {
    const accounts = await User.countDocuments();
    const r = await exchange((await callback('relay')).frag.get('code'));
    check('a relay address becomes its own new account', r.status === 200 && r.body?.data?.user?.email === 'x7k2p9@privaterelay.appleid.com');
    check('…and attaches to nobody else', (await User.countDocuments()) === accounts + 1);
  }

  if (!process.argv.includes('--quick')) {
    console.log('\nREAL 60-SECOND EXPIRY (waits 61 s on the clock)');
    const code = (await callback('newbie')).frag.get('code')!;
    await new Promise((res) => setTimeout(res, 61_000));
    check('a code used 61 s after it was issued → 400', (await exchange(code)).status === 400);
  }

  console.log('\nUNVERIFIED GOOGLE EMAIL');
  {
    const loc = await callback('unverified');
    check('refused, no code issued', loc.searchParams.get('error') === 'google_unverified' && !loc.frag.has('code'));
  }

  console.log('\nLOGS');
  {
    const text = logged.join('\n');
    const leaked = [...secrets].filter((x) => x.length >= 20 && text.includes(x));
    check(`no code, ticket, verifier or session in ${logged.length} log lines (${secrets.size} values checked)`, leaked.length === 0, `${leaked.length} leaked`);
  }

  await disconnectDb();
  await mongo.stop();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
