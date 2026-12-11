/**
 * Reviews: the rules, kept pure so they can be tested without a database.
 *
 * A review is the text on a rating document, so it has no life of its own:
 * editing it must never touch the stars, and deleting it clears the text and
 * keeps the rating. Three timestamps describe it —
 *
 *   reviewedAt       when the text was first published (older rows: createdAt)
 *   reviewEditedAt   when published text last changed ("Edited")
 *   reviewDeletedAt  set when a review WITH replies is deleted, so other
 *                    people's replies stay readable under "Review deleted"
 *
 * Both write paths — the rating panel (POST /api/ratings) and the review's own
 * Edit/Delete (PATCH/DELETE /api/reviews/:id) — go through `reviewTextUpdate`,
 * so they cannot disagree about what an edit or a delete means.
 */

export interface ReviewTextState {
  review: string;
  reviewedAt: Date | null;
  reviewEditedAt: Date | null;
  reviewDeletedAt: Date | null;
  replyCount: number;
}

export type ReviewTextPatch = Partial<Omit<ReviewTextState, 'replyCount'>>;

/** The fields to $set when a review's text becomes `next`. Empty = no change. */
export function reviewTextUpdate(prev: ReviewTextState, next: string, now: Date): ReviewTextPatch {
  const before = prev.review.trim();
  const after = next.trim();
  if (before === after) return {};

  if (!before) {
    // Published (or re-published after a delete): a fresh post, fresh clock.
    return { review: after, reviewedAt: now, reviewEditedAt: null, reviewDeletedAt: null };
  }
  if (after) {
    // An edit: the publish time stays; "Edited" appears.
    return { review: after, reviewEditedAt: now };
  }
  // Deleted. With replies, the row stays as a placeholder so they survive.
  return prev.replyCount > 0
    ? { review: '', reviewEditedAt: null, reviewDeletedAt: now }
    : { review: '', reviewedAt: null, reviewEditedAt: null, reviewDeletedAt: null };
}

/** Whether a rating row belongs in a title's review list. Star-only ratings do not. */
export function isListedReview(row: { review?: string | null; reviewDeletedAt?: Date | null; replyCount: number }): boolean {
  if ((row.review ?? '').trim()) return true;
  return row.reviewDeletedAt != null && row.replyCount > 0;
}

export type ReviewSortKey = 'recent' | 'liked';

/** Most recent by publish time; most liked by likes, newest first on a tie. */
export function sortReviews<T extends { publishedAt: Date | string; likeCount: number }>(
  rows: T[],
  sort: ReviewSortKey,
): T[] {
  const time = (r: T) => new Date(r.publishedAt).getTime();
  return [...rows].sort((a, b) =>
    sort === 'liked' ? b.likeCount - a.likeCount || time(b) - time(a) : time(b) - time(a),
  );
}

/** How long an identical reply from the same person counts as the same post. */
export const DUPLICATE_REPLY_WINDOW_MS = 15_000;

/**
 * The reply this post duplicates, if any: the same idempotency key from the
 * same author (a retry or a double-click), or — for clients that send no key —
 * the same text from the same author moments ago.
 */
export function findDuplicateReply<R extends { userId: unknown; text: string; createdAt: Date; clientKey?: string | null }>(
  replies: R[],
  author: string,
  text: string,
  clientKey: string | null,
  now: Date,
): R | null {
  const mine = replies.filter((r) => String(r.userId) === author);
  if (clientKey) {
    const keyed = mine.find((r) => r.clientKey === clientKey);
    if (keyed) return keyed;
  }
  const recent = mine.find(
    (r) => r.text === text && now.getTime() - new Date(r.createdAt).getTime() < DUPLICATE_REPLY_WINDOW_MS,
  );
  return recent ?? null;
}
