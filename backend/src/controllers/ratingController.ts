import type { Request, Response } from 'express';
import { Types } from 'mongoose';

import { FeedCache } from '../models/FeedCache';
import { Rating } from '../models/Rating';
import { computeNeighborsForUser, needsRecompute } from '../lib/cf/neighbors';
import { recomputeUserStats } from '../lib/cf/stats';
import { viewerId } from '../middleware/auth';
import { userStats } from '../services/stats';
import { checkViewById, PRIVATE_MESSAGE, visibleAuthors } from '../services/visibility';
import { fail, ok } from '../utils/http';
import { notify } from '../utils/notify';
import {
  findDuplicateReply,
  isListedReview,
  reviewTextUpdate,
  sortReviews,
  type ReviewSortKey,
} from '../services/reviewRules';
import { distribution, review as toReview } from '../utils/serialize';
import { clean, isContentType, isObjectId, isRatingValue, str } from '../utils/validation';

/**
 * Ratings and reviews.
 *
 * They're one record: the schema carries an optional `review` alongside the
 * score, so "rate it" and "write a review" both upsert the same document on
 * the (userId, contentId, contentType) key. That's why there's no separate
 * review controller — `/api/reviews/*` routes land here too.
 */

const AUTHOR = 'username displayName profilePhoto';

/* -------------------------------- writing -------------------------------- */

/** POST /api/ratings — create or update the caller's rating for one title. */
export async function upsert(req: Request, res: Response): Promise<Response> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const contentId = str(body.contentId);
    const contentType = body.contentType;
    const rating = body.rating;

    if (!contentId) return fail(res, 'Which title?', 422);
    if (!isContentType(contentType)) return fail(res, 'Unrecognised content type', 422);
    if (!isRatingValue(rating)) return fail(res, 'A rating is a whole number from 1 to 5', 422);

    const key = { userId: req.user!.userId, contentId, contentType };

    /**
     * The review text goes through the same rule as the review's own Edit and
     * Delete, so "Edited", the publish time and the placeholder that keeps
     * other people's replies agree whichever screen changed it. A body with no
     * `review` at all leaves the text alone rather than wiping it.
     */
    let reviewFields = {};
    if (body.review !== undefined) {
      const prev = await Rating.findOne(key).select('review reviewedAt reviewEditedAt reviewDeletedAt replies').lean();
      reviewFields = reviewTextUpdate(
        {
          review: prev?.review ?? '',
          reviewedAt: prev?.reviewedAt ?? null,
          reviewEditedAt: prev?.reviewEditedAt ?? null,
          reviewDeletedAt: prev?.reviewDeletedAt ?? null,
          replyCount: prev?.replies?.length ?? 0,
        },
        clean(body.review, 5000),
        new Date(),
      );
    }

    const doc = await Rating.findOneAndUpdate(
      key,
      {
        $set: {
          contentTitle: str(body.contentTitle),
          poster: typeof body.poster === 'string' ? body.poster : null,
          rating,
          ...reviewFields,
          runtimeMinutes: typeof body.runtimeMinutes === 'number' ? body.runtimeMinutes : null,
          genres: Array.isArray(body.genres)
            ? body.genres.filter((g): g is string => typeof g === 'string')
            : [],
        },
        // An explicit rating always supersedes an implicit one — a deliberate
        // verdict outranks anything inferred from behaviour.
        source: 'explicit',
        // Only on insert, so re-rating doesn't wipe likes and replies already
        // left on the review.
        $setOnInsert: { likes: [], replies: [] },
      },
      { new: true, upsert: true, runValidators: true },
    ).populate('userId', AUTHOR);

    /**
     * Keep the CF side in step with the write.
     *
     * `userStats` must be exact — every similarity this user takes part in
     * centres on their mean — so it is awaited. The neighbour recompute is
     * fired without awaiting: it is the expensive half, and criterion 5 asks
     * for a changed feed within 30s, not within this request. The stale feed
     * is dropped either way, so the next load rebuilds.
     */
    const userId = req.user!.userId;
    await recomputeUserStats(userId);
    await FeedCache.deleteOne({ userId });
    if (await needsRecompute(userId)) {
      void computeNeighborsForUser(userId).catch((e) =>
        console.error('neighbour recompute failed:', e),
      );
    }

    return ok(res, { rating: toReview(doc.toObject(), req.user!.userId) }, 201);
  } catch (err) {
    console.error('rating upsert error:', err);
    return fail(res, 'Could not save your rating', 500);
  }
}

