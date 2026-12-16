import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { env } from '../config/env';
import { AIChatMessage } from '../models/AIChatMessage';
import { Rating } from '../models/Rating';
import { User, type ContentType } from '../models/User';
import { WatchlistItem } from '../models/WatchlistItem';
import {
  AiBlockedError,
  AiNotConfiguredError,
  AiTimeoutError,
  askAdvisorStream,
  capacityOutage,
  extractTitles,
  followUps,
  supportsVoice,
  supportsVision,
  identifyMedia,
  transcribe,
  type Outage,
  type TasteProfile,
} from '../lib/ai';
import { isValidAudioDataUrl, stripMimeParams } from '../services/cloudinary';
import * as tmdb from '../services/tmdb';
import * as igdb from '../services/igdb';
import { GAME_GENRES } from '../services/gameGenres';
import { POSTER_ASPECT, type AdvisorMedia } from '../services/catalogTypes';
import {
  dislikedTitles,
  lovedTitles,
  recentTitles,
  typeMix,
  userStats,
} from '../services/stats';
import { watchlistSignal } from '../services/watchlistSignals';
import {
  fallbackReply,
  groundingPrompt,
  matchCandidate,
  parseRequest,
  retrieve,
  type Retrieval,
  type Signals,
} from '../services/advisorRetrieval';
import { fail, ok } from '../utils/http';
import { guessLanguage, identifyStrings, type IdentifySource } from '../lib/ai/identify';
import {
  fetchInstagramPreview,
  fetchPreviewImage,
  parseInstagramUrl,
  verifyCandidates,
} from '../services/mediaIdentify';
import { clean, str } from '../utils/validation';

/**
 * The AI advisor.
 *
 * One user message costs one model call, which is what the daily quota counts.
 * Follow-up chips are derived locally for the same reason.
 */

/** Same ceiling a typed question gets, applied to a transcript too. */
const MAX_ADVISOR_MESSAGE = 2000;

/** How many prior turns to replay as context. */
const HISTORY_TURNS = 10;

/* -------------------------------- quota ---------------------------------- */

interface QuotaState {
  allowed: boolean;
  /** Remaining messages after this one; null when uncapped. */
  remaining: number | null;
}

/**
 * Checks and consumes one message from the daily allowance.
 *
 * The counter resets lazily on first use of a new day rather than on a cron:
 * a scheduled job would have to run in every deployment, and the reset only
 * matters at the moment someone asks.
 */
async function consumeQuota(userId: string): Promise<QuotaState> {
  const user = await User.findById(userId).select('isPro aiMessagesUsedToday aiMessagesResetAt');
  if (!user) return { allowed: false, remaining: 0 };

  // `isPro` is no longer purchasable — it is a flag set by hand on the account
  // to lift the cap for the operator or a trusted user.
  if (user.isPro) return { allowed: true, remaining: null };

  const today = new Date().toISOString().slice(0, 10);
  const resetDay = new Date(user.aiMessagesResetAt ?? 0).toISOString().slice(0, 10);
  const used = resetDay === today ? user.aiMessagesUsedToday : 0;

  if (used >= env.aiFreeDailyMessages) return { allowed: false, remaining: 0 };

  await User.updateOne(
    { _id: userId },
    { $set: { aiMessagesUsedToday: used + 1, aiMessagesResetAt: new Date() } },
  );

  return { allowed: true, remaining: Math.max(0, env.aiFreeDailyMessages - (used + 1)) };
}

/**
 * Gives one message back.
 *
 * Used when a request consumed its allowance and then turned out not to be a
 * question — a recording with no intelligible speech in it. The user should
 * not lose a message to that, but the allowance still has to be taken *first*,
 * because the model call that discovers the silence has already been paid for
 * by then.
 *
 * Guarded twice in the filter rather than read-modify-write: `$gt: 0` stops it
 * going negative under concurrent requests, and `isPro` accounts are skipped
 * because nothing was incremented for them in the first place.
 */
async function refundQuota(userId: string): Promise<void> {
  await User.updateOne(
    { _id: userId, isPro: { $ne: true }, aiMessagesUsedToday: { $gt: 0 } },
    { $inc: { aiMessagesUsedToday: -1 } },
  );
}

/* ------------------------------- profile --------------------------------- */

/** Assembles everything the system prompt interpolates about this person. */
async function tasteProfile(userId: string): Promise<TasteProfile | null> {
  const user = await User.findById(userId).lean();
  if (!user) return null;

  /**
   * All six in parallel. They are independent reads against indexed
   * collections, and running them in series would put six round trips on the
   * front of every advisor turn for no benefit.
   */
  const [stats, recent, loved, disliked, mix, watchlist] = await Promise.all([
    userStats(userId),
    recentTitles(userId, 10),
    lovedTitles(userId, 8),
    dislikedTitles(userId, 6),
    typeMix(userId),
    watchlistSignal(userId, 10),
  ]);

  return {
    displayName: user.displayName,
    age: user.age,
    gender: user.gender,
    favouriteGenres: user.favouriteGenres ?? [],
    favouriteMood: user.favouriteMood,
    watchHistoryCount: stats.films,
    avgRating: stats.avgRating,
    recentWatches: recent,
    loved,
    disliked,
    // Already computed by `userStats` and previously thrown away — this is
    // observed behaviour, where `favouriteGenres` is what they said at signup.
    observedGenres: stats.genreBreakdown.slice(0, 6),
    typeMix: mix,
    watchlist: watchlist.saved,
    inProgress: watchlist.inProgress,
  };
}

/* ------------------------------ title links ------------------------------ */

/** At most this many posters ride along with one reply. Three, so "show me
 *  every Marvel poster" answers with a reply rather than a wall. */
const MAX_ADVISOR_MEDIA = 3;

