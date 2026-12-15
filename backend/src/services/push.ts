import webpush from 'web-push';

// Loads .env before the VAPID variables below are read.
import '../config/env';
import { PushSubscription } from '../models/PushSubscription';

/**
 * Browser push for message alerts while Velvet is closed. Opt-in per browser,
 * from Settings.
 *
 * Needs three variables on the API host, all or nothing:
 *   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY  — `npx web-push generate-vapid-keys`
 *   VAPID_SUBJECT                         — mailto: or https: contact for push services
 * Without them `pushConfigured()` is false, the API says so, and the setting
 * explains that alerts are unavailable instead of offering a switch that does
 * nothing. The private key never leaves this process.
 */
const publicKey = process.env.VAPID_PUBLIC_KEY?.trim() ?? '';
const privateKey = process.env.VAPID_PRIVATE_KEY?.trim() ?? '';
const subject = process.env.VAPID_SUBJECT?.trim() ?? '';

let configured = false;
if (publicKey && privateKey && /^(mailto:|https:)/.test(subject)) {
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configured = true;
  } catch (err) {
    // Names only: the values are secrets.
    console.error('push: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are not a valid pair:', (err as Error).message);
  }
}

export const pushConfigured = (): boolean => configured;
export const vapidPublicKey = (): string | null => (configured ? publicKey : null);

/**
 * The push services a browser may hand us an endpoint for. Anything else is
 * refused at subscribe time: the server POSTs to whatever endpoint is stored,
 * so an unchecked URL would let any account make the API send requests to an
 * address of its choosing.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge (Chromium), Android
  /^jmt\d+\.google\.com$/, // the same Google push service, as some Chromium builds receive it
  /^updates\.push\.services\.mozilla\.com$/, // Firefox
  /^web\.push\.apple\.com$/, // Safari, iPhone (Home Screen apps)
  /^[a-z0-9-]+\.notify\.windows\.com$/, // legacy Edge
];

export function isPushEndpoint(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 1024) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(u.hostname));
  } catch {
    return false;
  }
}

const B64URL = /^[A-Za-z0-9_-]{8,256}={0,2}$/;
export function isPushKeys(raw: unknown): raw is { p256dh: string; auth: string } {
  if (typeof raw !== 'object' || raw === null) return false;
  const k = raw as Record<string, unknown>;
  return typeof k.p256dh === 'string' && B64URL.test(k.p256dh) && typeof k.auth === 'string' && B64URL.test(k.auth);
}

export interface PushPayload {
  title: string;
  body: string;
  /** Path inside Velvet to open on tap, e.g. /messages/<id>. */
  url: string;
  /** Same tag replaces the previous alert, so one chat is one notification. */
  tag: string;
}

/**
 * Sends to every browser the user opted in from. Never throws; a failure is
 * logged by status code and push-service host only, never the endpoint.
 */
export async function sendPush(userId: string, payload: PushPayload): Promise<{ sent: number; removed: number }> {
  const result = { sent: 0, removed: 0 };
  if (!configured) return result;
  try {
    const subs = await PushSubscription.find({ userId }).lean();
    const body = JSON.stringify(payload);
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: s.keys },
            body,
            { TTL: 60 * 60, urgency: 'high', topic: payload.tag.slice(0, 32).replace(/[^A-Za-z0-9_-]/g, '') || undefined },
          );
          result.sent += 1;
          void PushSubscription.updateOne({ _id: s._id }, { $set: { lastUsedAt: new Date() } }).catch(() => {});
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) {
            // The browser unsubscribed or the subscription expired.
            await PushSubscription.deleteOne({ _id: s._id }).catch(() => {});
            result.removed += 1;
            return;
          }
          let host = 'unknown';
          try {
            host = new URL(s.endpoint).hostname;
          } catch {
            /* keep unknown */
          }
          console.error(`push: send failed (${code ?? 'no status'}) via ${host}`);
        }
      }),
    );
  } catch (err) {
    console.error('push: lookup failed:', (err as Error).message);
  }
  return result;
}

/** "Chrome on macOS" from a User-Agent, without storing the string itself. */
export function deviceLabel(ua: string | undefined): string {
  const s = ua ?? '';
  const browser = /Edg\//.test(s)
    ? 'Edge'
    : /Firefox\//.test(s)
      ? 'Firefox'
      : /Chrome\//.test(s)
        ? 'Chrome'
        : /Safari\//.test(s)
          ? 'Safari'
          : 'Browser';
  const os = /iPhone|iPad/.test(s)
    ? 'iOS'
    : /Android/.test(s)
      ? 'Android'
      : /Mac OS X/.test(s)
        ? 'macOS'
        : /Windows/.test(s)
          ? 'Windows'
          : /Linux/.test(s)
            ? 'Linux'
            : 'unknown OS';
  return `${browser} on ${os}`;
}
