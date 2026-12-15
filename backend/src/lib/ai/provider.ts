/**
 * The seam between Velvet and whichever model is behind the advisor.
 *
 * Everything above this line — the controller, the prompt, the title linking —
 * is provider-agnostic. Everything below it is one vendor's SDK. Nothing
 * outside `src/lib/ai` should import a provider module directly; import the
 * barrel instead, so swapping providers stays a one-line change in config.
 */

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Images or a short video sent with this turn, as base64. Never stored. */
  attachments?: { mimeType: string; data: string }[];
}

export interface ChatOptions {
  /** Sent as a first-class system instruction, never as a leading user turn. */
  system?: string;
  temperature?: number;
  maxOutputTokens?: number;
  /** Request structured output. Requires `schema`. */
  json?: boolean;
  /** JSON schema, used only when `json` is true. */
  schema?: object;
  /**
   * Ask for the whole answer in one response instead of a stream. For callers
   * that show nothing until the answer is complete and checked; Gemini's
   * streamed JSON broke part-way ("Incomplete JSON segment") repeatedly.
   */
  oneShot?: boolean;
  /** How long the first model may take before the next is asked as well. */
  hedgeAfterMs?: number;
}

export interface ChatResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
  finishReason: string;
}

/** A recorded clip on its way to a model that can hear. */
export interface AudioInput {
  /** base64, with no `data:` prefix — the wire format both vendors want. */
  data: string;
  mimeType: string;
}

export interface AIProvider {
  /** Human-readable name, for logs and error messages. */
  readonly name: 'gemini' | 'anthropic';
  chat(messages: ChatMessage[], opts?: ChatOptions): Promise<ChatResult>;
  stream(messages: ChatMessage[], opts?: ChatOptions): AsyncIterable<string>;
  /**
   * Streams one answer with deadlines and model fallback, calling `onDelta`
   * per piece. Optional: a provider without it is called through `chat`.
   */
  chatStream?(
    messages: ChatMessage[],
    opts: ChatOptions & { onDelta?: (text: string) => void; onModel?: (model: string) => void },
  ): Promise<ChatResult & { firstTextMs: number | null }>;
  /**
   * Speech to text, when the provider can do it.
   *
   * Optional on the interface rather than required-and-throwing, so
   * "can this provider hear?" is a property the UI can read instead of an
   * error it has to provoke. Anthropic has no audio input, so it omits this
   * and the advisor hides the microphone.
   */
  transcribe?(audio: AudioInput): Promise<string>;
}

/* --------------------------------- errors --------------------------------- */

/**
 * No key for the selected provider. Answered as 503 — a setup problem on this
 * server, not a failure of the user's request.
 */
export class AiNotConfiguredError extends Error {
  constructor(provider = 'AI') {
    super(`The ${provider} advisor is not configured on this server`);
    this.name = 'AiNotConfiguredError';
  }
}

/** Any other provider failure: transport, rate limit, malformed request. */
export class AIError extends Error {
  readonly status?: number;
  /**
   * How long the provider asked us to wait, in ms, when it said so.
   *
   * A rate limiter knows when its own window reopens and we do not. Guessing
   * with a shorter backoff just burns the remaining attempts before the quota
   * has reset.
   */
  readonly retryAfterMs?: number;

  constructor(message: string, status?: number, retryAfterMs?: number) {
    super(message);
    this.name = 'AIError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * The model refused to answer.
 *
 * Distinct from `AIError` because it is not a fault — it is an outcome, and the
 * user is owed a specific sentence rather than a generic failure. Gemini's
 * safety filters can fire on exactly the material Velvet is about: horror
 * synopses, violent games, mature-rated titles.
 */
export class AiBlockedError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super("I can't discuss that title.");
    this.name = 'AiBlockedError';
    this.reason = reason;
  }
}

/**
 * `finishReason` values that mean "refused", not "finished".
 *
 * Wider than just SAFETY on purpose: RECITATION, BLOCKLIST, PROHIBITED_CONTENT
 * and SPII all end a response early with no usable text, and treating any of
 * them as a generic error is how a refusal reaches the user as a 500.
 */
export const BLOCKING_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'BLOCKLIST',
  'PROHIBITED_CONTENT',
  'SPII',
  'IMAGE_SAFETY',
  'IMAGE_PROHIBITED_CONTENT',
]);

/**
 * The model took too long: no words before the first-text deadline on every
 * model tried, or the answer was still going at the overall deadline.
 * `partial` is whatever text had already streamed, if any.
 */
export class AiTimeoutError extends Error {
  readonly model: string;
  readonly partial: string;
  constructor(model: string, partial = '') {
    super('The advisor took too long to answer');
    this.name = 'AiTimeoutError';
    this.model = model;
    this.partial = partial;
  }
}