/* -------------------------------- reading -------------------------------- */

/** GET /api/ratings/content/:type/:id — community score and distribution. */
export async function contentSummary(req: Request, res: Response): Promise<Response> {
  try {
    const { type, id } = req.params;
    if (!isContentType(type)) return fail(res, 'Unrecognised content type', 422);

    const rows = await Rating.find({ contentId: id, contentType: type })
      .select('rating')
      .lean();

    const count = rows.length;
    const average =
      count > 0 ? Math.round((rows.reduce((a, r) => a + r.rating, 0) / count) * 10) / 10 : null;

    return ok(res, { average, count, distribution: distribution(rows) });
  } catch (err) {
    console.error('contentSummary error:', err);
    return fail(res, 'Could not load ratings', 500);
  }
}

/** GET /api/ratings/content/:type/:id/me — the caller's own rating, or null. */
export async function myRating(req: Request, res: Response): Promise<Response> {
  try {
    const { type, id } = req.params;
    if (!isContentType(type)) return fail(res, 'Unrecognised content type', 422);

    const doc = await Rating.findOne({
      userId: req.user!.userId,
      contentId: id,
      contentType: type,
    }).populate('userId', AUTHOR);

    return ok(res, { rating: doc ? toReview(doc.toObject(), req.user!.userId) : null });
  } catch (err) {
    console.error('myRating error:', err);
    return fail(res, 'Could not load your rating', 500);
  }
}

/**
 * POST /api/ratings/content/mine — the caller's own score for many titles.
 *
 * The poster card shows the viewer's own star badge, so a grid of 20 cards
 * used to mean 20 calls to `myRating`, and every rating write re-fired all of
 * them. This answers the whole grid in one query.
 *
 * It returns bare numbers keyed by `type:id`, not full reviews: the badge only
 * needs the score, and skipping the author populate keeps this cheap enough to
 * call on every grid render.
 */
export async function myRatingsBulk(req: Request, res: Response): Promise<Response> {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const raw = Array.isArray(body.items) ? body.items : [];
    if (raw.length === 0) return ok(res, { ratings: {} });

    // Bounded so a crafted body can't turn one request into an unbounded $or.
    const items = raw.slice(0, 100).flatMap((entry) => {
      const it = (entry ?? {}) as Record<string, unknown>;
      const contentId = str(it.contentId);
      const contentType = it.contentType;
      if (!contentId || !isContentType(contentType)) return [];
      return [{ contentId, contentType }];
    });

    if (items.length === 0) return ok(res, { ratings: {} });

    const rows = await Rating.find({
      userId: req.user!.userId,
      $or: items.map(({ contentId, contentType }) => ({ contentId, contentType })),
    })
      .select('contentId contentType rating')
      .lean();

    const ratings: Record<string, number> = {};
    for (const row of rows) {
      ratings[`${row.contentType}:${row.contentId}`] = row.rating;
    }

    return ok(res, { ratings });
  } catch (err) {
    console.error('myRatingsBulk error:', err);
    return fail(res, 'Could not load your ratings', 500);
  }
}

/** GET /api/ratings/user/:userId — everything one person has rated. */
export async function byUser(req: Request, res: Response): Promise<Response> {
  try {
    const { userId } = req.params;
    if (!isObjectId(userId)) return fail(res, 'User not found', 404);

    /**
     * The one that mattered most. This endpoint took a user id off the URL and
     * returned up to 200 of their ratings and reviews to anyone at all, signed
     * in or not — a private account's entire viewing history, one request away.
     */
    const view = await checkViewById(viewerId(req), userId);
    if (!view.ok) {
      return view.reason === 'private'
        ? fail(res, PRIVATE_MESSAGE, 403)
        : fail(res, 'User not found', 404);
    }

    const rows = await Rating.find({ userId })
      .sort({ createdAt: -1 })
      .limit(200)
      .populate('userId', AUTHOR)
      .populate('replies.userId', AUTHOR);

    const viewer = viewerId(req);
    return ok(res, { ratings: rows.map((r) => toReview(r.toObject(), viewer)) });
  } catch (err) {
    console.error('byUser error:', err);
    return fail(res, 'Could not load those ratings', 500);
  }
}

