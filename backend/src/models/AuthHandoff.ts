import { Schema, model, type Types } from 'mongoose';

/**
 * A short-lived, single-use handoff between the Google callback and the
 * browser. Only the SHA-256 of the code is stored; the raw code exists in the
 * redirect URL and nowhere else, and it is worthless once used or expired.
 *
 * - `login`: trades for a session at POST /api/auth/google/exchange. 60s.
 * - `link`: a Google identity waiting for its owner to prove they own the
 *   matching Velvet account (by signing in with its password). 10 min.
 *
 * The TTL index tidies expired rows where indexes are built; correctness never
 * depends on it — every read checks `expiresAt` in the same query.
 */
export interface IAuthHandoff {
  codeHash: string;
  purpose: 'login' | 'link';
  userId: Types.ObjectId | null;
  googleId: string | null;
  email: string | null;
  picture: string | null;
  next: string | null;
  /** base64url SHA-256 of the verifier the starting browser keeps. */
  challenge: string;
  onboarding: boolean;
  expiresAt: Date;
}

const authHandoffSchema = new Schema<IAuthHandoff>(
  {
    codeHash: { type: String, required: true, unique: true },
    purpose: { type: String, enum: ['login', 'link'], required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    googleId: { type: String, default: null },
    email: { type: String, default: null },
    picture: { type: String, default: null },
    next: { type: String, default: null },
    challenge: { type: String, required: true },
    onboarding: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

authHandoffSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthHandoff = model<IAuthHandoff>('AuthHandoff', authHandoffSchema);