/* -------------------------------- retrying -------------------------------- */

const MAX_ATTEMPTS = 3;

/** Retryable: rate limited, or the provider had a bad moment. */
const isRetryable = (status?: number) => status === 429 || (status !== undefined && status >= 500);

/**
 * Longest we will sit on a retry. Gemini's free tier answers a per-minute 429
 * with a ~15s window; anything much beyond that is better surfaced to the user
 * than held open, because a request nobody is still waiting for costs the same.
 */
export const MAX_BACKOFF_MS = 20_000;

/**
 * Whether to retry at all, and for how long.
 *
 * The third clause is the one that matters, and it was missing: a **daily**
 * quota 429 states its own window in the same field a per-minute 429 does, and
 * that number is hours. Capping it at MAX_BACKOFF_MS and retrying anyway made
 * the user wait 20s, then 20s again, for a request that could not succeed
 * before tomorrow. A wait we are not willing to hold is not a wait — it is an
 * answer, and the caller should get it immediately.
 */
export function retryPlan(
  status: number | undefined,
  askedMs: number | undefined,
  attempt: number,
): { retry: boolean; waitMs: number } {
  if (!isRetryable(status)) return { retry: false, waitMs: 0 };
  if (askedMs !== undefined && askedMs > MAX_BACKOFF_MS) return { retry: false, waitMs: 0 };
  // 1.5s base rather than a few hundred ms: a 503 from Gemini is a capacity
  // blip measured in seconds, and retrying inside a second just spends the
  // remaining attempts before it clears.
  return { retry: true, waitMs: Math.min(askedMs ?? 2 ** (attempt - 1) * 1500, MAX_BACKOFF_MS) };
}

/**
 * Anything longer than this is a quota that resets on a clock, not a queue
 * that is briefly full. The distinction is the whole difference between "try
 * again in a moment" and "this server is done for today", and the user is owed
 * whichever is true.
 */
const QUOTA_WINDOW_MS = 60_000;

export type Outage = {
  kind: 'quota' | 'busy';
  /** How long the provider said to wait, when it said so. */
  retryAfterMs?: number;
};

/**
 * Reads a provider failure as a capacity outage, or not one at all.
 *
 * Exported because the controller has to tell these apart: a 502 reading "the
 * advisor could not reply just now" is what a user sees today when the real
 * situation is that the server's daily model quota ran out hours ago, and no
 * amount of retrying on their part will change it.
 */
export function capacityOutage(err: unknown): Outage | null {
  if (!(err instanceof AIError)) return null;
  const { status, retryAfterMs } = err;
  if (status === 429) {
    return {
      kind: retryAfterMs !== undefined && retryAfterMs > QUOTA_WINDOW_MS ? 'quota' : 'busy',
      retryAfterMs,
    };
  }
  if (status !== undefined && status >= 500) return { kind: 'busy', retryAfterMs };
  return null;
}

/**
 * Three attempts, exponential with jitter — but the provider's own retry
 * window wins when it states one.
 *
 * That override is load-bearing on Gemini's free tier: the quota is 5 requests
 * per minute per model, and the 429 carries `retryDelay: 15s`. Plain
 * exponential backoff tops out around a second, so all three attempts would
 * land inside the same closed window and fail identically. Honouring the
 * server's number turns a guaranteed failure into a success on attempt two.
 *
 * 400 is never retried — a malformed request fails identically the second time
 * and the third, so retrying only multiplies the latency before the error the
 * caller was always going to get. Nor is a wait longer than MAX_BACKOFF_MS:
 * see `retryPlan`.
 */
export async function withRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = err instanceof AIError ? err.status : undefined;
      const asked = err instanceof AIError ? err.retryAfterMs : undefined;
      const plan = retryPlan(status, asked, attempt);
      if (!plan.retry || attempt === MAX_ATTEMPTS) throw err;

      const jitter = Math.random() * 250;
      console.warn(
        `${label}: attempt ${attempt} failed (${status}), retrying in ~${Math.round(plan.waitMs)}ms` +
          (asked ? ' (provider-specified)' : ''),
      );
      await new Promise((r) => setTimeout(r, plan.waitMs + jitter));
    }
  }

  throw lastError;
}

/* -------------------------------- logging --------------------------------- */

/**
 * One line per call, so cost is visible from the first day rather than the
 * first invoice. Velvet is free, so the model is pure outgoing spend.
 */
export function logCall(
  provider: string,
  result: Pick<ChatResult, 'model' | 'inputTokens' | 'outputTokens' | 'finishReason'>,
  startedAt: number,
): void {
  console.log(
    `ai ${provider} model=${result.model} in=${result.inputTokens} out=${result.outputTokens} ` +
      `finish=${result.finishReason} ms=${Date.now() - startedAt}`,
  );
}