/** GET /api/ratings/stats — the caller's own watch statistics. */
export async function myStats(req: Request, res: Response): Promise<Response> {
  try {
    const s = await userStats(req.user!.userId);
    // `avgRating` is the internal name; the UI contract calls it averageRating.
    return ok(res, { ...s, averageRating: s.avgRating });
  } catch (err) {
    console.error('myStats error:', err);
    return fail(res, 'Could not load your stats', 500);
  }
}

/* -------------------------------- reviews -------------------------------- */

/** GET /api/reviews/content/:type/:id?sort=recent|liked — written reviews. */
export async function contentReviews(req: Request, res: Response): Promise<Response> {
  try {
    const { type, id } = req.params;
    if (!isContentType(type)) return fail(res, 'Unrecognised content type', 422);

    // Written reviews only — a star-only rating belongs in the community score,
    // not in a list of empty review cards — plus deleted reviews that still
    // hold other people's replies.
    const rows = await Rating.find({
      contentId: id,
      contentType: type,
      $or: [{ review: { $nin: ['', null] } }, { reviewDeletedAt: { $ne: null }, 'replies.0': { $exists: true } }],
    })
      .sort({ createdAt: -1 })
      .limit(200)
      .populate('userId', AUTHOR)
      .populate('replies.userId', AUTHOR);

    const viewer = viewerId(req);

    /**
     * A private account's reviews are its content, reached from the other
     * direction.
     *
     * `GET /ratings/user/:userId` was gated and this was not, so the same text
     * and the same username were still readable on any film's page — by
     * anyone, signed in or not. Same rule, applied in batch so a hundred
     * authors cost two queries rather than a hundred.
     */
    // `userId` is populated, so the id is one level in; falling back to the
    // field itself covers a row whose author no longer exists to populate.
    const authorOf = (r: { userId: unknown }): string =>
      String((r.userId as { _id?: unknown } | null)?._id ?? r.userId ?? '');

    const allowed = await visibleAuthors(viewer, rows.map(authorOf));
    const visible = rows.filter((r) => allowed.has(authorOf(r)));

    const listed = visible.filter((r) =>
      isListedReview({ review: r.review, reviewDeletedAt: r.reviewDeletedAt, replyCount: r.replies.length }),
    );

    // Sorted here rather than in Mongo: "most liked" orders by an array's
    // length and "most recent" by publish time, which falls back to createdAt
    // on older rows — both would need an aggregation for at most 200 rows.
    const sort: ReviewSortKey = str(req.query.sort) === 'liked' ? 'liked' : 'recent';
    const reviews = sortReviews(
      listed.map((r) => toReview(r.toObject(), viewer) as ReturnType<typeof toReview> & { publishedAt: Date; likeCount: number }),
      sort,
    ).slice(0, 100);

    return ok(res, { reviews });
  } catch (err) {
    console.error('contentReviews error:', err);
    return fail(res, 'Could not load reviews', 500);
  }
}

/**
 * POST /api/reviews/:id/like — `{ liked: true | false }` sets the state.
 *
 * An explicit state, not a toggle: a double-click on a toggle likes and then
 * immediately unlikes, and a retried request flips it back. Setting is
 * idempotent, so repeats land where the user meant. A body with no `liked`
 * still toggles, for any client written against the old contract.
 */
