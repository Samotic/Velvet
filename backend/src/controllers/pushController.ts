import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { PushSubscription } from '../models/PushSubscription';
import { deviceLabel, isPushEndpoint, isPushKeys, pushConfigured, vapidPublicKey } from '../services/push';
import { fail, ok } from '../utils/http';

/** Subscriptions kept per account. Enough for every device someone owns. */
const MAX_PER_USER = 10;

/**
 * GET /api/push/key — `{ configured, publicKey }`. Public by design: the VAPID
 * public key is what a browser needs to subscribe. `configured: false` lets the
 * Settings switch say alerts are unavailable rather than fail on use.
 */
export function key(_req: Request, res: Response): Response {
  return ok(res, { configured: pushConfigured(), publicKey: vapidPublicKey() });
}

/**
 * POST /api/push/subscribe — `{ endpoint, keys: { p256dh, auth } }` from the
 * browser's PushSubscription. Upserts by endpoint, so subscribing twice from
 * one browser is one row, and an endpoint that changes hands follows the
 * account now signed in on that browser.
 */
export async function subscribe(req: Request, res: Response): Promise<Response> {
  try {
    if (!pushConfigured()) return fail(res, 'Browser alerts are not available on this server yet', 503);
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!isPushEndpoint(body.endpoint) || !isPushKeys(body.keys)) {
      return fail(res, 'That browser subscription could not be used', 422);
    }
    const me = new Types.ObjectId(req.user!.userId);
    await PushSubscription.updateOne(
      { endpoint: body.endpoint },
      {
        $set: {
          userId: me,
          keys: { p256dh: body.keys.p256dh, auth: body.keys.auth },
          label: deviceLabel(req.headers['user-agent']),
        },
      },
      { upsert: true },
    );
    // Oldest first out, so a runaway client cannot grow the list without bound.
    const extra = await PushSubscription.find({ userId: me })
      .sort({ createdAt: -1 })
      .skip(MAX_PER_USER)
      .select('_id')
      .lean();
    if (extra.length) await PushSubscription.deleteMany({ _id: { $in: extra.map((e) => e._id) } });
    return ok(res, { subscribed: true }, 201);
  } catch (err) {
    console.error('push subscribe error:', (err as Error).message);
    return fail(res, 'Could not turn on browser alerts', 500);
  }
}

/** DELETE /api/push/subscribe — `{ endpoint }`. Only ever removes my own. */
export async function unsubscribe(req: Request, res: Response): Promise<Response> {
  try {
    const endpoint = (req.body ?? {}).endpoint;
    if (typeof endpoint !== 'string') return fail(res, 'Missing subscription', 422);
    await PushSubscription.deleteOne({ endpoint, userId: req.user!.userId });
    return ok(res, { subscribed: false });
  } catch (err) {
    console.error('push unsubscribe error:', (err as Error).message);
    return fail(res, 'Could not turn off browser alerts', 500);
  }
}