/**
 * Rewrites the `[[Title]]` markers the advisor emits into `[[Title|type|id]]`, so
 * the client can turn each recommendation into a link to its detail page.
 *
 * Resolution is a catalogue search per distinct title, run in parallel and
 * served from the TMDB client's cache in most cases. A title that doesn't
 * resolve is left as a bare `[[Title]]` — the client renders those as a search
 * link, which is better than a dead link to a guessed id.
 *
 * Also returns the artwork for those same resolutions. One pass, one search
 * per title: the poster is a field of a response this already makes, so
 * attaching it costs no extra call of any kind — and no model call at all.
 */
async function linkTitles(text: string): Promise<{ text: string; media: AdvisorMedia[] }> {
  const titles = extractTitles(text);
  if (!titles.length) return { text, media: [] };

  const resolved = await Promise.all(
    titles.map(async (title) => {
      try {
        const hits = await tmdb.search(title, 'all');
        // Prefer an exact case-insensitive title match; the first hit is a
        // reasonable fallback since TMDB orders by relevance.
        const exact = hits.find((h) => h.title.toLowerCase() === title.toLowerCase());
        return { title, best: exact ?? hits[0] ?? null };
      } catch {
        return { title, best: null };
      }
    }),
  );

  let out = text;
  for (const { title, best } of resolved) {
    if (!best) continue;
    // Replace every occurrence of this exact marker.
    out = out.split(`[[${title}]]`).join(`[[${title}|${best.type}|${best.id}]]`);
  }

  /**
   * Artwork, from the search that just happened.
   *
   * `extractTitles` returns distinct titles in document order, so the posters
   * arrive in the order the reply names them — image one is the film mentioned
   * first, which is the only ordering a reader can follow.
   *
   * Deduped on the resolved `(type, id)` rather than the title string: two
   * different spellings of one film are one poster, while "Dune" and "Dune:
   * Part Two" stay separate. A title that did not resolve, or resolved to a
   * catalogue row with no poster, contributes nothing and the prose stands on
   * its own — nothing here ever invents a URL.
   */
  const media: AdvisorMedia[] = [];
  const seen = new Set<string>();

  for (const { best } of resolved) {
    if (media.length >= MAX_ADVISOR_MEDIA) break;
    if (!best?.posterUrl) continue;

    const key = `${best.type}:${best.id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    media.push({
      contentId: best.id,
      contentType: best.type,
      title: best.title,
      url: best.posterUrl,
      kind: 'poster',
      aspect: POSTER_ASPECT,
    });
  }

  return { text: out, media };
}

/**
 * What to tell the user when the provider cannot serve the request.
 *
 * Both sentences are true statements about the server, not about them, and
 * neither invites a retry that cannot work. The hours are rounded up: "resets
 * in 1 hour" at 61 minutes would be a promise the clock does not keep.
 */
function outageMessage(outage: Outage): string {
  if (outage.kind !== 'quota') {
    return 'The advisor is in heavy demand right now. Try again in a moment.';
  }
  const hours = outage.retryAfterMs ? Math.ceil(outage.retryAfterMs / 3_600_000) : 0;
  const when = hours > 0 ? ` It resets in about ${hours} hour${hours === 1 ? '' : 's'}.` : '';
  return `The advisor has used up this server's model quota for today.${when}`;
}

/* --------------------------------- chat ---------------------------------- */

/**
 * How a turn is answered, shared by the streaming route and the JSON route.
 *
 * The question and a `pending` answer are written before any model call, so a
 * reload during the wait restores both, and a request that dies (a deploy, a
 * crash) is found later and offered as a retry instead of vanishing. A retry
 * carries the same `requestId` and reuses the stored question: one question,
 * one row, however many attempts.
 */

/** A pending answer older than this belongs to a request that died. */
const STALE_PENDING_MS = 2 * 60_000;
const REQUEST_ID_RE = /^[\w-]{8,64}$/;

type Emit = (event: string, data: unknown) => void;

type ErrorInfo = { code: string; message: string; retryable: boolean };

/** Sorts a failure into the category the client and the log use. */
function categorise(err: unknown): ErrorInfo {
  if (err instanceof AiTimeoutError) {
    return { code: 'timeout', message: 'The advisor took too long to answer. Try again in a moment.', retryable: true };
  }
  if (err instanceof AiNotConfiguredError) return { code: 'unavailable', message: err.message, retryable: false };
  const outage = capacityOutage(err);
  if (outage) return { code: outage.kind, message: outageMessage(outage), retryable: outage.kind === 'busy' };
  if (err instanceof AiBlockedError) return { code: 'blocked', message: err.message, retryable: false };
  return { code: 'error', message: 'The advisor could not reply just now. Try again.', retryable: true };
}

/** The signals retrieval ranks and filters with — ids, not titles. */
async function retrievalSignals(userId: string, profile: TasteProfile): Promise<Signals> {
  const [rated, saved] = await Promise.all([
    Rating.find({ userId }).select('contentId contentType').lean(),
    WatchlistItem.find({ userId }).select('contentId contentType').lean(),
  ]);
  const mix = profile.typeMix ?? { movie: 0, series: 0, game: 0 };
  const total = mix.movie + mix.series + mix.game;
  const top = (Object.entries(mix) as [ContentType, number][]).sort((a, b) => b[1] - a[1])[0];
  return {
    rated: new Set(rated.map((r) => `${r.contentType}:${r.contentId}`)),
    watchlist: new Set(saved.map((w) => `${w.contentType}:${w.contentId}`)),
    genres: [...(profile.observedGenres ?? []).map((g) => g.genre), ...profile.favouriteGenres],
    dominantType: total >= 5 && top && top[1] / total >= 0.6 ? top[0] : null,
  };
}

/** The model's sentence about one pick, for its card. */
function reasonFor(text: string, title: string): string {
  const line = text.split('\n').find((l) => l.includes(`[[${title}`)) ?? '';
  const plain = line
    .replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/^\s*(\d+[.)]|[-•])\s*/, '')
    .trim();
  const after = plain.includes(' — ') ? plain.slice(plain.indexOf(' — ') + 3) : plain.includes(': ') ? plain.slice(plain.indexOf(': ') + 2) : plain;
  const sentence = after.split(/(?<=[.!?])\s/)[0] ?? after;
  return sentence.length > 160 ? `${sentence.slice(0, 157)}…` : sentence;
}

