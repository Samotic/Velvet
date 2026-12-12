/**
 * The index that makes a message's `clientId` mean "one send".
 *
 * Unique on `(senderId, clientId)`: a voice note retried after its response was
 * lost — the upload landed, the phone never heard back — finds the message it
 * already made rather than storing and uploading a second copy. Partial on
 * `clientId` being a string, because every message written before the field
 * existed has none and must not collide with the others.
 *
 * Its own module so `scripts/migrate-message-client-id-index.ts` can read the
 * definition without registering the model (which would let autoIndex build
 * it outside production and turn the dry run into a write).
 */
export const MESSAGE_CLIENT_ID_INDEX_NAME = 'senderId_1_clientId_1';
export const MESSAGE_CLIENT_ID_INDEX_KEYS = { senderId: 1, clientId: 1 } as const;
export const MESSAGE_CLIENT_ID_INDEX_FILTER = { clientId: { $type: 'string' } } as const;
