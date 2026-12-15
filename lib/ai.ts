'use client';

import { api, API_BASE, ApiError, getToken } from './api';
import type { AiChatResponse, AiMessage } from './contentTypes';
// The same encoder direct messages use. A voice note is a voice note; having
// two ways to turn a Blob into a data URL is how the two paths drift.
import { audioDataUrl } from './messages';

/**
 * The AI advisor's client.
 *
 * The system prompt, the taste-profile interpolation and the model choice all
 * live server-side — the browser never sees them, and never holds an API key.
 * This module just carries turns back and forth.
 */

/** The starter questions in the left panel. */
export const SUGGESTED_QUESTIONS = [
  'What should I watch tonight?',
  'Suggest something based on my mood',
  'Why do I always love thrillers?',
  'Best films like Parasite?',
  'Build my personal top 10',
  'Surprise me — something unexpected',
];

export function getAiHistory(signal?: AbortSignal): Promise<AiMessage[]> {
  return api.get<{ messages: AiMessage[] }>('/api/ai/history', { signal }).then((r) => r.messages);
}

/** Starts an empty conversation. The previous one stays stored on the server. */
export function startNewConversation(): Promise<{ conversationId: string }> {
  return api.post<{ conversationId: string }>('/api/ai/conversations');
}

/** One key per question. A retry sends the same key and reuses the stored turn. */
export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface StreamHandlers {
  /** The server stored the question; `messageId` is the pending answer's id. */
  onAccepted?: (e: { requestId: string; userMessage: AiMessage; messageId: string }) => void;
  onDelta?: (text: string) => void;
  onDone?: (e: { message: AiMessage; remaining: number | null; fallback?: boolean }) => void;
  /** Already being answered (another tab, or a double submit). */
  onPending?: (e: { message: AiMessage }) => void;
  onError?: (e: { code: string; message: string; retryable: boolean; messageId?: string }) => void;
}

/**
 * Asks one typed question and reads the answer as it is written.
 *
 * The server answers Server-Sent Events over a POST, so this reads the
 * response body by hand rather than through EventSource (which is GET-only).
 * A refusal before any work starts — the daily cap, a bad request — arrives as
 * an ordinary JSON error and is thrown as an ApiError. If the connection drops
 * after `accepted`, the server keeps going; the caller reloads the thread.
 */
export async function streamAiMessage(
  message: string,
  requestId: string,
  handlers: StreamHandlers,
  opts: { context?: { contentId: string; contentType: string; contentTitle: string }; signal?: AbortSignal } = {},
): Promise<void> {
  const token = getToken();
  const res = await fetch(`${API_BASE}/api/ai/chat/stream`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'text/event-stream',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ message, requestId, context: opts.context, timeZone: timeZone() }),
    signal: opts.signal,
  }).catch(() => {
    throw new ApiError('Cannot reach Velvet right now. Check your connection and try again.', 0);
  });

  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(body?.error ?? 'The advisor could not reply just now.', res.status);
  }

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut: number;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      let event = 'message';
      let data = '';
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) event = line.slice(7);
        else if (line.startsWith('data: ')) data += line.slice(6);
      }
      if (!data) continue;
      const payload = JSON.parse(data);
      if (event === 'accepted') handlers.onAccepted?.(payload);
      else if (event === 'delta') handlers.onDelta?.(payload.text);
      else if (event === 'done') handlers.onDone?.(payload);
      else if (event === 'pending') handlers.onPending?.(payload);
      else if (event === 'error') handlers.onError?.(payload);
    }
  }
}

/**
 * Turns a voice question into text without asking it, so the words can be
 * checked and corrected first. Transcribing is what costs the message; sending
 * the words afterwards under the same requestId is not charged again.
 */
export async function transcribeAiVoice(
  clip: Blob,
  requestId: string,
): Promise<{ transcript: string; remaining: number | null }> {
  if (clip.size > MAX_AI_VOICE_BYTES) throw new Error('That recording is too long');
  const media = await audioDataUrl(clip);
  return api.post<{ transcript: string; remaining: number | null }>('/api/ai/chat', {
    kind: 'audio',
    media,
    transcribeOnly: true,
    requestId,
    timeZone: timeZone(),
  });
}

/**
 * Text as it streams in: `[[Title]]` markers show as the title, and a marker
 * still being written is held back rather than flashing brackets.
 */
export function streamingText(content: string): string {
  const open = content.lastIndexOf('[[');
  const visible = open >= 0 && content.indexOf(']]', open) < 0 ? content.slice(0, open) : content;
  return plainText(visible.replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, '$1'));
}

/**
 * Sends one turn.
 *
 * `contentId`/`contentType` are set when the question came from a detail
 * screen's "Ask AI", so the advisor can be told which title is on screen
 * without the user having to name it.
 */
export function sendAiMessage(
  message: string,
  context?: { contentId: string; contentType: string; contentTitle: string },
): Promise<AiChatResponse> {
  return api.post<AiChatResponse>('/api/ai/chat', { message, context, timeZone: timeZone() });
}

/**
 * The browser's IANA zone, sent with every turn.
 *
 * The advisor is told the current date so it stops answering "what's out now"
 * against its training cutoff, and that date has to be resolved in the user's
 * zone rather than the server's — a host in UTC puts someone in Istanbul a day
 * out for most of the evening, which is exactly when the question gets asked.
 *
 * Wrapped because `resolvedOptions()` can throw on very old engines, and a
 * missing zone is a server-side fallback to UTC, not a failed message.
 */
function timeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The daily allowance, mirroring `AI_FREE_DAILY_MESSAGES` on the server.
 *
 * Only ever used for the line under the composer *before* the first reply of a
 * session tells us the real remaining count. The server owns the limit and
 * enforces it, so a stale value here can misstate the total for one message
 * and never grant one.
 */
export const AI_DAILY_MESSAGES = 25;

/** Matches `MAX_AUDIO_BYTES` / the recorder ceiling used by direct messages. */
export const MAX_AI_VOICE_BYTES = 3 * 1024 * 1024;

/**
 * Asks the advisor a spoken question.
 *
 * The clip is transcribed server-side and everything after that is an ordinary
 * text turn — which is why this returns the same shape as `sendAiMessage` and
 * the caller does not have to branch on how the question was asked.
 */
export async function sendAiVoiceNote(clip: Blob): Promise<AiChatResponse> {
  if (clip.size > MAX_AI_VOICE_BYTES) throw new Error('That recording is too long');

  const media = await audioDataUrl(clip);
  return api.post<AiChatResponse>('/api/ai/chat', {
    kind: 'audio',
    media,
    timeZone: timeZone(),
  });
}

/**
 * Turns the film titles the advisor names into links.
 *
 * The backend wraps recommendations in `[[Title|type|id]]` so we don't have to
 * guess at titles in prose — parsing free text would link the wrong words and
 * miss the ones that matter. Anything unmatched is returned as plain text.
 */
export type AiSegment = { text: string; href?: string };

const LINK_RE = /\[\[([^\]|]+)\|([^\]|]+)\|([^\]]+)\]\]/g;

/**
 * The model writes light markdown despite being asked for prose. The chat
 * renders text, not markdown, so the marks are taken off rather than shown:
 * list markers become bullets, emphasis keeps its words, headings their text.
 */
export function plainText(content: string): string {
  return content
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^([ \t]*)[*-][ \t]+/gm, '$1• ')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/__([^_\n]+?)__/g, '$1')
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, '$1$2');
}

export function parseAiContent(raw: string): AiSegment[] {
  const content = plainText(raw);
  const segments: AiSegment[] = [];
  let last = 0;

  // `exec` in a loop rather than `matchAll`, whose iterator needs a newer
  // downlevel-iteration target than this project compiles to. `LINK_RE` is
  // module-level and global, so reset `lastIndex` before each pass.
  LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_RE.exec(content)) !== null) {
    const [full, title, type, id] = match;
    const at = match.index;
    if (at > last) segments.push({ text: content.slice(last, at) });
    segments.push({ text: title, href: `/${type}/${id}` });
    last = at + full.length;
  }

  if (last < content.length) segments.push({ text: content.slice(last) });
  return segments.length ? segments : [{ text: content }];
}

/* --------------------------- "what is this from?" -------------------------- */

/** Mirrors the server's caps in `POST /api/ai/identify`. */
export const MAX_IDENTIFY_IMAGE_BYTES = 6 * 1024 * 1024;
export const MAX_IDENTIFY_VIDEO_BYTES = 15 * 1024 * 1024;
export const MAX_IDENTIFY_VIDEO_SECONDS = 60;
export const IDENTIFY_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
export const IDENTIFY_VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];

export type IdentifyInput = { kind: 'image' | 'video'; file: File } | { kind: 'link'; url: string };

/** Why a picked file cannot be sent, or null when it can. Checked before upload. */
export async function identifyFileProblem(file: File, kind: 'image' | 'video'): Promise<string | null> {
  const type = (file.type || '').toLowerCase();
  if (kind === 'image') {
    if (!IDENTIFY_IMAGE_TYPES.includes(type)) return 'Use a JPEG, PNG, WebP or HEIC image.';
    if (file.size > MAX_IDENTIFY_IMAGE_BYTES) return 'That image is over 6 MB. Try a screenshot instead.';
    return null;
  }
  if (!IDENTIFY_VIDEO_TYPES.includes(type)) return 'Use an MP4, MOV or WebM video.';
  if (file.size > MAX_IDENTIFY_VIDEO_BYTES) return 'That video is over 15 MB. Trim it to the part you want identified (about 30 seconds).';
  const seconds = await videoSeconds(file);
  if (seconds != null && seconds > MAX_IDENTIFY_VIDEO_SECONDS) return `That video is ${Math.round(seconds)} seconds long. Trim it to under a minute.`;
  return null;
}

function videoSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    const done = (n: number | null) => {
      URL.revokeObjectURL(url);
      resolve(n);
    };
    v.preload = 'metadata';
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => done(null);
    setTimeout(() => done(null), 5000);
    v.src = url;
  });
}

function fileDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read that file'));
    r.readAsDataURL(file);
  });
}

/**
 * Asks which film, series or game a picture, clip or Instagram link is from.
 * A retry sends the same requestId and the same file: the server keeps one
 * question and charges at most once for a successful answer.
 */
export async function identifyMedia(input: IdentifyInput, note: string, requestId: string): Promise<AiChatResponse & { linkStatus?: string }> {
  const body: Record<string, unknown> = { requestId, note, timeZone: timeZone() };
  if (input.kind === 'link') body.link = input.url;
  else body.media = (await fileDataUrl(input.file)).replace(/^data:([^;,]+);[^,]*?base64,/, 'data:$1;base64,');
  return api.post('/api/ai/identify', body);
}

/** The stored label for an identify question starts with one of these. */
export const IDENTIFY_LABEL_RE = /^(\uD83D\uDDBC|\uD83C\uDFAC|\uD83D\uDD17)/;
