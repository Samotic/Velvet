import { env } from '../../config/env';

import { buildSystemPrompt, type AdvisorTurn, type TasteProfile } from './advisor';
import { anthropicProvider } from './anthropic';
import { geminiProvider } from './gemini';
import { AIError, type AIProvider } from './provider';

/**
 * The only module the rest of the server imports for anything AI.
 *
 * Nothing outside this directory should reach for `./gemini` or `./anthropic`
 * directly — that is what turns a provider swap from a config change back into
 * a code change. The acceptance criteria grep for it.
 */

/** Chosen once at import: the flag cannot change under a running process. */
const provider: AIProvider = env.aiProvider === 'anthropic' ? anthropicProvider : geminiProvider;

/** Which provider is live. Logged at boot and useful in error copy. */
export const activeProvider = provider.name;

/**
 * Sends one turn to the advisor and returns the reply text.
 *
 * `history` is the recent conversation, oldest first, excluding the new message.
 * It is trimmed by the caller — replaying an unbounded history would grow cost
 * without improving answers.
 */
export async function askAdvisor(opts: {
  profile: TasteProfile;
  history: AdvisorTurn[];
  message: string;
  filmContext?: string;
  /** IANA zone from the browser, so "tonight" means the user's tonight. */
  timeZone?: string | null;
}): Promise<string> {
  const result = await provider.chat(
    [
      ...opts.history.map((t) => ({ role: t.role, content: t.content })),
      { role: 'user' as const, content: opts.message },
    ],
    { system: buildSystemPrompt(opts.profile, opts.filmContext, opts.timeZone) },
  );

  return result.text || "I didn't manage a reply there — ask me again?";
}

/**
 * Turns a spoken question into the text the rest of the advisor already
 * handles.
 *
 * A second call rather than sending the audio along with the conversation, and
 * the extra call buys something specific: from here on a voice note **is** a
 * text message. History replay, `[[Title]]` extraction, the follow-up chips
 * and the daily quota all keep working untouched, where a parallel audio path
 * would need each of them taught a second shape.
 *
 * The alternative — one multimodal call answering the audio directly — cannot
 * produce the transcript the stored history needs without asking the model to
 * emit both in one reply, and pulling two values out of one prose response is
 * exactly the fence-parsing this codebase refuses elsewhere.
 *
 * Output is capped hard. This is a transcription, not an answer, and an
 * unbounded ceiling on a call that should return a sentence is how a stuck
 * model turns into a bill.
 */
/** Turns replayed as context, and the most characters kept from each. */
export const HISTORY_CAP = { turns: 6, chars: 1200 };

/**
 * Streams one advisor answer.
 *
 * `grounding` is the catalogue block for a recommendation question; it rides
 * at the end of the system prompt. History is capped in turns and characters
 * so a long thread does not grow every request. A provider with no streaming
 * deadlines falls back to one plain call, reported as a single delta.
 */
export async function askAdvisorStream(opts: {
  profile: TasteProfile;
  history: AdvisorTurn[];
  message: string;
  filmContext?: string;
  timeZone?: string | null;
  grounding?: string;
  onDelta?: (text: string) => void;
  onModel?: (model: string) => void;
}): Promise<{ text: string; model: string; firstTextMs: number | null }> {
  const history = opts.history.slice(-HISTORY_CAP.turns).map((t) => ({
    role: t.role,
    content: t.content.length > HISTORY_CAP.chars ? `${t.content.slice(0, HISTORY_CAP.chars)}…` : t.content,
  }));
  const system = [buildSystemPrompt(opts.profile, opts.filmContext, opts.timeZone), opts.grounding]
    .filter(Boolean)
    .join('\n\n');
  const messages = [...history, { role: 'user' as const, content: opts.message }];

  if (provider.chatStream) {
    const r = await provider.chatStream(messages, { system, onDelta: opts.onDelta, onModel: opts.onModel });
    return { text: r.text, model: r.model, firstTextMs: r.firstTextMs };
  }
  const started = Date.now();
  const r = await provider.chat(messages, { system });
  opts.onDelta?.(r.text);
  return { text: r.text, model: r.model, firstTextMs: Date.now() - started };
}

export async function transcribe(audio: { data: string; mimeType: string }): Promise<string> {
  if (!provider.transcribe) {
    // No status: this is a configuration fact about the running provider,
    // not something the upstream API refused.
    throw new AIError(`${provider.name} cannot accept audio`);
  }
  return provider.transcribe(audio);
}

/** Whether the live provider can hear. Lets the UI hide the mic rather than
 *  offer a button whose only outcome is an error. */
export const supportsVoice = typeof provider.transcribe === 'function';

export { buildSystemPrompt, extractTitles, followUps } from './advisor';
export type { AdvisorTurn, TasteProfile } from './advisor';
export {
  AIError,
  AiBlockedError,
  AiNotConfiguredError,
  AiTimeoutError,
  capacityOutage,
  type AIProvider,
  type Outage,
  type ChatMessage,
  type ChatOptions,
  type ChatResult,
} from './provider';
