import dotenv from 'dotenv';

import { readSmtp } from './smtp';
import { parseOrigins } from './origins';

dotenv.config();

/** FRONTEND_URL as a list; the first entry is canonical. See origins.ts. */
const frontendOrigins = parseOrigins(process.env.FRONTEND_URL);

/**
 * Central, typed access to environment. Kept in one place so nothing reads
 * process.env directly and every default is documented.
 *
 * The JWT secret has a dev fallback so the server boots locally without a
 * .env, but index.ts refuses to start in production without a real one.
 *
 * Every third-party integration degrades rather than crashes when its keys are
 * absent: the catalog routes answer 503 with a setup message, the AI advisor
 * says it isn't configured, uploads are rejected politely. That keeps the app
 * runnable with nothing but MONGODB_URI set.
 */
export const env = {
  port: Number(process.env.PORT) || 4000,
  nodeEnv: process.env.NODE_ENV ?? 'development',
  jwtSecret: process.env.JWT_SECRET || 'velvet_dev_insecure_secret_change_me',
  jwtExpiresIn: '7d',
  mongoUri: process.env.MONGODB_URI ?? '',
  frontendUrl: frontendOrigins[0],
  /** Every origin CORS and Socket.io accept: all of FRONTEND_URL. */
  frontendOrigins,
  /**
   * This API's own public origin. Google redirects the browser back here after
   * consent, so it must match the redirect URI registered in Google Cloud
   * Console exactly — including scheme, port and the absence of a trailing
   * slash. Behind a proxy or on a host this is the public URL, not the port
   * Express binds to.
   */
  apiUrl: (process.env.API_URL || 'http://localhost:4000').replace(/\/$/, ''),

  /**
   * Whether the deployment can run multi-document transactions, which need a
   * replica set. Atlas is one at every tier including the free M0, so this
   * defaults on; a bare `mongod` is not, and there a transaction throws
   * "Transaction numbers are only allowed on a replica set member or mongos".
   *
   * Set `SUPPORTS_TRANSACTIONS=false` on standalone Mongo. Follow writes then
   * fall back to sequential writes with compensation on failure, and drift is
   * repaired by scripts/reconcileCounters.ts.
   */
  supportsTransactions: process.env.SUPPORTS_TRANSACTIONS !== 'false',

  /* --- catalog: TMDB (films + series) --- */
  tmdbReadToken: process.env.TMDB_READ_TOKEN ?? '',
  tmdbApiKey: process.env.TMDB_API_KEY ?? '',

  /* --- catalog: IGDB (games), OAuth via Twitch --- */
  igdbClientId: process.env.IGDB_CLIENT_ID ?? '',
  igdbClientSecret: process.env.IGDB_CLIENT_SECRET ?? '',

  /* --- AI advisor --- */
  /**
   * Which provider backs the advisor. Both implementations live behind
   * `AIProvider` in src/lib/ai, so this is the only thing that chooses.
   *
   * Anything other than 'anthropic' resolves to Gemini — an unset or
   * misspelled value lands on the supported provider rather than silently
   * falling back to the one being retired.
   */
  aiProvider: process.env.AI_PROVIDER === 'anthropic' ? 'anthropic' : 'gemini',

  /* Gemini — the current provider. */
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  /**
   * Pinned, never a `-latest` alias: an alias moves the model under a running
   * deployment and the first sign is changed answers.
   *
   * 3.6 rather than the newer 3.7: measured on this project, 3.7-flash returned
   * 503 "experiencing high demand" on most calls and needed retries to land at
   * all, while 3.6-flash answered every call first time. 3.7 is faster when it
   * responds — revisit the pin once its capacity settles.
   */
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.6-flash',
  /**
   * A second pinned model, tried only when the first cannot serve the request
   * at all — a 429 or a 503, never a refusal and never a bad request.
   *
   * The pin exists so answers do not move under a running deployment, and this
   * does not undo it: the fallback is an exact id, it is logged on every call
   * that uses it, and it is reached only when the alternative is no answer.
   * The free tier's per-day quota is **per model** (20 on this key), so when
   * the pinned model is spent the second one is usually the difference between
   * a working advisor and a dead one for the rest of the day.
   *
   * A comma-separated list of exact ids, tried in order. The default used to
   * be the pinned model itself, which meant production had no fallback at all:
   * when gemini-3.6-flash stalled (measured December 2026: no first word within
   * 45s, twice, called directly), the hedge had nothing to ask. The two lite
   * models started in 0.7-1.1s on the same key at the same moment.
   *
   * Set it to the same value as GEMINI_MODEL, or to an empty string, to turn
   * the fallback off.
   */
  geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL ?? 'gemini-3.5-flash-lite,gemini-3.1-flash-lite',

  /* Anthropic — retained behind the flag until the migration is signed off. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? '',
  /* The spec names claude-sonnet-4-6. Overridable so the model can move
     without a code change — claude-sonnet-5 is the newer Sonnet. */
  anthropicModel: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-6',
  /**
   * Daily advisor allowance per account. Velvet is free and has no paid tier,
   * so this cap is the only thing bounding what the model costs the operator —
   * accounts with `isPro` set by hand are the sole exemption.
   */
  aiFreeDailyMessages: Number(process.env.AI_FREE_DAILY_MESSAGES) || 25,

  /* --- uploads --- */
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME ?? '',
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY ?? '',
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET ?? '',

  /* --- sign in with Google --- */
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  /**
   * The exact redirect URI sent to Google, overriding the derived default.
   *
   * Google compares this against the registered list byte for byte, and its
   * mismatch error never says what it expected — so rather than force the
   * console to match the code, this lets the code match whatever the console
   * already has. Both callback paths are served, so either spelling works.
   *
   * Leave unset and it derives from `apiUrl`.
   */
  googleCallbackUrl: process.env.GOOGLE_CALLBACK_URL || process.env.GOOGLE_REDIRECT_URI || '',

  /* --- transactional email --- */
  /**
   * SMTP, through Nodemailer — the primary transport. Held as the raw strings:
   * `config/smtp.ts` decides whether they describe a usable server, and names
   * a wrong variable without ever repeating its value.
   *
   * Server-side only. None of these may reach a client, a Mongo document or a
   * log line; `services/emailService.ts` is the only thing that reads them.
   */
  smtp: {
    host: process.env.SMTP_HOST ?? '',
    port: process.env.SMTP_PORT ?? '',
    secure: process.env.SMTP_SECURE ?? '',
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    fromName: process.env.EMAIL_FROM_NAME ?? '',
    fromAddress: process.env.EMAIL_FROM_ADDRESS ?? '',
  },
  /**
   * The frontend origin links inside emails point at. Separate from
   * FRONTEND_URL — that one is the CORS allow-list, and the two can differ —
   * but falls back to it, so most deployments never set this.
   */
  appUrl: (process.env.APP_URL || frontendOrigins[0]).replace(/\/+$/, ''),

  /** Resend — the previous transport, used only while SMTP is not ready. */
  resendApiKey: process.env.RESEND_API_KEY ?? '',
  /**
   * Resend will only deliver from a domain you have verified. Until one is set
   * up, `onboarding@resend.dev` works but can only reach the address that owns
   * the Resend account — enough to test the flow, not to sign anyone else up.
   */
  emailFrom: process.env.EMAIL_FROM || 'Velvet <onboarding@resend.dev>',
} as const;

