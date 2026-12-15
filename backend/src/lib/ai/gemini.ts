import {
  ApiError,
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
  ThinkingLevel,
  type Content,
  type GenerateContentResponse,
  type SafetySetting,
} from '@google/genai';

import { env } from '../../config/env';

import {
  AIError,
  AiBlockedError,
  AiNotConfiguredError,
  AiTimeoutError,
  BLOCKING_FINISH_REASONS,
  capacityOutage,
  logCall,
  withRetry,
  type AIProvider,
  type AudioInput,
  type ChatMessage,
  type ChatOptions,
  type ChatResult,
} from './provider';

/**
 * The Gemini-backed advisor.
 *
 * Uses `models.generateContent` rather than the newer Interactions API: the
 * conversation already lives in Mongo (`AIChatMessage`, replayed by the
 * controller), so server-side state via `previous_interaction_id` would
 * duplicate a store Velvet already owns and make history a thing that exists in
 * two places. Interactions is worth revisiting if tool orchestration ever
 * lands; it is not worth it for replaying ten turns.
 *
 * One client, created lazily so the server still boots with no GEMINI_API_KEY —
 * the AI routes then answer 503 rather than the process dying at import time.
 */

let client: GoogleGenAI | null = null;

function getClient(): GoogleGenAI {
  // Checks its own key rather than `configured.ai()`, which reports on whichever
  // provider is selected — a provider must never read as ready on another's key.
  if (!env.geminiApiKey) throw new AiNotConfiguredError('Gemini');
  client ??= new GoogleGenAI({ apiKey: env.geminiApiKey });
  return client;
}

/**
 * Safety thresholds, set explicitly rather than left on the defaults.
 *
 * Velvet is a film and games app. The default thresholds block on exactly the
 * material the catalogue is made of — horror synopses, violent games, the plot
 * of any crime film — and a blocked response is indistinguishable to the user
 * from the advisor being broken.
 *
 * `OFF` is one step past `BLOCK_NONE` and is the most permissive the API
 * offers. These are the four adjustable text categories; the image and civic
 * categories are not settable here and are left alone.
 */
const SAFETY_SETTINGS: SafetySetting[] = [
  HarmCategory.HARM_CATEGORY_HARASSMENT,
  HarmCategory.HARM_CATEGORY_HATE_SPEECH,
  HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
  HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
].map((category) => ({ category, threshold: HarmBlockThreshold.OFF }));

const MAX_OUTPUT_TOKENS = 2048;

/**
 * The floor the pinned model accepts, in one place.
 *
 * Reasoning tokens bill at the output rate and the advisor writes two short
 * paragraphs, so the level wants to be as low as the model allows — but
 * `gemini-3.7-flash` rejects `MINIMAL` outright with a 400. Every call site
 * reads this rather than choosing its own: a second literal is a second thing
 * to remember when the pinned model moves, and the failure is a hard 400 on a
 * path that may not be exercised often.
 */
const THINKING_LEVEL = ThinkingLevel.LOW;

/**
 * MINIMAL where the model accepts it, LOW where it does not.
 *
 * Measured on this key, the same question: gemini-3.6-flash at MINIMAL gave
 * its first words in ~1s, while LOW spent ~700 thinking tokens first. Some
 * newer models reject MINIMAL outright (400 "Thinking level MINIMAL is not
 * supported"), so the first refusal is remembered per model and that model
 * gets LOW from then on, instead of a fixed LOW for every model.
 */
const noMinimal = new Set<string>();
const thinkingFor = (model: string) => (noMinimal.has(model) ? THINKING_LEVEL : ThinkingLevel.MINIMAL);
const rejectsMinimal = (err: unknown) =>
  /thinking level minimal is not supported/i.test(err instanceof Error ? err.message : String(err));

