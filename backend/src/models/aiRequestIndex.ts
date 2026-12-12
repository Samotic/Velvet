/**
 * The index that makes an advisor question's `requestId` mean "one question".
 *
 * Unique on `(userId, requestId, role)`: one stored question and one answer per
 * id. Without it, two requests carrying the same id (two tabs, or a retry
 * racing a dropped connection) can both find nothing and both write — two
 * copies of the question and two paid model calls. Partial on `requestId`
 * being a string, because turns written before ids existed have none and must
 * not collide with each other.
 *
 * Its own module so `scripts/migrate-ai-request-index.ts` can read the
 * definition without registering the model (which would let autoIndex build
 * it outside production and turn the dry run into a write).
 */
export const AI_REQUEST_INDEX_NAME = 'userId_1_requestId_1_role_1';
export const AI_REQUEST_INDEX_KEYS = { userId: 1, requestId: 1, role: 1 } as const;
export const AI_REQUEST_INDEX_FILTER = { requestId: { $type: 'string' } } as const;