export async function toggleLike(req: Request, res: Response): Promise<Response> {
  try {
    const id = req.params.id;
    if (!isObjectId(id)) return fail(res, 'Review not found', 404);

    const me = new Types.ObjectId(req.user!.userId);
    const doc = await Rating.findById(id).select('likes userId contentTitle contentId contentType review reviewDeletedAt');
    if (!doc) return fail(res, 'Review not found', 404);
    if (String(doc.userId) === req.user!.userId) return fail(res, "You can't like your own review", 422);
    if (!doc.review) return fail(res, 'That review was deleted', 410);

    /**
     * You cannot like what you are not allowed to read.
     *
     * Gating the list but not the write leaves the whole thing open to anyone
     * holding a review id: liking raises a notification on the author, which
     * is both an interaction they did not consent to and a confirmation that
     * the id is real.
     */
    const view = await checkViewById(req.user!.userId, String(doc.userId));
    if (!view.ok) return fail(res, PRIVATE_MESSAGE, 403);

    const body = (req.body ?? {}) as Record<string, unknown>;
    const had = doc.likes.some((l) => String(l) === req.user!.userId);
    const want = typeof body.liked === 'boolean' ? body.liked : !had;

    // Conditional on the current state, so only a real transition notifies.
    const changed = want
      ? await Rating.updateOne({ _id: id, likes: { $ne: me } }, { $addToSet: { likes: me } })
      : await Rating.updateOne({ _id: id, likes: me }, { $pull: { likes: me } });

    if (want && changed.modifiedCount === 1) {
      await notify({
        userId: doc.userId,
        type: 'review_like',
        fromUserId: req.user!.userId,
        contentId: doc.contentId,
        contentType: doc.contentType,
        contentTitle: doc.contentTitle,
      });
    }

    const fresh = await Rating.findById(id).select('likes').lean();
    return ok(res, { liked: want, likeCount: fresh?.likes?.length ?? 0 });
  } catch (err) {
    console.error('toggleLike error:', err);
    return fail(res, 'Could not update that like', 500);
  }
}

/** POST /api/reviews/:id/reply */
export async function reply(req: Request, res: Response): Promise<Response> {
  try {
    const id = req.params.id;
    if (!isObjectId(id)) return fail(res, 'Review not found', 404);

    const body = (req.body ?? {}) as Record<string, unknown>;
    const text = clean(body.text, 1000);
    if (!text) return fail(res, 'Write something first', 422);
    const clientKey = typeof body.clientKey === 'string' && /^[\w-]{8,64}$/.test(body.clientKey) ? body.clientKey : null;

    /**
     * Checked before the write, not after.
     *
     * This used to `findByIdAndUpdate` straight away, so a reply to a private
     * account's review was already stored by the time anything could object —
     * and a rejection afterwards would have left the text in the document.
     * The extra read is the cost of the write being conditional.
     */
    const target = await Rating.findById(id).select('userId review replies').lean();
    if (!target) return fail(res, 'Review not found', 404);
    if (!target.review) return fail(res, 'That review was deleted', 410);

    const view = await checkViewById(req.user!.userId, String(target.userId));
    if (!view.ok) return fail(res, PRIVATE_MESSAGE, 403);

    /**
     * A double-click, an Enter key that also clicks Send, or a retry after a
     * slow response used to store the reply twice. The client sends one key
     * per composed reply; the same key — or, without one, the same text from
     * the same person seconds ago — answers with the reply already stored.
     */
    const now = new Date();
    const dup = findDuplicateReply(target.replies ?? [], req.user!.userId, text, clientKey, now);
    if (dup) {
      const current = await Rating.findById(id).populate('userId', AUTHOR).populate('replies.userId', AUTHOR);
      if (!current) return fail(res, 'Review not found', 404);
      return ok(res, { review: toReview(current.toObject(), req.user!.userId), duplicate: true });
    }

    // The key is also part of the write's filter, so two copies of the same
    // post racing each other cannot both push.
    const doc = await Rating.findOneAndUpdate(
      clientKey
        ? { _id: id, replies: { $not: { $elemMatch: { userId: new Types.ObjectId(req.user!.userId), clientKey } } } }
        : { _id: id },
      {
        $push: {
          replies: { userId: new Types.ObjectId(req.user!.userId), text, createdAt: now, clientKey, likes: [] },
        },
      },
      { new: true },
    )
      .populate('userId', AUTHOR)
      .populate('replies.userId', AUTHOR);

    if (!doc) {
      const current = await Rating.findById(id).populate('userId', AUTHOR).populate('replies.userId', AUTHOR);
      if (!current) return fail(res, 'Review not found', 404);
      return ok(res, { review: toReview(current.toObject(), req.user!.userId), duplicate: true });
    }

    await notify({
      userId: doc.userId,
      type: 'review_reply',
      fromUserId: req.user!.userId,
      contentId: doc.contentId,
      contentType: doc.contentType,
      contentTitle: doc.contentTitle,
    });

    return ok(res, { review: toReview(doc.toObject(), req.user!.userId) }, 201);
  } catch (err) {
    console.error('reply error:', err);
    return fail(res, 'Could not post that reply', 500);
  }
}