/** Runs `call`, and once more at LOW if the model refuses MINIMAL. */
async function withThinking<T>(model: string, call: (level: ThinkingLevel) => Promise<T>): Promise<T> {
  try {
    return await call(thinkingFor(model));
  } catch (err) {
    if (!rejectsMinimal(err) || noMinimal.has(model)) throw err;
    noMinimal.add(model);
    console.warn(`ai gemini: ${model} refuses MINIMAL thinking; using LOW for it`);
    return call(THINKING_LEVEL);
  }
}

/* ----------------------------- model selection ---------------------------- */

/**
 * How long the pinned model is skipped after it reports it cannot serve.
 *
 * A 503 "high demand" is a blip, so two minutes. A 429 states its own window
 * and that number is used instead — a per-day quota answers `retryDelay` in
 * the tens of thousands of seconds, and skipping the model for exactly that
 * long is what turns a dead advisor into a working one without a deploy.
 */
const BUSY_COOLDOWN_MS = 2 * 60_000;
/** Nothing is skipped for longer than a day; quotas reset on a daily clock. */
const MAX_COOLDOWN_MS = 24 * 60 * 60_000;

/** Set while the pinned model is known to be refusing. Process-local. */
let primaryBlockedUntil = 0;

/** Exact ids, in order, never the pinned model itself and never twice. */
export function parseFallbacks(raw: string, primary: string): string[] {
  const out: string[] = [];
  for (const id of raw.split(',').map((s) => s.trim())) {
    if (id && id !== primary && !out.includes(id)) out.push(id);
  }
  return out;
}
const fallbackModels = parseFallbacks(env.geminiFallbackModel, env.geminiModel);
const hasFallback = fallbackModels.length > 0;
const fallbackModel = fallbackModels.join(', ');

/**
 * Which models to try, in order.
 *
 * The pinned model goes last rather than being dropped while it is cooling
 * down: if the fallback is also spent, one attempt at the primary is better
 * than telling the user there is nothing left to try.
 */
function modelOrder(): string[] {
  if (!hasFallback) return [env.geminiModel];
  return Date.now() < primaryBlockedUntil
    ? [...fallbackModels, env.geminiModel]
    : [env.geminiModel, ...fallbackModels];
}

/** Records that a model cannot serve, so later requests skip it immediately. */
function noteOutage(model: string, retryAfterMs: number | undefined, kind: string): void {
  if (model !== env.geminiModel) return;
  const window = Math.min(retryAfterMs ?? BUSY_COOLDOWN_MS, MAX_COOLDOWN_MS);
  primaryBlockedUntil = Date.now() + window;
  console.warn(
    `ai gemini: ${model} unavailable (${kind}), skipping it for ~${Math.round(window / 1000)}s` +
      (hasFallback ? `; using ${fallbackModel}` : '; no fallback configured'),
  );
}

/**
 * Runs one call against the first model that can serve it.
 *
 * `run` is handed the model id so each entry point keeps its own request
 * shape. Only a capacity failure moves to the next model: a refusal, a bad
 * request or an empty response is an outcome of *this* request and would
 * repeat identically on another model, at double the cost.
 */
async function withModelFallback<T>(
  label: string,
  run: (model: string) => Promise<T>,
): Promise<{ value: T; model: string }> {
  const models = modelOrder();
  let lastError: unknown;

  for (let i = 0; i < models.length; i += 1) {
    const model = models[i];
    try {
      const value = await withRetry(`${label} (${model})`, async () => {
        try {
          return await run(model);
        } catch (err) {
          throw toAIError(err);
        }
      });
      return { value, model };
    } catch (err) {
      lastError = err;
      const outage = capacityOutage(err);
      if (!outage) throw err;
      noteOutage(model, outage.retryAfterMs, outage.kind);
      // Last model in the order: nothing left to try, so the caller hears it.
      if (i === models.length - 1) throw err;
    }
  }

  throw lastError;
}

/**
 * Anthropic's `assistant` is Gemini's `model`. Converted at the boundary so
 * nothing above `AIProvider` has to know either vocabulary.
 */
