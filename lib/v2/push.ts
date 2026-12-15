'use client';

import { api } from '@/lib/api';

/**
 * Opt-in browser alerts for messages while Velvet is closed.
 *
 * States, as the Settings switch words them:
 *  - `unsupported`  this browser has no Web Push.
 *  - `install`      iPhone or iPad Safari: push only reaches Velvet once it is
 *                   added to the Home Screen and opened from there.
 *  - `unavailable`  the server has no push keys configured yet.
 *  - `denied`       the person blocked notifications for this site; only the
 *                   browser's own settings can undo that.
 *  - `off` / `on`.
 */
export type PushState = 'unsupported' | 'install' | 'unavailable' | 'denied' | 'off' | 'on';

const SW_URL = '/velvet-push-sw.js';

function supported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function iosBrowserTab(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches;
  return ios && !standalone;
}

async function serverKey(): Promise<string | null> {
  const r = await api.get<{ configured: boolean; publicKey: string | null }>('/api/push/key', { auth: false });
  return r.configured ? r.publicKey : null;
}

function keyBytes(base64url: string): Uint8Array {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function pushState(): Promise<PushState> {
  if (iosBrowserTab()) return 'install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    if (!(await serverKey())) return 'unavailable';
  } catch {
    return 'unavailable';
  }
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Asks the browser, subscribes, and registers this browser with Velvet. */
export async function enablePush(): Promise<PushState> {
  if (iosBrowserTab()) return 'install';
  if (!supported()) return 'unsupported';
  const key = await serverKey();
  if (!key) return 'unavailable';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  await navigator.serviceWorker.register(SW_URL, { scope: '/' });
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes(key) as BufferSource,
    }));
  const json = sub.toJSON();
  try {
    await api.post('/api/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
  } catch (err) {
    // Velvet refused it: drop the browser's half too, or the switch would read
    // "on" (a subscription exists) while nothing could ever be delivered.
    await sub.unsubscribe().catch(() => false);
    throw err;
  }
  return 'on';
}

/** Stops alerts on this browser only; other devices keep theirs. */
export async function disablePush(): Promise<PushState> {
  if (!supported()) return 'unsupported';
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api.del('/api/push/subscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe().catch(() => false);
  }
  return 'off';
}

/**
 * Called just before signing out, while the session can still reach the API:
 * a shared browser must not keep receiving the last person's messages. Best
 * effort and bounded, so signing out never waits on it for long.
 */
export async function forgetPushOnSignOut(): Promise<void> {
  if (!supported()) return;
  await Promise.race([disablePush().catch(() => 'off'), new Promise((r) => setTimeout(r, 1500))]);
}
