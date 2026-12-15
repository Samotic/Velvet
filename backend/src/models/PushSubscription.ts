import { Schema, model, type Model, type Types } from 'mongoose';

/**
 * One browser that opted in to message alerts while Velvet is closed.
 *
 * `endpoint` is a capability URL issued by the browser's push service: anyone
 * holding it (and the keys) can send that browser a notification. It is never
 * returned to a client, never logged in full, and deleted as soon as the push
 * service reports it gone (404/410).
 */
export interface IPushSubscription {
  userId: Types.ObjectId;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** "Chrome on macOS" — so a future settings list can name each device. */
  label: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

const pushSubscriptionSchema = new Schema<IPushSubscription>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    endpoint: { type: String, required: true },
    keys: {
      p256dh: { type: String, required: true },
      auth: { type: String, required: true },
    },
    label: { type: String, default: '' },
    lastUsedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

/**
 * Both are conveniences, not correctness: writes upsert by endpoint, and the
 * collection holds a handful of rows per user. Production has autoIndex off, so
 * without them everything still works, just with a collection scan.
 */
pushSubscriptionSchema.index({ endpoint: 1 }, { unique: true });
pushSubscriptionSchema.index({ userId: 1 });

export type PushSubscriptionModel = Model<IPushSubscription>;
export const PushSubscription: PushSubscriptionModel = model<IPushSubscription>(
  'PushSubscription',
  pushSubscriptionSchema,
);
