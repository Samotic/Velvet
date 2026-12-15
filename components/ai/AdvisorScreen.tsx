'use client';

import CatalogImage from '@/components/ui/CatalogImage';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { useAuth } from '@/components/auth/AuthProvider';
import { useToast } from '@/components/Toast';
import { Close, Mic, Plus, Send, Sparkle, Stop, VelvetMark } from '@/components/icons';
import { Avatar } from '@/components/ui/Avatar';
import { ApiError } from '@/lib/api';
import {
  AI_DAILY_MESSAGES,
  getAiHistory,
  newRequestId,
  parseAiContent,
  startNewConversation,
  streamAiMessage,
  streamingText,
  SUGGESTED_QUESTIONS,
  transcribeAiVoice,
  identifyMedia,
  identifyFileProblem,
  IDENTIFY_IMAGE_TYPES,
  IDENTIFY_LABEL_RE,
  IDENTIFY_VIDEO_TYPES,
  type IdentifyInput,
} from '@/lib/ai';
import { micMessage, useRecorder } from '@/components/messages/useRecorder';
import { MAX_VOICE_SECONDS } from '@/lib/messages';
import { hrefFor, TYPE_LABEL, type AiMessage, type WatchStats } from '@/lib/contentTypes';
import { moodLabel } from '@/lib/onboarding';
import { getWatchStats } from '@/lib/ratings';

/** How often a pending answer is re-read from the server, and for how long. */
const POLL_MS = 2500;
const POLL_FOR_MS = 3 * 60_000;

/** Timings of the last question, readable from the console and by tests. */
declare global {
  interface Window {
    __velvetAi?: { feedbackMs?: number; firstTextMs?: number; doneMs?: number; requestId?: string };
  }
}

export function AdvisorScreen() {
  return (
    <ProtectedRoute>
      <Advisor />
    </ProtectedRoute>
  );
}

/** A question the server refused before storing it (the daily cap, no connection). */
function localFailure(code: string, message: string): AiMessage['error'] {
  return { code, message };
}

function retryable(m: AiMessage): boolean {
  // Retrying cannot help a refusal, the user's own daily cap, or the server's
  // spent model quota; everything else (a timeout, an overload) it can.
  const final = ['blocked', 'limit', 'quota'];
  if (m.status === 'failed') return !final.includes(m.error?.code ?? '');
  return Boolean(m.fallback) && !final.includes(m.error?.code ?? '');
}

