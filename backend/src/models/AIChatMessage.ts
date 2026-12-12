import { Schema, model, type Types, type Model } from 'mongoose';
import { AI_REQUEST_INDEX_FILTER, AI_REQUEST_INDEX_KEYS, AI_REQUEST_INDEX_NAME } from './aiRequestIndex';

import { POSTER_ASPECT, type AdvisorMedia } from '../services/catalogTypes';
import { CONTENT_TYPES } from './User';

/**
 * One turn of the AI advisor conversation. Stored per user so history survives
 * reloads, and so each request can replay recent turns to the model as context.
 *
 * `suggestions` holds the follow-up chips the UI shows under an assistant
 * message; they're derived once at generation time rather than recomputed.
 */
export interface IAIChatMessage {
  userId: Types.ObjectId;
  role: 'user' | 'assistant';
  content: string;
  suggestions: string[];
  /**
   * Artwork resolved from the `[[Title]]` markers in `content`.
   *
   * Stored rather than re-resolved on every history read: the catalogue search
   * is cached but not free, and a poster for a title the advisor named three
   * weeks ago should not depend on that title still being findable today.
   * Assistant messages only — a user turn has none.
   */
  media: AdvisorMedia[];
  /**
   * Which conversation this turn belongs to. Null for every turn written before
   * conversations existed: those form the user's original thread, which stays
   * readable until they start a new one.
   */
  conversationId: string | null;
  /**
   * `pending` while the answer is being written, `failed` when it could not be.
   * A user turn is always `complete`. Stored, so a reload mid-answer shows the
   * question and the waiting state instead of an empty thread.
   */
  status: 'pending' | 'complete' | 'failed';
  /** The client's key for one question: a retry carries it and reuses the turn. */
  requestId: string | null;
  /** Why an answer failed — a category and the sentence shown, never content. */
  error: { code: string; message: string } | null;
  /** Answered from catalogue matches alone because the model could not answer. */
  fallback: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/** Mirrors `AdvisorMedia`. Subdocument with no `_id`: these are values on the
 *  message, not rows anything addresses. */
const mediaSchema = new Schema<AdvisorMedia>(
  {
    contentId: { type: String, required: true },
    contentType: { type: String, enum: CONTENT_TYPES, required: true },
    title: { type: String, default: '' },
    url: { type: String, required: true },
    kind: { type: String, enum: ['poster'], default: 'poster' },
    aspect: { type: Number, default: POSTER_ASPECT },
    year: { type: String, default: null },
    runtimeMinutes: { type: Number, default: null },
    /** The model's sentence about this pick, for the card. */
    reason: { type: String, default: '' },
  },
  { _id: false },
);

const aiChatMessageSchema = new Schema<IAIChatMessage>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    // Empty while an answer is pending.
    content: { type: String, default: '' },
    suggestions: { type: [String], default: [] },
    media: { type: [mediaSchema], default: () => [] },
    conversationId: { type: String, default: null },
    status: { type: String, enum: ['pending', 'complete', 'failed'], default: 'complete' },
    requestId: { type: String, default: null },
    error: {
      type: new Schema({ code: String, message: String }, { _id: false }),
      default: null,
    },
    fallback: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        ret.id = ret._id;
        delete ret._id;
        delete ret.__v;
        return ret;
      },
    },
  },
);

/** History replay: this user's turns in order. */
aiChatMessageSchema.index({ userId: 1, createdAt: 1 });
// The thread read: one conversation, in order.
aiChatMessageSchema.index({ userId: 1, conversationId: 1, createdAt: 1 });
// One question and one answer per requestId — the duplicate guard, not just a
// lookup. See aiRequestIndex.ts; production builds it by migration.
aiChatMessageSchema.index(
  { ...AI_REQUEST_INDEX_KEYS },
  { name: AI_REQUEST_INDEX_NAME, unique: true, partialFilterExpression: { ...AI_REQUEST_INDEX_FILTER } },
);

export type AIChatMessageModel = Model<IAIChatMessage>;

export const AIChatMessage: AIChatMessageModel = model<IAIChatMessage>(
  'AIChatMessage',
  aiChatMessageSchema,
);