/**
 * Links and cards for a grounded answer.
 *
 * A marker naming a retrieved candidate links to that candidate's id. When
 * there are candidates, nothing else is linked. When retrieval found none, a
 * marker is looked up like before, and — when the user set a runtime limit —
 * kept only if its runtime is known to satisfy it. Anything unverifiable loses
 * its brackets and gets no card: the prose may mention it, the UI never links a
 * guess.
 */
async function linkGrounded(text: string, retrieval: Retrieval | null): Promise<{ text: string; media: AdvisorMedia[] }> {
  if (!retrieval) {
    const plain = await linkTitles(text);
    return { text: plain.text, media: plain.media.map((m) => ({ ...m, reason: reasonFor(text, m.title) })) };
  }
  const titles = extractTitles(text);
  const limit = Math.max(MAX_ADVISOR_MEDIA, Math.min(5, retrieval.request.count));
  let out = text;
  const media: AdvisorMedia[] = [];
  const seen = new Set<string>();

  const resolved = await Promise.all(
    titles.map(async (title) => {
      const hit = matchCandidate(title, retrieval.candidates);
      if (hit) return { title, id: hit.id, type: hit.type, name: hit.title, poster: hit.posterUrl, year: hit.year, runtime: hit.runtimeMinutes };
      // With matches on the table, only they are verified for this request:
      // a title the model brought from elsewhere was never checked against the
      // genre, kind or year asked for, so it stays plain text.
      if (retrieval.candidates.length) return { title, id: null };
      try {
        const hits = await tmdb.search(title, retrieval.request.types.length === 1 && retrieval.request.types[0] !== 'game' ? retrieval.request.types[0] : 'all');
        const best = hits.find((h) => h.title.toLowerCase() === title.toLowerCase()) ?? null;
        if (!best || best.type === 'game') return { title, id: null };
        let runtime: number | null = null;
        if (retrieval.request.maxRuntime !== null) {
          const d = await tmdb.getDetail(best.id, best.type);
          runtime = d?.runtimeMinutes ?? null;
          if (runtime === null || runtime > retrieval.request.maxRuntime) return { title, id: null };
        }
        return { title, id: best.id, type: best.type, name: best.title, poster: best.posterUrl, year: best.year, runtime };
      } catch {
        return { title, id: null };
      }
    }),
  );

  for (const r of resolved) {
    if (!r.id) {
      out = out.split(`[[${r.title}]]`).join(r.title);
      continue;
    }
    out = out.split(`[[${r.title}]]`).join(`[[${r.title}|${r.type}|${r.id}]]`);
    const k = `${r.type}:${r.id}`;
    if (media.length < limit && r.poster && !seen.has(k)) {
      seen.add(k);
      media.push({
        contentId: r.id,
        contentType: r.type!,
        title: r.name!,
        url: r.poster,
        kind: 'poster',
        aspect: POSTER_ASPECT,
        year: r.year ?? null,
        runtimeMinutes: r.runtime ?? null,
        reason: reasonFor(text, r.title),
      });
    }
  }
  return { text: out, media };
}

/** Cards for a fallback reply: the verified candidates themselves. */
function fallbackMedia(r: Retrieval): AdvisorMedia[] {
  return r.candidates
    .slice(0, r.request.count)
    .filter((c) => c.posterUrl)
    .map((c) => ({
      contentId: c.id,
      contentType: c.type,
      title: c.title,
      url: c.posterUrl!,
      kind: 'poster' as const,
      aspect: POSTER_ASPECT,
      year: c.year,
      runtimeMinutes: c.runtimeMinutes,
      reason: c.genres.slice(0, 2).join(' · '),
    }));
}

const short = (id: string) => id.slice(-8);

/**
 * Answers one stored question into its stored pending answer.
 *
 * Every outcome ends with the answer row updated — complete, complete from
 * catalogue matches (`fallback`), or failed with a category — so nothing is
 * left pending by a failure this code can see. Returns the final row.
 */