const toContents = (messages: ChatMessage[]): Content[] =>
  messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [
      ...(m.attachments ?? []).map((a) => ({ inlineData: { mimeType: a.mimeType, data: a.data } })),
      { text: m.content },
    ],
  }));

/**
 * The system prompt is `config.systemInstruction`, never a leading user turn.
 * Prepending it as a message is the usual bad port and it measurably weakens
 * instruction-following.
 */
function buildConfig(opts: ChatOptions, level: ThinkingLevel = THINKING_LEVEL) {
  return {
    safetySettings: SAFETY_SETTINGS,
    maxOutputTokens: opts.maxOutputTokens ?? MAX_OUTPUT_TOKENS,
    ...(opts.system ? { systemInstruction: opts.system } : {}),
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    // See THINKING_LEVEL: the floor the pinned model accepts, shared with the
    // transcription call so the two cannot drift apart.
    thinkingConfig: { thinkingLevel: THINKING_LEVEL },
    // Native schema-constrained output. When a caller asks for JSON it cannot
    // come back malformed, so no caller ever needs to strip fences or parse
    // JSON out of prose.
    ...(opts.json && opts.schema
      ? { responseMimeType: 'application/json', responseSchema: opts.schema }
      : {}),
  };
}

/**
 * Digs the retry window out of a 429.
 *
 * Gemini answers a quota error with `RetryInfo.retryDelay` — "15s", sometimes
 * fractional. It is nested in the error details and reliably present in the
 * serialised message, so it is read off the text rather than depending on the
 * SDK's error shape staying stable.
 */
/** What the transcription prompt asks for when nothing was said. */
export const NO_SPEECH = 'NO_SPEECH';

/** A transcript, or '' when the model reported no speech. */
export function withoutNoSpeech(text: string): string {
  const t = text.trim();
  return /^[\W_]*NO[_ ]SPEECH[\W_]*$/i.test(t) ? '' : t;
}

export function retryDelayMs(message: string): number | undefined {
  // The streaming call nests Google's JSON inside a string, so its quotes
  // arrive escaped (\"retryDelay\": \"28852s\"). Missing that read a spent
  // daily quota as a brief overload and told users to "try again in a moment".
  const m = /\\*"retryDelay\\*"\s*:\s*\\*"(\d+(?:\.\d+)?)s\\*"/.exec(message);
  return m ? Math.ceil(Number(m[1]) * 1000) : undefined;
}

/** The SDK throws a typed error carrying an HTTP status; surface it for retry. */
function toAIError(err: unknown): AIError {
  if (err instanceof ApiError) {
    return new AIError(`Gemini ${err.status}: ${err.message}`, err.status, retryDelayMs(err.message));
  }
  if (err instanceof AIError || err instanceof AiBlockedError) throw err;
  return new AIError(err instanceof Error ? err.message : String(err));
}

/**
 * Pulls the text out, or explains why there isn't any.
 *
 * `.text` is undefined when the response was blocked or truncated, so it is
 * guarded rather than trusted. A refusal is raised as `AiBlockedError` — a
 * distinct outcome the controller answers with a specific sentence, never a
 * generic 500.
 */
function extractText(response: GenerateContentResponse): { text: string; finishReason: string } {
  const candidate = response.candidates?.[0];
  const finishReason = String(candidate?.finishReason ?? 'UNKNOWN');

  // A prompt can be rejected before generation even starts.
  const promptBlock = response.promptFeedback?.blockReason;
  if (promptBlock) throw new AiBlockedError(`prompt:${String(promptBlock)}`);

  const text = response.text?.trim();

  if (!text) {
    if (BLOCKING_FINISH_REASONS.has(finishReason)) throw new AiBlockedError(finishReason);
    throw new AIError(`Empty response from Gemini (finishReason: ${finishReason})`);
  }

  return { text, finishReason };
}

const usage = (response: GenerateContentResponse) => ({
  // Thinking tokens are billed as output, so they belong in the output count
  // rather than vanishing from the cost line.
  inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
  outputTokens:
    (response.usageMetadata?.candidatesTokenCount ?? 0) +
    (response.usageMetadata?.thoughtsTokenCount ?? 0),
});

