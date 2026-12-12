'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { MAX_VOICE_SECONDS } from '@/lib/messages';

/**
 * Microphone capture for voice notes.
 *
 * ── The container ──
 * Browsers disagree on what MediaRecorder produces: Chrome and Firefox give
 * webm/opus, Safari gives mp4/aac. Rather than force one and fail on the
 * others, the first supported type wins and the backend's audio pattern accepts
 * all of them.
 *
 * ── Releasing the microphone ──
 * `MediaRecorder.stop()` ends the recording but leaves the underlying tracks
 * live, which keeps the browser's "recording" indicator lit and the mic held
 * open. Every exit path here goes through `release()`, including unmount — a
 * component that stops recording by navigating away must not leave the tab
 * holding the microphone.
 *
 * ── Secure context ──
 * `getUserMedia` is unavailable on plain http outside localhost, so in
 * production this only works over https. `supported` reflects that, and the
 * composer hides the button rather than offering one that cannot work.
 */
/** Why the microphone could not be opened — each one gets its own sentence. */
export type MicFailure = 'denied' | 'no-device' | 'busy' | 'insecure' | 'unsupported';

/** What to tell the user for each failure. Typed input stays available either way. */
export function micMessage(reason: MicFailure): string {
  switch (reason) {
    case 'denied':
      return 'Microphone access is off for Velvet. Allow it in your browser’s site settings (on iPhone: Settings › Apps › Safari › Microphone), then try again.';
    case 'no-device':
      return 'No microphone was found on this device.';
    case 'busy':
      return 'Your microphone is being used by another app. Close it, then try again.';
    case 'insecure':
      return 'Voice needs a secure (https) connection.';
    default:
      return 'This browser can’t record audio. You can still type.';
  }
}

/**
 * The loudest sample a clip must reach to count as speech. Room noise on a
 * phone sits well under it; a voice at arm’s length is many times over.
 */
const HEARD_PEAK = 0.02;

/**
 * `onAutoStop` runs when a recording ends without the user pressing stop. `clip`
 * is null when it was discarded, or when the browser ended it before any audio
 * was captured — `discarded` tells the two apart, so the second can be said
 * out loud instead of the composer silently resetting.
 */