async function answerTurn(opts: {
  userId: string;
  profile: TasteProfile;
  conversationId: string | null;
  question: string;
  answerId: string;
  filmContext?: string;
  timeZone?: string;
  route: string;
  emit?: Emit;
}): Promise<{ row: Record<string, unknown>; error: ErrorInfo | null; model?: string }> {
  const t0 = Date.now();
  const stage: Record<string, number | string> = {};
  const request = parseRequest(opts.question);
  // Asked from a title page: it is about that title, unless it plainly asks
  // for other picks.
  if (opts.filmContext && !request.likeTitle && !/\b(recommend|suggest|similar|alternatives?)\b/i.test(opts.question)) {
    request.intent = 'chat';
  }
  stage.intent = request.intent;
  let retrieval: Retrieval | null = null;
  let streamed = '';

  try {
    /* History and retrieval are independent: run together. */
    const [history, grounding] = await Promise.all([
      AIChatMessage.find({
        userId: opts.userId,
        conversationId: opts.conversationId,
        status: { $ne: 'failed' },
        content: { $ne: '' },
        _id: { $ne: opts.answerId },
      })
        .sort({ createdAt: -1 })
        .limit(HISTORY_TURNS)
        .select('role content')
        .lean(),
      request.intent === 'recommend'
        ? (async () => {
            const t = Date.now();
            const signals = await retrievalSignals(opts.userId, opts.profile);
            retrieval = await retrieve(request, signals);
            stage.retrieve = Date.now() - t;
            stage.cands = retrieval.candidates.length;
            return groundingPrompt(retrieval);
          })()
        : Promise.resolve(undefined),
    ]);
    // The current question is the last user turn in history; the model gets it separately.
    const prior = history.reverse().map((h) => ({ role: h.role, content: h.content }));
    if (prior.length && prior[prior.length - 1].role === 'user' && prior[prior.length - 1].content === opts.question) prior.pop();

    const tGen = Date.now();
    const reply = await askAdvisorStream({
      profile: opts.profile,
      history: prior,
      message: opts.question,
      filmContext: opts.filmContext,
      timeZone: opts.timeZone,
      grounding,
      onDelta: (d) => {
        streamed += d;
        opts.emit?.('delta', { text: d });
      },
      onModel: (m) => (stage.model = m),
    });
    stage.first = reply.firstTextMs ?? -1;
    stage.gen = Date.now() - tGen;

    const tLink = Date.now();
    const { text, media } = await linkGrounded(reply.text, retrieval);
    stage.link = Date.now() - tLink;

    const row = await AIChatMessage.findByIdAndUpdate(
      opts.answerId,
      { $set: { content: text, media, suggestions: followUps(reply.text, opts.profile), status: 'complete', error: null, fallback: false } },
      { new: true },
    );
    stage.total = Date.now() - t0;
    console.log(`ai req=${short(opts.answerId)} route=${opts.route} ${fmt(stage)} outcome=ok`);
    return { row: row!.toJSON(), error: null, model: typeof stage.model === 'string' ? stage.model : undefined };
  } catch (err) {
    const info = categorise(err);
    stage.total = Date.now() - t0;
    console.warn(`ai req=${short(opts.answerId)} route=${opts.route} ${fmt(stage)} outcome=${info.code}`);
    if (info.code === 'error') console.error('ai chat error:', err instanceof Error ? err.message : err);

    // Verified catalogue matches are still a useful answer when the model is not.
    const r = retrieval as Retrieval | null;
    if (r && r.candidates.length && info.code !== 'blocked') {
      const text = fallbackReply(r);
      const linked = await linkGrounded(text, r);
      const row = await AIChatMessage.findByIdAndUpdate(
        opts.answerId,
        {
          $set: {
            content: linked.text,
            media: fallbackMedia(r),
            suggestions: [],
            status: 'complete',
            fallback: true,
            error: { code: info.code, message: info.message },
          },
        },
        { new: true },
      );
      return { row: row!.toJSON(), error: info };
    }
    const row = await AIChatMessage.findByIdAndUpdate(
      opts.answerId,
      { $set: { status: 'failed', content: '', error: { code: info.code, message: info.message } } },
      { new: true },
    );
    void streamed;
    return { row: row ? row.toJSON() : { id: opts.answerId, status: 'failed' }, error: info };
  }
}

const fmt = (s: Record<string, number | string>) =>
  Object.entries(s)
    .map(([k, v]) => (typeof v === 'number' && k !== 'cands' ? `${k}=${v}ms` : `${k}=${v}`))
    .join(' ');

/**
 * Finds or creates the stored turns for one question.
 *
 * - New `requestId`: the question and a pending answer are written now.
 * - Known, answer complete: returned as is (`state: 'done'`), no new charge.
 * - Known, answer pending and fresh: `state: 'pending'` — someone is already
 *   answering it (a double submit, or the same account on another device).
 * - Known, answer failed or stale: reset to pending and answered again.
 */
const isDuplicateKey = (err: unknown) => (err as { code?: number } | null)?.code === 11000;

async function prepareTurns(userId: string, conversationId: string | null, requestId: string, question: string) {
  // A few passes, because a concurrent request with the same id can be
  // part-way through writing. The unique index is what settles the race.
  for (let pass = 0; pass < 4; pass += 1) {
    const existing = await AIChatMessage.find({ userId, requestId }).sort({ createdAt: 1 });
    const asked = existing.find((m) => m.role === 'user');
    const answer = existing.find((m) => m.role === 'assistant');

    if (asked && answer) {
      if (answer.status === 'complete' && !answer.fallback) return { state: 'done' as const, asked, answer };
      // Claimed in one write, so two retries racing cannot both run the model.
      const claimed = await AIChatMessage.findOneAndUpdate(
        {
          _id: answer._id,
          $or: [
            { status: 'failed' },
            { status: 'complete', fallback: true },
            { status: 'pending', updatedAt: { $lt: new Date(Date.now() - STALE_PENDING_MS) } },
          ],
        },
        { $set: { status: 'pending', error: null, content: '', fallback: false, media: [] } },
        { new: true },
      );
      if (claimed) return { state: 'retry' as const, asked, answer: claimed };
      const now = (await AIChatMessage.findById(answer._id)) ?? answer;
      return { state: now.status === 'complete' && !now.fallback ? ('done' as const) : ('pending' as const), asked, answer: now };
    }

    // Half-written by another request: give it a moment, then fill the gap.
    if ((asked || answer) && pass === 0) {
      await new Promise((r) => setTimeout(r, 150));
      continue;
    }

    try {
      const now = Date.now();
      const madeAsked =
        asked ??
        (await AIChatMessage.create({
          userId, role: 'user', content: question, conversationId, requestId, status: 'complete', createdAt: new Date(now),
        }));
      const madeAnswer =
        answer ??
        (await AIChatMessage.create({
          userId, role: 'assistant', content: '', conversationId, requestId, status: 'pending', createdAt: new Date(now + 1),
        }));
      return { state: 'new' as const, asked: madeAsked, answer: madeAnswer };
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
      // Another request with this id wrote first: read what it wrote.
    }
  }
  throw new Error('prepareTurns: the question could not be settled');
}

/**
 * POST /api/ai/chat/stream — a typed question, answered as Server-Sent Events.
 *
 * Events: `accepted` (the stored question and the pending answer's id),
 * `delta` (text as it arrives), `done` (the final answer, links and cards
 * resolved), `pending` (already being answered elsewhere), `error`.
 * Everything that can be refused before any work is a plain JSON error.
 *
 * The work does not stop if the browser goes away: the answer is still
 * written, and the next history read shows it.
 */