export const geminiProvider: AIProvider = {
  name: 'gemini',

  async chat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<ChatResult> {
    const ai = getClient();
    const startedAt = Date.now();

    const { value: response, model } = await withModelFallback('gemini.chat', (m) =>
      withThinking(m, (level) =>
        ai.models.generateContent({
          model: m,
          contents: toContents(messages),
          config: buildConfig(opts, level),
        }),
      ),
    );

    const { text, finishReason } = extractText(response);

    const result: ChatResult = {
      text,
      ...usage(response),
      // The model that actually answered, not the one we asked for first — the
      // cost line is worthless if it names a model that refused.
      model,
      finishReason,
    };

    logCall('gemini', result, startedAt);
    return result;
  },

  /**
   * Speech to text, as its own call.
   *
   * Deliberately bare: no system prompt, no taste profile, no history. The job
   * is to hear words, and handing it the advisor's persona invites it to
   * answer the question instead of writing it down — which then gets stored as
   * what the user said.
   *
   * `maxOutputTokens` is small on purpose. A transcript of a voice note capped
   * at two minutes cannot be long, and an unbounded ceiling on a call that
   * should return a sentence is how a stuck model becomes a bill.
   */
  /**
   * Asked to "reply with nothing" for a silent clip, Gemini instead invented a
   * sentence ("The house was filled with the smell of warm milk…") and the
   * user was charged for it. A named sentinel is something it can say; an
   * empty reply is not. The client also refuses to upload a clip that never
   * rose above silence, so this is the second line, not the only one.
   */
  async transcribe(audio: AudioInput): Promise<string> {
    // Hedged like a chat answer: a three-second clip once took 30s here when
    // the model stalled, with nothing to cut it short.
    try {
      const result = await hedged({
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: audio.mimeType, data: audio.data } },
              {
                text:
                  'Transcribe this audio verbatim, in the language and script it was spoken in — ' +
                  'Persian in Persian script, Turkish in Turkish, and mixed-language speech ' +
                  'exactly as mixed. Never translate or transliterate. ' +
                  'Reply with the transcription only — ' +
                  'no preamble, no quotation marks, no commentary. If the audio holds no ' +
                  `intelligible speech (silence, noise, music), reply with exactly ${NO_SPEECH} ` +
                  'and nothing else. Never invent words that were not spoken.',
              },
            ],
          },
        ],
        config: (level) => ({
          safetySettings: SAFETY_SETTINGS,
          thinkingConfig: { thinkingLevel: level },
          maxOutputTokens: 600,
          temperature: 0,
        }),
      }, {});
      return withoutNoSpeech(result.text);
    } catch (err) {
      // No speech is an answer, not a failure: the caller says so and refunds.
      if (err instanceof AIError && err.message.startsWith('Empty stream')) return '';
      throw err;
    }
  },

  /**
   * Gemini streams an async iterable of chunks, each carrying its own `.text` —
   * there are no `content_block_delta` envelopes to unwrap.
   *
   * Nothing in Velvet streams today (`POST /api/ai/chat` is a single
   * request/response), so this exists to satisfy the interface and to be ready
   * if the advisor UI ever wants incremental output. It is deliberately not
   * wired into a route.
   */
  chatStream: streamWithDeadlines,

  async *stream(messages: ChatMessage[], opts: ChatOptions = {}): AsyncIterable<string> {
    const ai = getClient();
    const startedAt = Date.now();

    const { value: iterable, model } = await withModelFallback('gemini.stream', (m) =>
      ai.models.generateContentStream({
        model: m,
        contents: toContents(messages),
        config: buildConfig(opts, thinkingFor(m)),
      }),
    );

    let sawText = false;
    let last: GenerateContentResponse | null = null;

    for await (const chunk of iterable) {
      last = chunk;
      const piece = chunk.text;
      if (piece) {
        sawText = true;
        yield piece;
      }
    }

    // A stream that ends having emitted nothing is a refusal, and has to read as
    // one — otherwise it surfaces as an empty assistant message.
    const finishReason = String(last?.candidates?.[0]?.finishReason ?? 'UNKNOWN');
    if (!sawText) {
      if (BLOCKING_FINISH_REASONS.has(finishReason)) throw new AiBlockedError(finishReason);
      throw new AIError(`Empty stream from Gemini (finishReason: ${finishReason})`);
    }

    if (last) {
      logCall('gemini', { model, ...usage(last), finishReason }, startedAt);
    }
  },
};