export function useRecorder(
  opts: { onAutoStop?: (clip: Blob | null, discarded: boolean) => void } = {},
) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [supported, setSupported] = useState(false);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const settleRef = useRef<((clip: Blob | null) => void) | null>(null);
  const discardRef = useRef(false);
  /** True when the ceiling stopped the recorder, not the user. */
  const autoRef = useRef(false);
  /**
   * Loudness tracking, for refusing a silent clip before it is uploaded or
   * transcribed. `null` peak means it could not be measured (an AudioContext
   * that never started, as iOS does outside a gesture) — never treated as silence.
   */
  const meterRef = useRef<{ ctx: AudioContext; timer: ReturnType<typeof setInterval> } | null>(null);
  const peakRef = useRef<number | null>(null);
  const heardRef = useRef(true);
  /** Held in a ref so `start` does not need the callback in its deps. */
  const onAutoStopRef = useRef(opts.onAutoStop);
  onAutoStopRef.current = opts.onAutoStop;

  // Feature detection runs in an effect: `navigator` doesn't exist while the
  // component is being rendered on the server.
  useEffect(() => {
    setSupported(
      typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices?.getUserMedia) &&
        typeof window !== 'undefined' &&
        typeof window.MediaRecorder !== 'undefined',
    );
  }, []);

  const release = useCallback(() => {
    if (tickRef.current) clearInterval(tickRef.current);
    tickRef.current = null;
    if (meterRef.current) {
      clearInterval(meterRef.current.timer);
      void meterRef.current.ctx.close().catch(() => {});
      meterRef.current = null;
    }
    // Stopping the tracks is what actually frees the microphone.
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    setRecording(false);
    setSeconds(0);
  }, []);

  // Never leave the mic open because the thread unmounted mid-recording.
  useEffect(() => () => release(), [release]);

  /** Begins capture. Resolves `{ ok: false, reason }` when the mic cannot be opened. */
  const start = useCallback(async (): Promise<{ ok: true } | { ok: false; reason: MicFailure }> => {
    if (recorderRef.current) return { ok: false, reason: 'busy' };
    if (typeof window !== 'undefined' && !window.isSecureContext) return { ok: false, reason: 'insecure' };
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === 'undefined') {
      return { ok: false, reason: 'unsupported' };
    }

    /**
     * Made before the await, while the tap still counts as a user gesture:
     * iOS Safari leaves an AudioContext created afterwards suspended, and a
     * suspended meter reads zeros — which would wrongly call every clip silent.
     */
    let ctx: AudioContext | null = null;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      ctx = AC ? new AC() : null;
      void ctx?.resume().catch(() => {});
    } catch {
      ctx = null;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      void ctx?.close().catch(() => {});
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') return { ok: false, reason: 'denied' };
      if (name === 'NotFoundError' || name === 'OverconstrainedError') return { ok: false, reason: 'no-device' };
      if (name === 'NotReadableError' || name === 'AbortError') return { ok: false, reason: 'busy' };
      return { ok: false, reason: 'unsupported' };
    }

    peakRef.current = null;
    heardRef.current = true;
    if (ctx) {
      try {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const buf = new Float32Array(analyser.fftSize);
        const timer = setInterval(() => {
          if (ctx!.state !== 'running') return;
          analyser.getFloatTimeDomainData(buf);
          let peak = 0;
          for (let i = 0; i < buf.length; i += 1) peak = Math.max(peak, Math.abs(buf[i]));
          peakRef.current = Math.max(peakRef.current ?? 0, peak);
        }, 100);
        meterRef.current = { ctx, timer };
      } catch {
        void ctx.close().catch(() => {});
      }
    }

    const preferred = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4',
    ];
    const mimeType = preferred.find((t) => MediaRecorder.isTypeSupported(t));

    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    chunksRef.current = [];
    discardRef.current = false;

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunksRef.current.push(e.data);
    };

    recorder.onstop = () => {
      const settle = settleRef.current;
      settleRef.current = null;
      autoRef.current = false;
      // Unmeasured counts as heard: a false "silent" would block a real question.
      heardRef.current = peakRef.current === null || peakRef.current >= HEARD_PEAK;
      // `recorder.mimeType` rather than the requested one: the browser is
      // allowed to pick something else, and the Blob must be labelled with
      // what is actually inside it or the server rejects the data URL.
      const clip = discardRef.current
        ? null
        : new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
      release();

      if (settle) {
        settle(clip);
        return;
      }
      /**
       * Nobody is awaiting `stop()`: the ceiling stopped it, or the browser did —
       * a phone call, another app taking the microphone, Safari going to the
       * background, headphones disconnecting. Either way the clip is handed on
       * so it reaches the preview. Only the ceiling used to be handled, so a
       * recording the browser ended vanished with no preview and no error
       * (reproduced in WebKit). A discarded recording arrives here as `null`.
       */
      onAutoStopRef.current?.(clip && clip.size > 0 ? clip : null, discardRef.current);
    };

    recorderRef.current = recorder;
    streamRef.current = stream;
    /**
     * A slice every second, not one blob at the end. Stopped abruptly — the
     * track ended under it — WebKit delivered no data at all, so everything
     * recorded was lost; with slices, everything up to the last second survives.
     */
    recorder.start(1000);
    setRecording(true);
    setSeconds(0);

    /**
     * Elapsed time comes from a clock reading, not a tick count. `setInterval`
     * drifts, and a backgrounded tab throttles it to once a minute — counting
     * ticks would let a recording run well past the ceiling while the display
     * insisted it had not, and the server would then reject the clip.
     *
     * The stop also happens here rather than inside a `setSeconds` updater.
     * An updater must be pure; StrictMode double-invokes it, which called
     * `stop()` twice.
     */
    const startedAt = Date.now();
    tickRef.current = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setSeconds(Math.min(elapsed, MAX_VOICE_SECONDS));
      if (elapsed >= MAX_VOICE_SECONDS && recorderRef.current?.state === 'recording') {
        autoRef.current = true;
        recorderRef.current.stop();
      }
    }, 250);

    return { ok: true };
  }, [release]);

  /** Ends capture and hands back the clip. Null if there was nothing to give. */
  const stop = useCallback((): Promise<Blob | null> => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      release();
      return Promise.resolve(null);
    }
    return new Promise<Blob | null>((resolve) => {
      settleRef.current = resolve;
      recorder.stop();
    });
  }, [release]);

  /** Ends capture and throws the clip away. */
  const cancel = useCallback(() => {
    discardRef.current = true;
    autoRef.current = false;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    else release();
  }, [release]);

  /** After `stop()`: false when the clip never rose above silence. */
  const wasHeard = useCallback(() => heardRef.current, []);

  return { recording, seconds, supported, start, stop, cancel, wasHeard };
}