/* --------------------------- edit and delete ---------------------------- */

const ownerOnly = 'Only the author can change this';

async function loadForViewer(id: string, viewer: string) {
  const doc = await Rating.findById(id).populate('userId', AUTHOR).populate('replies.userId', AUTHOR);
  return doc ? toReview(doc.toObject(), viewer) : null;
}

/** PATCH /api/reviews/:id — the author edits their review text. Stars untouched. */
export async function editReview(req: Request, res: Response): Promise<Response> {
  try {
    const id = req.params.id;
    if (!isObjectId(id)) return fail(res, 'Review not found', 404);
    const text = clean((req.body ?? {}).text, 5000);
    if (!text) return fail(res, 'A review needs some text. To remove it, delete it.', 422);

    const doc = await Rating.findById(id).select('userId review reviewedAt reviewEditedAt reviewDeletedAt replies');
    if (!doc) return fail(res, 'Review not found', 404);
    if (String(doc.userId) !== req.user!.userId) return fail(res, ownerOnly, 403);
    if (!doc.review) return fail(res, 'That review was deleted', 410);

    const patch = reviewTextUpdate(
      {
        review: doc.review,
        reviewedAt: doc.reviewedAt ?? null,
        reviewEditedAt: doc.reviewEditedAt ?? null,
        reviewDeletedAt: doc.reviewDeletedAt ?? null,
        replyCount: doc.replies.length,
      },
      text,
      new Date(),
    );
    // Scoped to the author in the write itself, not only in the check above.
    if (Object.keys(patch).length) await Rating.updateOne({ _id: id, userId: req.user!.userId }, { $set: patch });

    return ok(res, { review: await loadForViewer(id, req.user!.userId) });
  } catch (err) {
    console.error('editReview error:', err);
    return fail(res, 'Could not save that edit', 500);
  }
}

/**
 * DELETE /api/reviews/:id — the author deletes their review.
 *
 * The star rating stays: it is the user's verdict, and they change it in
 * "Your rating". With replies, the row stays as "Review deleted" so the
 * replies — which are other people's words — are not erased by this delete.
 */
export async function deleteReview(req: Request, res: Response): Promise<Response> {
  try {
    const id = req.params.id;
    if (!isObjectId(id)) return fail(res, 'Review not found', 404);

    const doc = await Rating.findById(id).select('userId review reviewedAt reviewEditedAt reviewDeletedAt replies');
    if (!doc) return fail(res, 'Review not found', 404);
    if (String(doc.userId) !== req.user!.userId) return fail(res, ownerOnly, 403);
    if (!doc.review) return ok(res, { deleted: true, keptReplies: doc.replies.length });

    const patch = reviewTextUpdate(
      {
        review: doc.review,
        reviewedAt: doc.reviewedAt ?? null,
        reviewEditedAt: doc.reviewEditedAt ?? null,
        reviewDeletedAt: doc.reviewDeletedAt ?? null,
        replyCount: doc.replies.length,
      },
      '',
      new Date(),
    );
    // Likes were for the words that are now gone; a re-published review starts fresh.
    await Rating.updateOne({ _id: id, userId: req.user!.userId }, { $set: { ...patch, likes: [] } });

    return ok(res, { deleted: true, keptReplies: doc.replies.length });
  } catch (err) {
    console.error('deleteReview error:', err);
    return fail(res, 'Could not delete that review', 500);
  }
}