/* ------------------------- streaming with deadlines ------------------------ */

/**
 * How long the first model may go without starting its answer before a
 * second model is asked as well. A healthy flash model starts in 1–4s; the
 * pinned gemini-3.7-flash took 9–60s on this key, which is what made the
 * advisor look like it never answered. The first is not cancelled: whichever starts
 * first wins, so a slow-but-working answer is never thrown away.
 */
export const HEDGE_AFTER_MS = 3_500;
/**
 * A model that won but needed the hedge to get there is tried second next
 * time. Not lower: a merely sluggish start from the fast model must not hand
 * the next question to a model that is slower still.
 */
export const SLOW_START_MS = HEDGE_AFTER_MS;
/** The whole answer, all models included. Past this the user gets Retry. */
export const TOTAL_MS = 40_000;
/** One pause and one more round when every model reports it is overloaded. */
const BUSY_RETRY_MS = 1_500;
const MAX_BUSY_WAIT_MS = 5_000;
/** How long a slow model stays at the back of the line. */
const SLOW_COOLDOWN_MS = 30 * 60_000;
const slowUntil = new Map<string, number>();

function streamOrder(): string[] {
  const now = Date.now();
  const order = modelOrder();
  // Slow models go last, not away: if everything is slow, slow beats nothing.
  return [...order.filter((m) => (slowUntil.get(m) ?? 0) <= now), ...order.filter((m) => (slowUntil.get(m) ?? 0) > now)];
}

/** One model's streamed answer, held back until it is chosen. */
interface Attempt {
  model: string;
  startedAt: number;
  firstAt: () => number | null;
  /** Resolves at the first words; rejects if the attempt ends without any. */
  first: Promise<void>;
  done: Promise<ChatResult>;
  /** Makes this the answer the user sees: buffered text first, then live. */
  take: (onDelta?: (text: string) => void) => void;
  abort: () => void;
}

/** What is sent: the turns, and the config for a given thinking level. */
interface HedgedRequest {
  contents: Content[];
  config: (level: ThinkingLevel) => Record<string, unknown>;
  /** One response, not a stream: "started" then means "finished". */
  oneShot?: boolean;
  hedgeAfterMs?: number;
}