/**
 * A spoken question is paid for when it is transcribed, and the words are then
 * sent as text under the same requestId. That send must not be charged again,
 * so the paid id is remembered here for a while. In memory: after a restart
 * the send is charged normally, which costs the user one message, never us.
 */
const PREPAID_MS = 10 * 60_000;
const prepaid = new Map<string, { until: number; transcript: string }>();
function markPrepaid(userId: string, requestId: string, transcript: string): void {
  const now = Date.now();
  for (const [k, v] of prepaid) if (v.until < now) prepaid.delete(k);
  prepaid.set(`${userId}:${requestId}`, { until: now + PREPAID_MS, transcript });
}
function takePrepaid(userId: string, requestId: string): boolean {
  const key = `${userId}:${requestId}`;
  const v = prepaid.get(key);
  prepaid.delete(key);
  return v !== undefined && v.until >= Date.now();
}
/**
 * The transcript already paid for under this id, if any. The client sends a
 * new id with every new clip and the same id when retrying one, so a retry
 * whose first response was lost gets its words back without a second model
 * call or a second charge.
 */
function paidTranscript(userId: string, requestId: string): string | null {
  const v = prepaid.get(`${userId}:${requestId}`);
  return v && v.until >= Date.now() ? v.transcript : null;
}

export async function chatStream(req: Request, res: Response): Promise<Response | void> {
  const userId = req.user!.userId;
  let consumed = false;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const question = clean(body.message, MAX_ADVISOR_MESSAGE);
  if (!question) return fail(res, 'Ask me something first', 422);
  const requestId = typeof body.requestId === 'string' && REQUEST_ID_RE.test(body.requestId) ? body.requestId : `srv-${new Types.ObjectId().toString()}`;

  const tStart = Date.now();
  try {
    const [user, profile] = await Promise.all([User.findById(userId).select('aiConversationId').lean(), tasteProfile(userId)]);
    if (!user || !profile) return fail(res, 'User not found', 404);
    const conversationId = user.aiConversationId ?? null;

    // A known request costs nothing to report on; only new work is charged.
    const known = await AIChatMessage.findOne({ userId, requestId, role: 'assistant' }).select('status fallback updatedAt').lean();
    const willWork = !known || known.status === 'failed' || known.fallback || (known.status === 'pending' && Date.now() - new Date(known.updatedAt).getTime() >= STALE_PENDING_MS);
    let remaining: number | null = null;
    if (willWork && !takePrepaid(userId, requestId)) {
      const quota = await consumeQuota(userId);
      if (!quota.allowed) {
        return fail(res, `That's your ${env.aiFreeDailyMessages} advisor messages for today — the count resets tomorrow.`, 429);
      }
      consumed = true;
      remaining = quota.remaining;
    }

    const turns = await prepareTurns(userId, conversationId, requestId, question);

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    let open = true;
    res.on('close', () => (open = false));
    const emit: Emit = (event, data) => {
      if (open && !res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    const beat = setInterval(() => open && !res.writableEnded && res.write(': ping\n\n'), 10_000);

    emit('accepted', { requestId, userMessage: turns.asked.toJSON(), messageId: String(turns.answer._id), acceptedMs: Date.now() - tStart });

    if (turns.state === 'done') {
      if (consumed) await refundQuota(userId).catch(() => {});
      emit('done', { message: turns.answer.toJSON(), remaining });
    } else if (turns.state === 'pending') {
      if (consumed) await refundQuota(userId).catch(() => {});
      emit('pending', { message: turns.answer.toJSON() });
    } else {
      const context = body.context as Record<string, unknown> | undefined;
      const { row, error, model } = await answerTurn({
        userId,
        profile,
        conversationId,
        question: turns.asked.content,
        answerId: String(turns.answer._id),
        filmContext: context?.contentTitle ? str(context.contentTitle) : undefined,
        timeZone: str(body.timeZone),
        route: 'stream',
        emit,
      });
      if (error) {
        if (consumed) await refundQuota(userId).catch(() => {});
        consumed = false;
        if ((row as { status?: string }).status === 'complete') emit('done', { message: row, remaining, fallback: true, error });
        else emit('error', { ...error, message: error.message, messageId: String(turns.answer._id) });
      } else {
        // The model that answered: not secret, and what a speed report needs.
        emit('done', { message: row, remaining, model });
      }
    }
    clearInterval(beat);
    res.end();
  } catch (err) {
    if (consumed) await refundQuota(userId).catch(() => {});
    console.error('ai stream error:', err instanceof Error ? err.message : err);
    if (!res.headersSent) return fail(res, 'The advisor could not reply just now', 502);
    res.write(`event: error\ndata: ${JSON.stringify({ code: 'error', message: 'The advisor could not reply just now. Try again.', retryable: true })}\n\n`);
    res.end();
  }
}

/**
 * POST /api/ai/chat — the same pipeline answered as one JSON response.
 *
 * Kept for spoken questions (the transcript has to exist before anything can
 * be stored) and for any client that does not read streams.
 */
export async function chat(req: Request, res: Response): Promise<Response> {
  let consumed = false;
  const userId = req.user!.userId;

  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const isAudio = body.kind === 'audio';

    if (isAudio) {
      if (!supportsVoice) return fail(res, 'Voice messages are not available here', 400);
      if (!isValidAudioDataUrl(body.media)) {
        return fail(res, "Velvet can't read that recording's format. Try recording again, or type your question.", 422);
      }
    } else if (!clean(body.message, MAX_ADVISOR_MESSAGE)) {
      return fail(res, 'Ask me something first', 422);
    }

    const [user, profile] = await Promise.all([User.findById(userId).select('aiConversationId').lean(), tasteProfile(userId)]);
    if (!user || !profile) return fail(res, 'User not found', 404);

    if (isAudio && body.transcribeOnly === true && typeof body.requestId === 'string') {
      const again = paidTranscript(userId, body.requestId);
      if (again !== null) return ok(res, { transcript: again, requestId: body.requestId, remaining: null, repeated: true });
    }

    // Taken before any model call, transcription included — see refundQuota.
    const quota = await consumeQuota(userId);
    if (!quota.allowed) {
      return fail(res, `That's your ${env.aiFreeDailyMessages} advisor messages for today — the count resets tomorrow.`, 429);
    }
    consumed = true;

    let message: string;
    if (isAudio) {
      const normalised = stripMimeParams(body.media as string);
      const [header, data] = normalised.split(';base64,');
      const spoken = await transcribe({ data, mimeType: header.replace('data:', '') });
      message = clean(spoken, MAX_ADVISOR_MESSAGE);
      if (!message) {
        await refundQuota(userId);
        consumed = false;
        return fail(res, "I couldn't hear anything in that recording. Check your microphone and try again, or type your question.", 422);
      }
      // Transcribe only: the client shows the words for editing, then sends
      // them as text. The charge stands — transcription is the expensive call,
      // and refunding it would make it free and unbounded — and the send that
      // follows under this requestId is not charged again.
      if (body.transcribeOnly === true) {
        const rid = typeof body.requestId === 'string' && REQUEST_ID_RE.test(body.requestId) ? body.requestId : null;
        if (rid) markPrepaid(userId, rid, message);
        return ok(res, { transcript: message, requestId: rid, remaining: quota.remaining });
      }
    } else {
      message = clean(body.message, MAX_ADVISOR_MESSAGE);
    }

    const requestId = typeof body.requestId === 'string' && REQUEST_ID_RE.test(body.requestId) ? body.requestId : `srv-${new Types.ObjectId().toString()}`;
    const turns = await prepareTurns(userId, user.aiConversationId ?? null, requestId, message);
    if (turns.state === 'done' || turns.state === 'pending') {
      await refundQuota(userId).catch(() => {});
      consumed = false;
      return ok(res, { message: turns.answer.toJSON(), userMessage: turns.asked.toJSON(), remaining: quota.remaining });
    }

    const context = body.context as Record<string, unknown> | undefined;
    const { row, error, model } = await answerTurn({
      userId,
      profile,
      conversationId: user.aiConversationId ?? null,
      question: turns.asked.content,
      answerId: String(turns.answer._id),
      filmContext: context?.contentTitle ? str(context.contentTitle) : undefined,
      timeZone: str(body.timeZone),
      route: isAudio ? 'voice' : 'json',
    });
    if (error) {
      await refundQuota(userId).catch(() => {});
      consumed = false;
      if ((row as { status?: string }).status === 'complete') {
        return ok(res, { message: row, userMessage: turns.asked.toJSON(), remaining: quota.remaining, fallback: true });
      }
      const status = error.code === 'blocked' ? 422 : error.code === 'timeout' ? 504 : error.code === 'error' ? 502 : 503;
      return fail(res, error.code === 'blocked' ? `AI_BLOCKED: ${error.message}` : error.message, status);
    }
    return ok(res, { message: row, userMessage: turns.asked.toJSON(), remaining: quota.remaining, model });
  } catch (err) {
    if (consumed) await refundQuota(userId).catch(() => {});
    const info = categorise(err);
    console.warn(`ai route=json outcome=${info.code}`);
    if (info.code === 'error') console.error('ai chat error:', err instanceof Error ? err.message : err);
    const status = info.code === 'blocked' ? 422 : info.code === 'timeout' ? 504 : info.code === 'error' ? 502 : 503;
    return fail(res, info.code === 'blocked' ? `AI_BLOCKED: ${info.message}` : info.message, status);
  }
}

/**
 * GET /api/ai/history — the current conversation.
 *
 * An answer still `pending` long after its request could have finished
 * belongs to a request that died; it is marked failed here, with a retry, so
 * the thread never shows a spinner that will not end.
 */
export async function history(req: Request, res: Response): Promise<Response> {
  try {
    const userId = req.user!.userId;
    const user = await User.findById(userId).select('aiConversationId').lean();
    const conversationId = user?.aiConversationId ?? null;
    await AIChatMessage.updateMany(
      { userId, conversationId, status: 'pending', updatedAt: { $lt: new Date(Date.now() - STALE_PENDING_MS) } },
      { $set: { status: 'failed', error: { code: 'interrupted', message: 'This answer was interrupted. Retry to ask again.' } } },
    );
    const rows = await AIChatMessage.find({ userId, conversationId }).sort({ createdAt: -1 }).limit(200);
    return ok(res, { conversationId, messages: rows.reverse().map((r) => r.toJSON()) });
  } catch (err) {
    console.error('ai history error:', err);
    return fail(res, 'Could not load your chat history', 500);
  }
}

/** POST /api/ai/conversations — starts a new, empty conversation. */
export async function newConversation(req: Request, res: Response): Promise<Response> {
  try {
    const conversationId = new Types.ObjectId().toString();
    await User.updateOne({ _id: req.user!.userId }, { $set: { aiConversationId: conversationId } });
    return ok(res, { conversationId, messages: [] }, 201);
  } catch (err) {
    console.error('ai new conversation error:', err);
    return fail(res, 'Could not start a new conversation', 500);
  }
}

/* --------------------------------- picks --------------------------------- */

/**
 * GET /api/ai/picks — the weekly rail on the home screen.
 *
 * Deliberately *not* a model call: this loads on every home render, and
 * spending a model call (and a message of the user's quota) on a page view
 * would be both slow and unfair. The picks come from the catalogue filtered by
 * the user's declared genres, with the reason drawn from why it matched.
 * Anything they've already rated is excluded.
 */
export async function picks(req: Request, res: Response): Promise<Response> {
  try {
    const userId = req.user!.userId;
    const user = await User.findById(userId)
      .select('favouriteGenres favouriteMood gamer favouriteGameGenres')
      .lean();
    if (!user) return fail(res, 'User not found', 404);

    const genres = user.favouriteGenres ?? [];
    // Games only for someone who said yes — `null` (never asked) keeps the old
    // films-only picks, so existing accounts see exactly what they saw before.
    const gameGenres = user.gamer === true ? (user.favouriteGameGenres ?? []) : [];
    if (!genres.length && !gameGenres.length) return ok(res, { picks: [] });

    const rated = await Rating.find({ userId }).select('contentId contentType').lean();
    const seen = new Set(rated.map((r) => `${r.contentType}:${r.contentId}`));

    // Two genres of each, so the rail reflects breadth rather than one preference.
    const filmRails = genres.slice(0, 2).map(async (genre) => {
      const genreId = tmdb.TMDB_GENRE_IDS[genre.toLowerCase()];
      if (!genreId) return [];
      const items = await tmdb
        .discover({ type: 'movie', genreId, minScore: 6.5, sort: 'popularity.desc' })
        .catch(() => []);
      return items.map((item) => ({
        item,
        reason: `You told us you love ${genre.toLowerCase()} — this is one of the best-reviewed in that lane right now.`,
      }));
    });
    const gameRails = gameGenres.slice(0, 2).map(async (slug) => {
      const g = GAME_GENRES[slug];
      if (!g) return [];
      const items = await igdb.getGamesByGenre(g.igdbId).catch(() => []);
      return items.map((item) => ({
        item,
        reason: `You told us you play ${g.label} games — this is one of the best-loved of them.`,
      }));
    });
    const rails = await Promise.all([...filmRails, ...gameRails]);

    const limit = gameRails.length && filmRails.length ? 8 : 6;
    const out: { item: (typeof rails)[0][0]['item']; reason: string }[] = [];
    const used = new Set<string>();
    // Interleave the genre rails so the row alternates rather than showing all
    // of one genre then all of the other.
    for (let i = 0; out.length < limit && i < 20; i += 1) {
      for (const rail of rails) {
        const entry = rail[i];
        if (!entry) continue;
        const key = `${entry.item.type}:${entry.item.id}`;
        if (seen.has(key) || used.has(key)) continue;
        used.add(key);
        out.push(entry);
        if (out.length >= limit) break;
      }
    }

    return ok(res, { picks: out });
  } catch (err) {
    console.error('ai picks error:', err);
    return fail(res, 'Could not load your picks', 502);
  }
}

/* ------------------------------- identify -------------------------------- */

/** What an upload may be. Gemini reads all of these inline. */
const MEDIA_RE = /^data:(image\/(?:jpeg|png|webp|heic|heif)|video\/(?:mp4|quicktime|webm));base64,([A-Za-z0-9+/]+={0,2})$/;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_VIDEO_BYTES = 15 * 1024 * 1024;
const MAX_NOTE = 500;

/** The stored stand-in for the upload: the bytes are never kept. */
function questionLabel(source: IdentifySource, note: string, link: string | null): string {
  const head = source === 'image' ? '🖼 Screenshot' : source === 'video' ? '🎬 Video clip' : `🔗 ${link}`;
  return note ? `${head} — ${note}` : `${head} — What is this from?`;
}

/**
 * POST /api/ai/identify — which film, series or game is this?
 *
 * Takes one of: `media` (a data URL — an image, or a short video), or `link`
 * (an Instagram post or reel). Plus an optional `note` and the usual
 * `requestId`. Stored as an ordinary user turn (a label, never the bytes) and
 * an assistant answer, so it is part of the conversation after a reload.
 *
 * A link that cannot be read costs nothing and calls no model: the answer says
 * so and asks for an upload. Every candidate the model names is looked up in
 * the catalogue, and only a match becomes a card or a link.
 */
export async function identify(req: Request, res: Response): Promise<Response> {
  const userId = req.user!.userId;
  let consumed = false;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const note = clean(body.note, MAX_NOTE);
  const rawLink = typeof body.link === 'string' ? body.link.trim().slice(0, 500) : '';
  const rawMedia = typeof body.media === 'string' ? body.media : '';
  if (!rawLink === !rawMedia) return fail(res, 'Send either a link or one image or video', 422);
  const requestId = typeof body.requestId === 'string' && REQUEST_ID_RE.test(body.requestId) ? body.requestId : `srv-${new Types.ObjectId().toString()}`;
  const lang = guessLanguage(note);
  const t = identifyStrings(lang);

  let source: IdentifySource;
  let attachments: { mimeType: string; data: string }[] = [];
  let ref: ReturnType<typeof parseInstagramUrl> = null;
  if (rawMedia) {
    const m = MEDIA_RE.exec(rawMedia);
    if (!m) return fail(res, 'That file type is not supported. Use a JPEG, PNG, WebP or HEIC image, or an MP4, MOV or WebM video.', 415);
    const bytes = Math.floor((m[2].length * 3) / 4);
    source = m[1].startsWith('video/') ? 'video' : 'image';
    if (bytes > (source === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
      return fail(res, source === 'video' ? 'That video is too large. Send a clip under 15 MB (about 30 seconds).' : 'That image is too large. Send one under 6 MB.', 413);
    }
    attachments = [{ mimeType: m[1], data: m[2] }];
  } else {
    source = 'link';
    ref = parseInstagramUrl(rawLink);
  }
  if (!supportsVision) return fail(res, 'Identifying clips is not available on this server.', 503);

  const t0 = Date.now();
  const stage: Record<string, number | string> = { source };
  try {
    const user = await User.findById(userId).select('aiConversationId').lean();
    if (!user) return fail(res, 'User not found', 404);
    const conversationId = user.aiConversationId ?? null;
    const question = questionLabel(source, note, ref ? ref.url : rawLink.slice(0, 120));

    const turns = await prepareTurns(userId, conversationId, requestId, question);
    if (turns.state === 'done' || turns.state === 'pending') {
      return ok(res, { message: turns.answer.toJSON(), userMessage: turns.asked.toJSON(), pending: turns.state === 'pending' });
    }
    const answerId = String(turns.answer._id);
    const finish = async (content: string, media: AdvisorMedia[]) => {
      const row = await AIChatMessage.findByIdAndUpdate(
        answerId,
        { $set: { content, media, suggestions: [], status: 'complete', error: null, fallback: false } },
        { new: true },
      );
      return row!.toJSON();
    };

    /* A link is read first: if it cannot be, nothing is charged and no model runs. */
    let linkPreview: { title: string; caption: string; hasImage: boolean } | undefined;
    if (source === 'link') {
      if (!ref) {
        stage.link = 'not-instagram';
        console.log(`ai req=${short(answerId)} route=identify ${fmt(stage)} outcome=link-refused`);
        return ok(res, { message: await finish(t.notInstagram, []), userMessage: turns.asked.toJSON(), linkStatus: 'unsupported' });
      }
      const tl = Date.now();
      const preview = await fetchInstagramPreview(ref);
      stage.linkMs = Date.now() - tl;
      if (preview.status !== 'ok') {
        stage.link = preview.reason;
        console.log(`ai req=${short(answerId)} route=identify ${fmt(stage)} outcome=link-unavailable`);
        return ok(res, { message: await finish(t.restricted, []), userMessage: turns.asked.toJSON(), linkStatus: 'unavailable' });
      }
      const image = preview.imageUrl ? await fetchPreviewImage(preview.imageUrl) : null;
      if (image) attachments = [image];
      linkPreview = { title: preview.title, caption: preview.caption, hasImage: !!image };
      stage.link = image ? 'preview+thumb' : 'preview';
    }

    const quota = await consumeQuota(userId);
    if (!quota.allowed) {
      await AIChatMessage.findByIdAndUpdate(answerId, { $set: { status: 'failed', error: { code: 'limit', message: 'Daily limit reached' } } });
      return fail(res, `That's your ${env.aiFreeDailyMessages} advisor messages for today — the count resets tomorrow.`, 429);
    }
    consumed = true;

    try {
      const tg = Date.now();
      const { answer, model, firstTextMs } = await identifyMedia({ source, note, attachments, linkPreview, onModel: (m) => (stage.model = m) });
      stage.first = firstTextMs ?? -1;
      stage.gen = Date.now() - tg;
      stage.model = model;

      const tv = Date.now();
      const verified = await verifyCandidates(answer.candidates);
      stage.verify = Date.now() - tv;
      stage.cands = `${verified.filter((v) => v.match).length}/${verified.length}`;

      const lines: string[] = [answer.reply || (verified.length ? '' : t.none)].filter(Boolean);
      const media: AdvisorMedia[] = [];
      for (const { candidate: c, match } of verified) {
        const level = t.level[c.confidence];
        const scene = c.scene ? ` ${t.scene}: ${c.scene}.` : '';
        if (match) {
          lines.push(`• [[${match.title}|${match.type}|${match.id}]]${match.year ? ` (${match.year})` : ''} — ${level}: ${c.evidence}${scene}`);
          if (match.posterUrl && media.length < MAX_ADVISOR_MEDIA) {
            media.push({
              contentId: match.id,
              contentType: match.type,
              title: match.title,
              url: match.posterUrl,
              kind: 'poster',
              aspect: POSTER_ASPECT,
              year: match.year ?? null,
              runtimeMinutes: null,
              reason: `${level} · ${c.evidence}`.slice(0, 240),
            } as AdvisorMedia);
          }
        } else {
          lines.push(`• ${c.title}${c.year ? ` (${c.year})` : ''} — ${t.unverified}.`);
        }
      }
      const confident = verified.some((v) => v.match && v.candidate.confidence === 'high');
      if (answer.needMore) lines.push(answer.needMore);
      else if (!confident) lines.push(t.more);

      const row = await finish(lines.join('\n\n'), media);
      stage.total = Date.now() - t0;
      console.log(`ai req=${short(answerId)} route=identify ${fmt(stage)} outcome=ok`);
      return ok(res, { message: row, userMessage: turns.asked.toJSON(), remaining: quota.remaining, linkStatus: source === 'link' ? 'preview' : undefined, model });
    } catch (err) {
      await refundQuota(userId).catch(() => {});
      consumed = false;
      const info = categorise(err);
      stage.total = Date.now() - t0;
      console.warn(`ai req=${short(answerId)} route=identify ${fmt(stage)} outcome=${info.code}`);
      if (info.code === 'error') console.error('ai identify error:', err instanceof Error ? err.message : err);
      await AIChatMessage.findByIdAndUpdate(answerId, { $set: { status: 'failed', content: '', error: { code: info.code, message: info.message } } });
      const status = info.code === 'blocked' ? 422 : info.code === 'timeout' ? 504 : info.code === 'error' ? 502 : 503;
      return fail(res, info.code === 'blocked' ? `AI_BLOCKED: ${info.message}` : info.message, status);
    }
  } catch (err) {
    if (consumed) await refundQuota(userId).catch(() => {});
    console.error('ai identify error:', err instanceof Error ? err.message : err);
    return fail(res, 'The advisor could not look at that just now. Try again.', 502);
  }
}

/**
 * Exposed for `scripts/verify-advisor-media.ts` only.
 *
 * `linkTitles` is the whole of the artwork logic — resolution, the cap, the
 * dedupe — and it is not reachable from a route without a model call in front
 * of it. Testing it through `POST /api/ai/chat` would mean stubbing Gemini to
 * assert something Gemini has no part in.
 */
export const __testing = { linkTitles };