/** Finds one reply and checks it belongs to the caller. */
async function ownReply(req: Request, res: Response) {
  const { id, replyId } = req.params;
  if (!isObjectId(id) || !isObjectId(replyId)) return { error: fail(res, 'Reply not found', 404) };
  const doc = await Rating.findById(id).select('userId replies review reviewDeletedAt');
  const rep = doc?.replies.find((r) => String(r._id) === replyId);
  if (!doc || !rep) return { error: fail(res, 'Reply not found', 404) };
  if (String(rep.userId) !== req.user!.userId) return { error: fail(res, ownerOnly, 403) };
  return { doc, id, replyId };
}

/** PATCH /api/reviews/:id/replies/:replyId — the reply's author edits it. */
export async function editReply(req: Request, res: Response): Promise<Response> {
  try {
    const text = clean((req.body ?? {}).text, 1000);
    if (!text) return fail(res, 'A reply needs some text. To remove it, delete it.', 422);
    const found = await ownReply(req, res);
    if ('error' in found) return found.error as Response;

    await Rating.updateOne(
      { _id: found.id, replies: { $elemMatch: { _id: new Types.ObjectId(found.replyId), userId: new Types.ObjectId(req.user!.userId) } } },
      { $set: { 'replies.$.text': text, 'replies.$.editedAt': new Date() } },
    );
    return ok(res, { review: await loadForViewer(found.id, req.user!.userId) });
  } catch (err) {
    console.error('editReply error:', err);
    return fail(res, 'Could not save that edit', 500);
  }
}

/** DELETE /api/reviews/:id/replies/:replyId — the reply's author removes it. */
export async function deleteReply(req: Request, res: Response): Promise<Response> {
  try {
    const found = await ownReply(req, res);
    if ('error' in found) return found.error as Response;

    await Rating.updateOne(
      { _id: found.id },
      { $pull: { replies: { _id: new Types.ObjectId(found.replyId), userId: new Types.ObjectId(req.user!.userId) } } },
    );
    // A deleted review kept only for its replies goes once the last one does.
    await Rating.updateOne(
      { _id: found.id, review: '', reviewDeletedAt: { $ne: null }, 'replies.0': { $exists: false } },
      { $set: { reviewDeletedAt: null, reviewedAt: null } },
    );
    return ok(res, { review: await loadForViewer(found.id, req.user!.userId) });
  } catch (err) {
    console.error('deleteReply error:', err);
    return fail(res, 'Could not delete that reply', 500);
  }
}

/** POST /api/reviews/:id/replies/:replyId/like — `{ liked }` sets the state. */
export async function likeReply(req: Request, res: Response): Promise<Response> {
  try {
    const { id, replyId } = req.params;
    if (!isObjectId(id) || !isObjectId(replyId)) return fail(res, 'Reply not found', 404);

    const doc = await Rating.findById(id).select('userId replies');
    const rep = doc?.replies.find((r) => String(r._id) === replyId);
    if (!doc || !rep) return fail(res, 'Reply not found', 404);
    if (String(rep.userId) === req.user!.userId) return fail(res, "You can't like your own reply", 422);

    const view = await checkViewById(req.user!.userId, String(doc.userId));
    if (!view.ok) return fail(res, PRIVATE_MESSAGE, 403);

    const me = new Types.ObjectId(req.user!.userId);
    const had = (rep.likes ?? []).some((l) => String(l) === req.user!.userId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const want = typeof body.liked === 'boolean' ? body.liked : !had;
    const rid = new Types.ObjectId(replyId);

    if (want) {
      await Rating.updateOne({ _id: id, replies: { $elemMatch: { _id: rid, likes: { $ne: me } } } }, { $addToSet: { 'replies.$.likes': me } });
    } else {
      await Rating.updateOne({ _id: id, replies: { $elemMatch: { _id: rid, likes: me } } }, { $pull: { 'replies.$.likes': me } });
    }

    const fresh = await Rating.findById(id).select('replies').lean();
    const after = fresh?.replies?.find((r) => String(r._id) === replyId);
    return ok(res, { liked: want, likeCount: after?.likes?.length ?? 0 });
  } catch (err) {
    console.error('likeReply error:', err);
    return fail(res, 'Could not update that like', 500);
  }
}