function startAttempt(ai: GoogleGenAI, model: string, request: HedgedRequest): Attempt {
  const controller = new AbortController();
  const buffer: string[] = [];
  let sink: ((text: string) => void) | null = null;
  let firstAt: number | null = null;
  let resolveFirst!: () => void;
  let rejectFirst!: (err: unknown) => void;
  const first = new Promise<void>((resolve, reject) => {
    resolveFirst = resolve;
    rejectFirst = reject;
  });
  first.catch(() => {});

  const run = async (): Promise<ChatResult> => {
    let level = thinkingFor(model);
    for (let pass = 0; ; pass += 1) {
      let text = '';
      let last: GenerateContentResponse | null = null;
      try {
        const params = { model, contents: request.contents, config: { ...request.config(level), abortSignal: controller.signal } };
        const iterable = request.oneShot
          ? (async function* () {
              yield await ai.models.generateContent(params);
            })()
          : await ai.models.generateContentStream(params);
        for await (const chunk of iterable) {
          last = chunk;
          const piece = chunk.text;
          if (!piece) continue;
          if (firstAt === null) {
            firstAt = Date.now();
            resolveFirst();
          }
          text += piece;
          if (sink) sink(piece);
          else buffer.push(piece);
        }
        const finishReason = String(last?.candidates?.[0]?.finishReason ?? 'UNKNOWN');
        if (last?.promptFeedback?.blockReason) throw new AiBlockedError(`prompt:${String(last.promptFeedback.blockReason)}`);
        if (!text.trim()) {
          if (BLOCKING_FINISH_REASONS.has(finishReason)) throw new AiBlockedError(finishReason);
          throw new AIError(`Empty stream from Gemini (finishReason: ${finishReason})`);
        }
        return { text: text.trim(), ...usage(last!), model, finishReason };
      } catch (err) {
        if (err instanceof AiBlockedError) throw err;
        if (controller.signal.aborted) throw new AiTimeoutError(model, text);
        // A model that refuses MINIMAL thinking is asked once more at LOW.
        if (pass === 0 && firstAt === null && rejectsMinimal(err) && level !== THINKING_LEVEL) {
          noMinimal.add(model);
          level = THINKING_LEVEL;
          continue;
        }
        throw toAIError(err);
      }
    }
  };

  const done = run();
  done.then(
    () => {},
    (err) => rejectFirst(err),
  );

  return {
    model,
    startedAt: Date.now(),
    firstAt: () => firstAt,
    first,
    done,
    take(onDelta) {
      sink = onDelta ?? (() => {});
      for (const piece of buffer.splice(0)) sink(piece);
    },
    abort: () => controller.abort(),
  };
}

/**
 * Streams one answer, calling `onDelta` with each piece of text.
 *
 * Hedged: if the first model has not started within HEDGE_AFTER_MS, the next
 * one is asked too, and whichever starts first is kept while the other is
 * cancelled. A model that reports it cannot serve (quota, overload) hands over
 * at once. Bounded: at most two calls in flight, one attempt per configured
 * model, all inside TOTAL_MS. Once words have reached the user nothing
 * switches, so a deadline after that point is a timeout carrying partial text.
 */
function streamWithDeadlines(
  messages: ChatMessage[],
  opts: ChatOptions & { onDelta?: (text: string) => void; onModel?: (model: string) => void },
): Promise<ChatResult & { firstTextMs: number | null }> {
  return hedged(
    { contents: toContents(messages), config: (level) => buildConfig(opts, level), oneShot: opts.oneShot, hedgeAfterMs: opts.hedgeAfterMs },
    opts,
  );
}