export const isProd = env.nodeEnv === 'production';
export const isTest = env.nodeEnv === 'test';
/**
 * Exactly `development` — not test, not staging. An unset NODE_ENV counts,
 * because `npm run dev` sets none; that is why the Dockerfile's explicit
 * `NODE_ENV=production` matters to anything gated on this.
 */
export const isDev = env.nodeEnv === 'development';

/** Per-integration readiness, so each route can answer honestly. */
export const configured = {
  tmdb: () => Boolean(env.tmdbReadToken || env.tmdbApiKey),
  igdb: () => Boolean(env.igdbClientId && env.igdbClientSecret),
  /* Readiness of whichever provider is selected — the advisor's 503 has to
     describe the provider actually in use, not the one that happens to have a
     key lying around. */
  ai: () =>
    env.aiProvider === 'anthropic' ? Boolean(env.anthropicApiKey) : Boolean(env.geminiApiKey),
  cloudinary: () =>
    Boolean(env.cloudinaryCloudName && env.cloudinaryApiKey && env.cloudinaryApiSecret),
  google: () => Boolean(env.googleClientId && env.googleClientSecret),
  /* Ready only when every required SMTP value is present and valid. */
  smtp: () => readSmtp(env.smtp).status === 'ready',
  resend: () => Boolean(env.resendApiKey),
  /* Can any email go out at all — SMTP, or the Resend fallback. */
  email: () => configured.smtp() || configured.resend(),
};