function Advisor() {
  const params = useSearchParams();
  const toast = useToast();
  const { user } = useAuth();

  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [stats, setStats] = useState<WatchStats | null>(null);
  const [draft, setDraft] = useState('');
  /** Text of the answer being written, by requestId. Cleared when it lands. */
  const [live, setLive] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  /**
   * A recording whose transcription failed, kept so it can be sent again
   * under the same request id — which the server answers from what it already
   * paid for, if the first attempt did land — instead of being thrown away.
   */
  const [heldClip, setHeldClip] = useState<{ blob: Blob; requestId: string; error: string; retryable: boolean } | null>(null);
  /** A short, non-error voice notice (silence, mic trouble) shown under the field. */
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  /* "What is this from?": one attachment at a time, with the draft as its note. */
  const [attachMenu, setAttachMenu] = useState(false);
  const [attachment, setAttachment] = useState<{ input: IdentifyInput; preview: string | null; name: string } | null>(null);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  /** The file behind each identify question, kept in memory so Retry can resend it. Never stored. */
  const identifyPayloads = useRef(new Map<string, { input: IdentifyInput; note: string }>());
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const attachWrap = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  /** Synchronous guard: a double click lands before React re-renders `busy`. */
  const busyRef = useRef(false);
  /** Requests this tab is reading a stream for; polling leaves those alone. */
  const streaming = useRef(new Set<string>());
  /** Guards the `?q=` autosend so a re-render can't fire it twice. */
  const autoSent = useRef(false);
  /** A transcribed question is already paid for under this id. */
  const voiceRequestId = useRef<string | null>(null);

  /* --- loading and restoring --------------------------------------------- */

  /**
   * The server's thread is the truth. A question this tab could not get stored
   * at all (refused for the daily cap, or no connection) exists only here, so
   * it is kept on top of a reload rather than silently vanishing.
   */
  const applyServer = useCallback((server: AiMessage[]) => {
    setMessages((prev) => {
      const known = new Set(server.map((m) => m.requestId).filter(Boolean));
      const localOnly = prev.filter(
        (m) => m.id.startsWith('local-') && (!m.requestId || !known.has(m.requestId)),
      );
      // A stream this tab is still reading is fresher than the stored row.
      const merged = server.map((m) => {
        if (m.role !== 'assistant' || !m.requestId || !streaming.current.has(m.requestId)) return m;
        return prev.find((p) => p.role === 'assistant' && p.requestId === m.requestId) ?? m;
      });
      return [...merged, ...localOnly];
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      getAiHistory(controller.signal).catch(() => [] as AiMessage[]),
      getWatchStats().catch(() => null),
    ])
      .then(([history, s]) => {
        applyServer(history);
        setStats(s);
      })
      .finally(() => setReady(true));
    return () => controller.abort();
  }, [applyServer]);

  /**
   * An answer can be pending without this tab reading its stream: after a
   * reload, on a second device, or when the connection dropped mid-answer.
   * The server keeps working either way, so the thread is re-read until it
   * lands — or until the server marks it interrupted, which offers Retry.
   */
  const waiting = messages.some(
    (m) => m.role === 'assistant' && m.status === 'pending' && !streaming.current.has(m.requestId ?? ''),
  );
  useEffect(() => {
    if (!waiting) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > POLL_FOR_MS) {
        window.clearInterval(timer);
        return;
      }
      getAiHistory()
        .then(applyServer)
        .catch(() => {});
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting, applyServer]);

  /* --- scrolling -------------------------------------------------------- */

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, live]);

  /* --- asking ------------------------------------------------------------ */

  const patchAnswer = useCallback((requestId: string, patch: Partial<AiMessage> | AiMessage) => {
    setMessages((prev) =>
      prev.map((m) => (m.role === 'assistant' && m.requestId === requestId ? { ...m, ...patch } : m)),
    );
  }, []);

  /**
   * Sends one question, or re-sends one that failed. A retry carries the same
   * requestId, so the server reuses the stored question instead of writing a
   * second copy, and the bubble on screen is the one already there.
   */
  const ask = useCallback(
    async (text: string, retryOf?: string) => {
      const body = text.trim();
      if (!body || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);

      const requestId = retryOf ?? voiceRequestId.current ?? newRequestId();
      if (!retryOf) voiceRequestId.current = null;
      const t0 = performance.now();
      const timings: NonNullable<Window['__velvetAi']> = { requestId };
      window.__velvetAi = timings;
      performance.mark('velvet-ai:send');

      if (retryOf) {
        patchAnswer(requestId, { status: 'pending', error: null, fallback: false, content: '', media: [] });
      } else {
        const now = new Date().toISOString();
        setMessages((prev) => [
          ...prev,
          { id: `local-u-${requestId}`, role: 'user', content: body, suggestions: [], createdAt: now, requestId },
          {
            id: `local-a-${requestId}`,
            role: 'assistant',
            content: '',
            suggestions: [],
            createdAt: now,
            requestId,
            status: 'pending',
          },
        ]);
        setDraft('');
      }
      // Measured after the browser has painted the bubble, not when state was set.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          timings.feedbackMs = Math.round(performance.now() - t0);
          performance.mark('velvet-ai:feedback');
        }),
      );

      let accepted = false;
      let settled = false;
      streaming.current.add(requestId);
      try {
        await streamAiMessage(body, requestId, {
          onAccepted: ({ userMessage, messageId }) => {
            accepted = true;
            setMessages((prev) =>
              prev.map((m) => {
                if (m.requestId !== requestId) return m;
                return m.role === 'user' ? { ...userMessage, requestId } : { ...m, id: messageId };
              }),
            );
          },
          onDelta: (chunk) => {
            if (timings.firstTextMs == null) {
              timings.firstTextMs = Math.round(performance.now() - t0);
              performance.mark('velvet-ai:first-text');
            }
            setLive((prev) => ({ ...prev, [requestId]: (prev[requestId] ?? '') + chunk }));
          },
          onDone: ({ message, remaining: left }) => {
            settled = true;
            timings.doneMs = Math.round(performance.now() - t0);
            performance.mark('velvet-ai:done');
            patchAnswer(requestId, message);
            if (left != null) setRemaining(left);
          },
          onPending: ({ message }) => {
            // Already being answered elsewhere; polling picks it up.
            settled = true;
            patchAnswer(requestId, message);
          },
          onError: (e) => {
            settled = true;
            patchAnswer(requestId, { status: 'failed', error: { code: e.code, message: e.message } });
          },
        });
        if (!settled) {
          // The connection closed without an ending. If the server had the
          // question it is still answering it, so this waits rather than fails.
          patchAnswer(
            requestId,
            accepted
              ? { status: 'pending' }
              : { status: 'failed', error: localFailure('network', 'The connection dropped. Try again.') },
          );
        }
      } catch (err) {
        if (accepted) {
          patchAnswer(requestId, { status: 'pending' });
        } else {
          const status = err instanceof ApiError ? err.status : 0;
          const message = err instanceof ApiError ? err.message : 'The advisor could not reply just now. Try again.';
          // 429 here is this account's own daily allowance, not the provider's.
          patchAnswer(requestId, {
            status: 'failed',
            error: localFailure(status === 429 ? 'limit' : status === 0 ? 'network' : 'error', message),
          });
        }
      } finally {
        streaming.current.delete(requestId);
        setLive((prev) => {
          const next = { ...prev };
          delete next[requestId];
          return next;
        });
        busyRef.current = false;
        setBusy(false);
        inputRef.current?.focus();
      }
    },
    [patchAnswer],
  );

  /**
   * Sends a picture, clip or link with an optional note. Shown at once as a
   * question and a pending answer; a retry reuses the request id and the file.
   */
  const identify = useCallback(
    async (input: IdentifyInput, note: string, retryOf?: string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      const requestId = retryOf ?? newRequestId();
      identifyPayloads.current.set(requestId, { input, note });
      const head = input.kind === 'link' ? `🔗 ${input.url}` : input.kind === 'image' ? '🖼 Screenshot' : '🎬 Video clip';
      const label = `${head} — ${note || 'What is this from?'}`;
      if (retryOf) {
        patchAnswer(requestId, { status: 'pending', error: null, fallback: false, content: '', media: [] });
      } else {
        const now = new Date().toISOString();
        setMessages((prev) => [
          ...prev,
          { id: `local-u-${requestId}`, role: 'user', content: label, suggestions: [], createdAt: now, requestId },
          { id: `local-a-${requestId}`, role: 'assistant', content: '', suggestions: [], createdAt: now, requestId, status: 'pending' },
        ]);
        setDraft('');
        setAttachment(null);
        setLinkDraft(null);
        setAttachError(null);
      }
      try {
        const r = await identifyMedia(input, note, requestId);
        setMessages((prev) =>
          prev.map((m) => {
            if (m.requestId !== requestId) return m;
            return m.role === 'user' ? { ...r.userMessage, requestId } : { ...r.message, requestId };
          }),
        );
        if (r.remaining != null) setRemaining(r.remaining);
        if (r.message.status === 'complete') identifyPayloads.current.delete(requestId);
      } catch (err) {
        const status = err instanceof ApiError ? err.status : 0;
        const message = err instanceof ApiError ? err.message : 'Could not send that. Check your connection and try again.';
        const code = status === 429 ? 'limit' : status === 0 ? 'network' : status === 413 || status === 415 || status === 422 ? 'blocked' : /quota|used up|resets/i.test(message) ? 'quota' : 'error';
        patchAnswer(requestId, { status: 'failed', error: localFailure(code, message) });
      } finally {
        busyRef.current = false;
        setBusy(false);
        inputRef.current?.focus();
      }
    },
    [patchAnswer],
  );

  function retry(answer: AiMessage) {
    const question = messages.find((m) => m.role === 'user' && m.requestId === answer.requestId);
    if (!question || !answer.requestId) return;
    const held = identifyPayloads.current.get(answer.requestId);
    if (held) return void identify(held.input, held.note, answer.requestId);
    // The file is never stored, so after a reload there is nothing to resend.
    if (IDENTIFY_LABEL_RE.test(question.content)) return toast.bad('Attach the picture, clip or link again to try once more.');
    void ask(question.content, answer.requestId);
  }

  async function pickFile(kind: 'image' | 'video', file: File | undefined) {
    setAttachMenu(false);
    if (!file) return;
    const problem = await identifyFileProblem(file, kind);
    if (problem) {
      setAttachError(problem);
      return;
    }
    setAttachError(null);
    setLinkDraft(null);
    setAttachment({ input: { kind, file }, preview: URL.createObjectURL(file), name: file.name || (kind === 'image' ? 'Image' : 'Video') });
    inputRef.current?.focus();
  }

  function addLink() {
    const url = (linkDraft ?? '').trim();
    if (!/^https?:\/\/(www\.|m\.)?(instagram\.com|instagr\.am)\/\S+/i.test(url)) {
      setAttachError('Paste an Instagram post or reel link, like instagram.com/reel/…');
      return;
    }
    setAttachError(null);
    setAttachment({ input: { kind: 'link', url }, preview: null, name: url });
    setLinkDraft(null);
    inputRef.current?.focus();
  }

  function removeAttachment() {
    if (attachment?.preview) URL.revokeObjectURL(attachment.preview);
    setAttachment(null);
  }

  function send() {
    if (attachment) void identify(attachment.input, draft.trim());
    else void ask(draft);
  }

  useEffect(() => {
    if (!attachMenu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !attachWrap.current?.contains(e.target as Node)) setAttachMenu(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [attachMenu]);

  // A question arriving via `?q=` (from a detail page's "Ask AI") sends itself
  // once the history has loaded, so it lands after any prior conversation.
  useEffect(() => {
    if (!ready || autoSent.current) return;
    const q = params.get('q');
    if (!q) return;
    autoSent.current = true;
    void ask(q);
  }, [ready, params, ask]);

  async function onNewConversation() {
    if (busyRef.current) return;
    try {
      await startNewConversation();
      setMessages([]);
      setLive({});
      inputRef.current?.focus();
    } catch (err) {
      toast.bad(err instanceof ApiError ? err.message : 'Could not start a new conversation');
    }
  }

  /* --- voice: the transcript lands in the field to check before sending --- */

  /**
   * Transcribes one clip. A new clip gets a new request id; retrying a held
   * clip reuses its id. The send that follows uses the id of the last clip
   * written out, which the server has marked as already paid for.
   */
  const transcribeClip = useCallback(async (clip: Blob, requestId: string) => {
    setTranscribing(true);
    setHeldClip(null);
    setVoiceNote(null);
    try {
      const { transcript: words, remaining: left } = await transcribeAiVoice(clip, requestId);
      voiceRequestId.current = requestId;
      if (left != null) setRemaining(left);
      setDraft((prev) => (prev.trim() ? `${prev.trim()} ${words}` : words));
      inputRef.current?.focus();
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      const message =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'The advisor could not write out that recording.';
      // Silence, an unreadable format and a spent allowance will not change on
      // a second try; a timeout, a busy model or a dropped connection may.
      const retryable = !(status === 422 || status === 429 || /quota|used up|resets/i.test(message));
      setHeldClip({ blob: clip, requestId, error: message, retryable });
    } finally {
      setTranscribing(false);
    }
  }, []);

  const takeClip = useCallback(
    async (clip: Blob | null, heard = true) => {
      if (!clip || clip.size === 0) return;
      // Refused before upload: no model call, no charge, and no invented words.
      if (!heard) {
        setVoiceNote("I couldn't hear anything in that recording. Check your microphone and try again, or type your question.");
        return;
      }
      await transcribeClip(clip, newRequestId());
    },
    [transcribeClip],
  );

  const takeClipRef = useRef<(clip: Blob | null) => void>(() => {});
  const recorder = useRecorder({
    onAutoStop: (clip, discarded) => {
      if (clip) takeClipRef.current(clip);
      else if (!discarded) setVoiceNote('The recording stopped before any sound was captured — the microphone was interrupted. Try again, or type your question.');
    },
  });
  useEffect(() => {
    takeClipRef.current = (clip) => void takeClip(clip, recorder.wasHeard());
  }, [takeClip, recorder]);

  async function onVoice() {
    if (recorder.recording) {
      const clip = await recorder.stop();
      await takeClip(clip, recorder.wasHeard());
      return;
    }
    setVoiceNote(null);
    const started = await recorder.start();
    if (!started.ok) setVoiceNote(micMessage(started.reason));
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends; Shift+Enter is a newline.
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  const isPro = user?.isPro ?? false;
  const locked = busy || transcribing;

  return (
    <div className="ai-shell">
      {/* ---------------------------- taste panel --------------------------- */}
      <aside className="ai-side">
        <div className="ai-side-user">
          <Avatar src={user?.profilePhoto} name={user?.displayName} size="lg" />
          <div>
            <div className="ai-side-name">{user?.displayName}</div>
            <div className="ai-side-handle">@{user?.username}</div>
          </div>
        </div>

        <div className="ai-side-block">
          <div className="ai-side-label">Your taste</div>
          {user?.favouriteGenres.length ? (
            <div className="ai-side-tags">
              {user.favouriteGenres.map((g) => (
                <span key={g} className="chip static chip-sm">
                  {g}
                </span>
              ))}
            </div>
          ) : (
            <p style={{ fontSize: 13, color: 'var(--muted)' }}>No genres chosen yet.</p>
          )}
          {user?.favouriteMood && (
            <p style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 12 }}>
              Mood: <b style={{ color: 'var(--accent-bright)' }}>{moodLabel(user.favouriteMood)}</b>
            </p>
          )}
        </div>

        <div className="ai-side-block">
          <div className="ai-side-stats">
            <div className="ai-side-stat">
              <div className="n">{stats ? stats.films : '—'}</div>
              <div className="l">Films</div>
            </div>
            <div className="ai-side-stat">
              <div className="n">
                {stats?.averageRating != null ? stats.averageRating.toFixed(1) : '—'}
              </div>
              <div className="l">Avg rating</div>
            </div>
          </div>
          <Link href="/profile/edit" className="btn-outline" style={{ marginTop: 18, width: '100%' }}>
            Update my taste
          </Link>
        </div>

        <div className="ai-suggestions">
          <div className="ai-side-label">Try asking</div>
          {SUGGESTED_QUESTIONS.map((q) => (
            <button key={q} type="button" className="ai-suggestion" disabled={locked} onClick={() => void ask(q)}>
              {q}
            </button>
          ))}
        </div>
      </aside>

      {/* ------------------------------- chat ------------------------------- */}
      <div className="ai-main">
        {messages.length > 0 && (
          <div className="ai-head">
            <button type="button" className="ai-new" disabled={locked} onClick={() => void onNewConversation()}>
              <Plus /> New conversation
            </button>
          </div>
        )}

        <div className="ai-log" ref={logRef}>
          {ready && messages.length === 0 && (
            <div className="empty" style={{ margin: 'auto' }}>
              <div className="empty-ic">
                <Sparkle />
              </div>
              <div className="empty-title">Ask me anything</div>
              <div className="empty-text">
                I know your taste — {user?.favouriteGenres.slice(0, 3).join(', ') || 'tell me more'}
                {user?.favouriteMood ? `, and that you lean ${moodLabel(user.favouriteMood)?.toLowerCase()}` : ''}.
                Ask below, or start with one of these:
              </div>
              {/* Starter prompts sit with the input, not only in the sidebar,
                  which is hidden below 1024px. */}
              <div className="ai-starters">
                {SUGGESTED_QUESTIONS.slice(0, 4).map((q) => (
                  <button key={q} type="button" className="chip" disabled={locked} onClick={() => void ask(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <Turn
              key={m.requestId ? `${m.role}-${m.requestId}` : m.id}
              m={m}
              liveText={m.requestId ? live[m.requestId] : undefined}
              locked={locked}
              onAsk={(q) => void ask(q)}
              onRetry={() => retry(m)}
            />
          ))}
        </div>

        <div className="composer">
          {recorder.recording ? (
            <div className="composer-row recording">
              <button type="button" className="ai-mic" onClick={recorder.cancel} aria-label="Discard recording">
                <Close />
              </button>
              <div className="rec-state">
                <span className="rec-dot" aria-hidden="true" />
                <span className="rec-time">
                  {Math.floor(recorder.seconds / 60)}:{String(recorder.seconds % 60).padStart(2, '0')}
                </span>
                <span className="rec-hint">{MAX_VOICE_SECONDS - recorder.seconds}s left</span>
              </div>
              <button
                type="button"
                className="send-btn"
                onClick={() => void onVoice()}
                aria-label="Stop and write out what I said"
              >
                <Stop />
              </button>
            </div>
          ) : (
            <>
            {(attachment || linkDraft !== null || attachError) && (
              <div className="ai-attach-tray">
                {linkDraft !== null && !attachment && (
                  <div className="ai-attach-link">
                    <input
                      type="url"
                      inputMode="url"
                      autoFocus
                      value={linkDraft}
                      onChange={(e) => setLinkDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addLink();
                        }
                        if (e.key === 'Escape') setLinkDraft(null);
                      }}
                      placeholder="Paste an Instagram post or reel link"
                      aria-label="Instagram link"
                    />
                    <button type="button" className="ai-attach-add" onClick={addLink}>
                      Add
                    </button>
                    <button type="button" className="ai-attach-x" onClick={() => setLinkDraft(null)} aria-label="Cancel link">
                      <Close />
                    </button>
                  </div>
                )}
                {attachment && (
                  <div className="ai-attach-chip">
                    {attachment.input.kind === 'image' && attachment.preview && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={attachment.preview} alt="" className="ai-attach-thumb" />
                    )}
                    {attachment.input.kind === 'video' && attachment.preview && (
                      <video src={attachment.preview} muted playsInline preload="metadata" className="ai-attach-thumb" aria-hidden="true" />
                    )}
                    <span className="ai-attach-name">
                      <span className="ai-attach-kind">
                        {attachment.input.kind === 'image' ? 'Image' : attachment.input.kind === 'video' ? 'Video' : 'Instagram link'}
                      </span>
                      <span className="ai-attach-file">{attachment.name}</span>
                    </span>
                    <button type="button" className="ai-attach-x" onClick={removeAttachment} aria-label="Remove attachment">
                      <Close />
                    </button>
                  </div>
                )}
                {attachError && (
                  <p className="ai-attach-error" role="alert">
                    {attachError}
                  </p>
                )}
              </div>
            )}
            <div className="composer-row">
              <div className="ai-attach" ref={attachWrap}>
                <button
                  type="button"
                  className="ai-mic"
                  disabled={locked}
                  aria-haspopup="menu"
                  aria-expanded={attachMenu}
                  onClick={() => setAttachMenu((o) => !o)}
                  aria-label="Identify a film, series or game from a link, image or video"
                  title="What is this from?"
                >
                  <Plus />
                </button>
                {attachMenu && (
                  <div className="ai-attach-menu" role="menu">
                    <p className="ai-attach-menu-head">What is this from?</p>
                    <button type="button" role="menuitem" onClick={() => { setAttachMenu(false); setAttachment(null); setLinkDraft(''); }}>
                      Share an Instagram link
                    </button>
                    <button type="button" role="menuitem" onClick={() => imageInput.current?.click()}>
                      Upload a screenshot
                    </button>
                    <button type="button" role="menuitem" onClick={() => videoInput.current?.click()}>
                      Upload a short video
                    </button>
                  </div>
                )}
                <input
                  ref={imageInput}
                  type="file"
                  accept={IDENTIFY_IMAGE_TYPES.join(',')}
                  hidden
                  onChange={(e) => {
                    void pickFile('image', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={videoInput}
                  type="file"
                  accept={IDENTIFY_VIDEO_TYPES.join(',')}
                  hidden
                  onChange={(e) => {
                    void pickFile('video', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
              <textarea
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder={
                  transcribing
                    ? 'Writing out what you said… (you can keep typing)'
                    : attachment
                      ? 'Add a note (optional): a line you remember, where you saw it…'
                      : 'What are you in the mood for?'
                }
                rows={1}
                aria-label="Message the advisor"
              />
              {/* Hidden where the browser cannot record — `getUserMedia` needs a
                  secure context, so on plain http this button could only fail. */}
              {recorder.supported && (
                <button
                  type="button"
                  className="ai-mic"
                  disabled={locked}
                  onClick={() => void onVoice()}
                  aria-label="Ask by voice"
                >
                  <Mic />
                </button>
              )}
              <button
                type="button"
                className="send-btn"
                disabled={attachment ? busy : !draft.trim() || busy}
                onClick={send}
                aria-label={attachment ? 'Send for identification' : 'Send'}
              >
                <Send />
              </button>
            </div>
            </>
          )}

          {heldClip && !recorder.recording && (
            <div className="ai-voice-held" role="alert">
              <span>{heldClip.error}</span>
              {heldClip.retryable && (
                <button
                  type="button"
                  className="ai-retry"
                  disabled={transcribing}
                  onClick={() => void transcribeClip(heldClip.blob, heldClip.requestId)}
                >
                  Try again
                </button>
              )}
              <button type="button" className="ai-voice-discard" onClick={() => setHeldClip(null)}>
                {heldClip.retryable ? 'Discard' : 'Dismiss'}
              </button>
            </div>
          )}
          {voiceNote && !recorder.recording && !heldClip && (
            <p className="ai-voice-note" role="status">
              {voiceNote}
            </p>
          )}

          <p className="composer-note">
            {transcribing
              ? 'Check the words, then send'
              : isPro
                ? 'Unlimited messages'
                : remaining !== null
                  ? `${remaining} ${remaining === 1 ? 'message' : 'messages'} left today`
                  : `${AI_DAILY_MESSAGES} messages a day · resets each morning`}
          </p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */

function Turn({
  m,
  liveText,
  locked,
  onAsk,
  onRetry,
}: {
  m: AiMessage;
  liveText?: string;
  locked: boolean;
  onAsk: (q: string) => void;
  onRetry: () => void;
}) {
  if (m.role === 'user') {
    return (
      <div className="msg from-me">
        <div style={{ minWidth: 0 }}>
          <div className="msg-bubble">{m.content}</div>
        </div>
      </div>
    );
  }

  const pending = m.status === 'pending';
  const failed = m.status === 'failed';
  const shown = pending && liveText ? streamingText(liveText) : '';

  return (
    <div className="msg from-ai" aria-busy={pending || undefined}>
      <span className="msg-avatar" aria-hidden>
        <VelvetMark size={17} />
      </span>

      <div style={{ minWidth: 0 }}>
        {pending && !shown && (
          <div className="msg-bubble ai-pending" role="status">
            <span className="typing" aria-hidden>
              <i />
              <i />
              <i />
            </span>
            <span className="ai-pending-label">Thinking…</span>
          </div>
        )}

        {pending && shown && (
          <div className="msg-bubble" aria-live="polite">
            {shown}
            <span className="ai-caret" aria-hidden />
          </div>
        )}

        {failed && (
          <div className="msg-bubble ai-error" role="alert">
            <span>{m.error?.message ?? 'The advisor could not reply just now.'}</span>
            {retryable(m) && (
              <button type="button" className="ai-retry" disabled={locked} onClick={onRetry}>
                Retry
              </button>
            )}
          </div>
        )}

        {!pending && !failed && (
          <div className="msg-bubble">
            {parseAiContent(m.content).map((seg, i) =>
              seg.href ? (
                <Link key={i} href={seg.href}>
                  {seg.text}
                </Link>
              ) : (
                <span key={i}>{seg.text}</span>
              ),
            )}
          </div>
        )}

        {m.fallback && !pending && (
          <p className="ai-fallback-note">
            {m.error?.code === 'quota' && m.error.message
              ? `${m.error.message} Meanwhile, these are catalogue matches, not a full answer.`
              : 'These are catalogue matches, not a full answer.'}{' '}
            {retryable(m) && (
              <button type="button" className="ai-retry" disabled={locked} onClick={onRetry}>
                Retry
              </button>
            )}
          </p>
        )}

        {/*
          Each card is a title the server matched to a real catalogue id, so
          its link always lands on a real page. Never generated artwork.
        */}
        {!pending && (m.media?.length ?? 0) > 0 && (
          <div className="ai-media">
            {m.media!.map((art) => {
              const meta = [
                TYPE_LABEL[art.contentType],
                art.year || null,
                art.runtimeMinutes ? `${art.runtimeMinutes} min` : null,
              ].filter(Boolean);
              return (
                <Link
                  key={`${art.contentType}-${art.contentId}`}
                  href={hrefFor(art.contentType, art.contentId)}
                  className="ai-pick"
                >
                  <span className="ai-media-item" style={{ aspectRatio: String(art.aspect) }}>
                    <CatalogImage src={art.url} alt="" variant="card" sizes="72px" />
                  </span>
                  <span className="ai-pick-text">
                    <span className="ai-pick-type">{meta.join(' · ')}</span>
                    <span className="ai-pick-title">{art.title}</span>
                    {art.reason && <span className="ai-pick-reason">{art.reason}</span>}
                    <span className="ai-pick-go">View title →</span>
                  </span>
                </Link>
              );
            })}
          </div>
        )}

        {!pending && !failed && m.suggestions.length > 0 && (
          <div className="msg-chips">
            {m.suggestions.map((s) => (
              <button key={s} type="button" className="chip chip-sm" disabled={locked} onClick={() => onAsk(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