async function hedged(
  request: HedgedRequest,
  opts: { onDelta?: (text: string) => void; onModel?: (model: string) => void },
): Promise<ChatResult & { firstTextMs: number | null }> {
  const ai = getClient();
  const startedAt = Date.now();
  const deadline = startedAt + TOTAL_MS;
  const order = streamOrder();
  const hedgeAfter = request.hedgeAfterMs ?? HEDGE_AFTER_MS;
  const queue = [...order];
  const live: Attempt[] = [];
  let lastError: unknown = null;
  let winner: Attempt | null = null;
  let hedgeAt = Infinity;
  /** Models that said "busy" (not "out of quota"), and how long they asked for. */
  const busy: { model: string; waitMs?: number }[] = [];
  let busyRound = false;

  const launch = (): boolean => {
    const model = queue.shift();
    if (!model) return false;
    opts.onModel?.(model);
    live.push(startAttempt(ai, model, request));
    hedgeAt = Date.now() + hedgeAfter;
    return true;
  };
  const stopAll = () => live.splice(0).forEach((a) => a.abort());

  launch();
  while (!winner) {
    if (live.length === 0 && !launch()) {
      // Everything said "busy": one more round after a short pause, inside
      // the deadline. Overload usually clears in seconds; quota never does.
      if (busyRound || busy.length === 0) break;
      const waitMs = Math.min(Math.max(...busy.map((b) => b.waitMs ?? BUSY_RETRY_MS)), MAX_BUSY_WAIT_MS);
      if (Date.now() + waitMs + hedgeAfter >= deadline) break;
      busyRound = true;
      console.warn(`ai gemini: every model busy; one more try in ${waitMs}ms`);
      await new Promise((r) => setTimeout(r, waitMs));
      queue.push(...busy.splice(0).map((b) => b.model));
      continue;
    }
    const now = Date.now();
    if (now >= deadline) break;
    const canHedge = queue.length > 0 && live.length < 2;
    const wait = Math.max(0, Math.min(deadline, canHedge ? hedgeAt : deadline) - now);

    type Outcome = { kind: 'first'; a: Attempt } | { kind: 'fail'; a: Attempt; err: unknown } | { kind: 'timer' };
    const outcome = await new Promise<Outcome>((resolve) => {
      const timer = setTimeout(() => resolve({ kind: 'timer' }), wait);
      for (const a of live) {
        a.first.then(
          () => (clearTimeout(timer), resolve({ kind: 'first', a })),
          (err) => (clearTimeout(timer), resolve({ kind: 'fail', a, err })),
        );
      }
    });

    if (outcome.kind === 'first') {
      winner = outcome.a;
      break;
    }
    if (outcome.kind === 'fail') {
      live.splice(live.indexOf(outcome.a), 1);
      const err = outcome.err;
      // A refusal, or a model that finished with nothing to say (a silent
      // clip), is a final answer: waiting on the other model changes nothing.
      if (err instanceof AiBlockedError || (err instanceof AIError && err.message.startsWith('Empty stream'))) {
        stopAll();
        throw err;
      }
      lastError = err;
      const outage = capacityOutage(err);
      if (outage) noteOutage(outcome.a.model, outage.retryAfterMs, outage.kind);
      if (outage?.kind === 'busy') busy.push({ model: outcome.a.model, waitMs: outage.retryAfterMs });
      else if (live.length === 0) {
        // A bad request (4xx) would fail the same way on any model, at double
        // the cost. A broken stream or a 5xx is that model's problem: the next
        // one is asked instead of ending the answer.
        const status = err instanceof AIError ? err.status : undefined;
        const final = status !== undefined && status >= 400 && status < 500;
        if (final || !launch()) throw err;
        console.warn(`ai gemini: ${outcome.a.model} failed (${err instanceof Error ? err.message.slice(0, 80) : 'error'}); asking ${live[live.length - 1].model}`);
      }
      continue;
    }
    // Timer: the deadline, or time to ask a second model alongside.
    if (Date.now() >= deadline) break;
    if (canHedge) {
      const slow = live[0];
      slowUntil.set(slow.model, Date.now() + SLOW_COOLDOWN_MS);
      console.warn(`ai gemini: ${slow.model} has not started after ${hedgeAfter}ms; asking ${queue[0]} as well`);
      launch();
    }
  }

  if (!winner) {
    stopAll();
    throw lastError ?? new AiTimeoutError(order[0] ?? 'unknown');
  }

  for (const a of live) if (a !== winner) a.abort();
  opts.onModel?.(winner.model);
  const startMs = (winner.firstAt() ?? Date.now()) - winner.startedAt;
  // A one-shot answer "starts" when it is finished, so its time says nothing about a slow start.
  if (!request.oneShot && startMs > SLOW_START_MS && order.length > 1) {
    slowUntil.set(winner.model, Date.now() + SLOW_COOLDOWN_MS);
    console.warn(`ai gemini: ${winner.model} took ${startMs}ms to start; trying others first for ${SLOW_COOLDOWN_MS / 60_000} min`);
  } else {
    slowUntil.delete(winner.model);
  }

  winner.take(opts.onDelta);
  const chosen = winner;
  const totalTimer = setTimeout(() => chosen.abort(), Math.max(0, deadline - Date.now()));
  try {
    const result = await chosen.done;
    const firstTextMs = (chosen.firstAt() ?? Date.now()) - startedAt;
    const out = { ...result, firstTextMs };
    logCall('gemini', out, startedAt);
    return out;
  } finally {
    clearTimeout(totalTimer);
  }
}
