import { Router } from 'express';
import rateLimit from 'express-rate-limit';

import * as activity from '../controllers/activityController';
import * as ai from '../controllers/aiController';
import * as catalog from '../controllers/catalogController';
import * as feedCtl from '../controllers/feedController';
import * as messages from '../controllers/messageController';
import * as notifications from '../controllers/notificationController';
import * as push from '../controllers/pushController';
import * as ratings from '../controllers/ratingController';
import * as users from '../controllers/userController';
import * as watchlist from '../controllers/watchlistController';
import { optionalAuth, requireAuth, requireVerified } from '../middleware/auth';
import { isDev, isTest } from '../config/env';

import authRoutes from './auth';
import emailRoutes from './email';

/**
 * A ceiling on model spend from one address.
 *
 * The per-account quota (`AI_FREE_DAILY_MESSAGES`, 25) is the real limit and
 * stays the real limit. It bounds a *user*; it does not bound a *machine*,
 * because signup is open and free — 200 scripted registrations is 5,000 model
 * calls a day, and Velvet has no revenue behind that bill.
 *
 * Deliberately generous. This exists to make farming accounts from one host
 * slow and dull, not to police normal use, and the cost of being wrong is
 * asymmetric: an attacker who hits it simply waits, while a university,
 * office or mobile carrier NAT that hits it has every one of its users locked
 * out of a feature with no way to explain why. So the number is set where a
 * plausible shared network cannot reach it.
 *
 * 200/hour, against a per-account limit of 25/day: eight accounts' entire
 * daily allowance, spent inside a single hour, from a single address. A real
 * shared network does not do that — it would need eight simultaneous heavy
 * users all in the same hour — while a scripted farm hits it immediately.
 *
 * Residual exposure, stated plainly: one address can still reach ~4,800 calls
 * a day. This is a brake, not a budget. Watch the spend, and lower this the
 * moment real traffic shows what normal actually looks like.
 */
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'The advisor is busy from your network right now. Please try again shortly.',
  },
  skip: () => isTest,
});

/**
 * The API surface, mounted in one place so the whole contract is readable at a
 * glance and `app.ts` stays a bootstrap file.
 *
 * Three access levels:
 *   - public         browsing the catalogue needs no account
 *   - optionalAuth   public, but renders differently when signed in
 *   - requireAuth    anything that reads or writes personal data
 */
const router = Router();

router.use('/auth', authRoutes);

/**
 * POST /api/email/test — development only, and not merely refused elsewhere:
 * outside development it is never mounted, so production answers 404.
 */
if (isDev) router.use('/email', emailRoutes);

/* ------------------------------- catalogue ------------------------------- */
/* Public. The keys live on this server; the browser never sees them.        */

router.get('/tmdb/trending', catalog.trending);
router.get('/tmdb/search', catalog.search);
router.get('/tmdb/movie/:id', catalog.movieDetail);
router.get('/tmdb/series/:id', catalog.seriesDetail);
router.get('/igdb/search', catalog.searchGames);
router.get('/igdb/game/:id', catalog.gameDetail);

/* --------------------------------- users --------------------------------- */

router.get('/users/search', optionalAuth, users.search);
router.put('/users/me', requireAuth, users.updateMe);
router.post('/users/me/photo', requireAuth, users.uploadPhoto);
// The pending queue. Two segments, so it cannot collide with `/users/:username`.
router.get('/users/me/follow-requests', requireAuth, users.followRequests);
router.get('/users/:id/followers', optionalAuth, users.followers);
router.get('/users/:id/following', optionalAuth, users.following);
// Asking, answering and undoing. `:id` is the *other* person in every case —
// on accept and decline it names the requester, never the caller.
router.post('/users/:id/follow-request', requireAuth, users.followRequest);
router.post('/users/:id/accept-follow', requireAuth, users.acceptFollow);
router.post('/users/:id/decline-follow', requireAuth, users.declineFollow);
// Predates the approval flow; still creates a request, and answers `pending`.
router.post('/users/:id/follow', requireAuth, users.follow);
router.delete('/users/:id/follow', requireAuth, users.unfollow);
router.post('/users/:id/block', requireAuth, users.block);
router.delete('/users/:id/block', requireAuth, users.unblock);
// Last among /users routes: a bare `:username` would otherwise swallow
// `/users/search` and `/users/me`.
router.get('/users/:username', optionalAuth, users.getByUsername);

/* ---------------------------- ratings + reviews --------------------------- */

router.post('/ratings', requireAuth, ratings.upsert);
router.get('/ratings/stats', requireAuth, ratings.myStats);
// Declared before the `:type/:id` patterns so "mine" isn't swallowed as a type.
router.post('/ratings/content/mine', requireAuth, ratings.myRatingsBulk);
router.get('/ratings/content/:type/:id/me', requireAuth, ratings.myRating);
router.get('/ratings/content/:type/:id', optionalAuth, ratings.contentSummary);
router.get('/ratings/user/:userId', optionalAuth, ratings.byUser);

router.get('/reviews/content/:type/:id', optionalAuth, ratings.contentReviews);
router.post('/reviews/:id/like', requireAuth, ratings.toggleLike);
router.post('/reviews/:id/reply', requireAuth, ratings.reply);
router.patch('/reviews/:id', requireAuth, ratings.editReview);
router.delete('/reviews/:id', requireAuth, ratings.deleteReview);
router.patch('/reviews/:id/replies/:replyId', requireAuth, ratings.editReply);
router.delete('/reviews/:id/replies/:replyId', requireAuth, ratings.deleteReply);
router.post('/reviews/:id/replies/:replyId/like', requireAuth, ratings.likeReply);

/* ------------------------------- watchlist -------------------------------- */

router.get('/watchlist', requireAuth, watchlist.list);
router.post('/watchlist/toggle', requireAuth, watchlist.toggle);
router.post('/watchlist', requireAuth, watchlist.add);
router.put('/watchlist/:id', requireAuth, watchlist.update);
router.delete('/watchlist/:id', requireAuth, watchlist.remove);

/* ---------------------------------- AI ------------------------------------ */

// Importing the AI controller pulls in the Gemini SDK, which is safe with
// no key set: the client is constructed lazily on first use, so a server
// without GEMINI_API_KEY still boots and these routes answer 503.
// The advisor is gated on a verified address: it costs real money per call and
// is the obvious thing to point a throwaway signup at. `picks` is exempt — it
// is a TMDB query with no model call behind it, and it renders on the home
// screen, which an unverified account is explicitly still allowed to browse.
// The limiter runs first: a refused request must not reach the model, and
// must not cost a database read to find that out.
router.post('/ai/chat', aiLimiter, requireAuth, requireVerified, ai.chat);
router.post('/ai/chat/stream', aiLimiter, requireAuth, requireVerified, ai.chatStream);
router.post('/ai/identify', aiLimiter, requireAuth, requireVerified, ai.identify);
router.post('/ai/conversations', requireAuth, requireVerified, ai.newConversation);
router.get('/ai/history', requireAuth, requireVerified, ai.history);
router.get('/ai/picks', requireAuth, ai.picks);

/* -------------------------------- messages -------------------------------- */

// Also gated: messaging reaches other people, so an unverified account must not
// be able to use it. `unread-count` stays open because the nav badge polls it on
// every screen, and a 403 storm there would be noise for no benefit.
router.get('/messages/conversations', requireAuth, requireVerified, messages.conversations);
router.get('/messages/unread-count', requireAuth, messages.unreadCount);
// Per-conversation counts for the inbox rows and the badge. Ungated like
// unread-count, and registered before `/messages/:userId` so "unread" is not
// read as a user id.
router.get('/messages/unread', requireAuth, messages.unreadSummary);
router.get('/messages/:userId', requireAuth, requireVerified, messages.thread);
router.post('/messages/:userId/send', requireAuth, requireVerified, messages.send);
router.put('/messages/:userId/read', requireAuth, requireVerified, messages.markRead);
// Alerts only, for me only; messages still arrive and count as unread.
router.post('/messages/:userId/mute', requireAuth, requireVerified, messages.mute);
router.delete('/messages/:userId/mute', requireAuth, requireVerified, messages.unmute);

/* ---------------------------------- push ---------------------------------- */

// Opt-in browser alerts while Velvet is closed. The key is public by design.
router.get('/push/key', push.key);
router.post('/push/subscribe', requireAuth, push.subscribe);
router.delete('/push/subscribe', requireAuth, push.unsubscribe);

/**
 * Edit and delete are addressed by **message** id, not by the other person's.
 * No conflict with `/messages/:userId` above: that one is a GET, and these two
 * are the only PATCH and DELETE on the path.
 */
// Two segments, so no collision with the one-segment DELETE below.
router.delete(
  '/messages/:userId/history',
  requireAuth,
  requireVerified,
  messages.clearHistory,
);

/**
 * Clearing for both of you: a request the other person answers. Not a scope on
 * `/history` — nothing is deleted until the answer, and the answer runs the
 * same writes `/history` does. `:userId` is always the other participant.
 */
router.post('/messages/:userId/clear-request', requireAuth, requireVerified, messages.requestClear);
router.delete('/messages/:userId/clear-request', requireAuth, requireVerified, messages.cancelClear);
router.post(
  '/messages/:userId/clear-request/accept',
  requireAuth,
  requireVerified,
  messages.acceptClear,
);
router.post(
  '/messages/:userId/clear-request/decline',
  requireAuth,
  requireVerified,
  messages.declineClear,
);

router.patch('/messages/:messageId', requireAuth, requireVerified, messages.edit);
router.delete('/messages/:messageId', requireAuth, requireVerified, messages.remove);

/* ----------------------------- notifications ------------------------------ */

router.get('/notifications', requireAuth, notifications.list);
// Before '/notifications/:id/read', or ':id' would swallow 'count'.
router.get('/notifications/count', requireAuth, notifications.count);
router.post('/notifications/read', requireAuth, notifications.markRead);
router.put('/notifications/read-all', requireAuth, notifications.readAll);
router.put('/notifications/:id/read', requireAuth, notifications.readOne);

/* ----------------------------- follow requests ---------------------------- */

router.post('/follow-requests/:id/accept', requireAuth, notifications.acceptRequest);
router.post('/follow-requests/:id/decline', requireAuth, notifications.declineRequest);

/* ---------------------------------- feed ---------------------------------- */

router.get('/feed', requireAuth, feedCtl.feed);
router.get('/feed/seed', requireAuth, feedCtl.seedGrid);
router.post('/feed/seed', requireAuth, feedCtl.submitSeed);
router.post('/feed/dismiss', requireAuth, feedCtl.dismiss);

/* -------------------------------- activity -------------------------------- */

router.get('/activity/feed', requireAuth, activity.feed);
router.get('/activity/user/:userId/stats', optionalAuth, activity.statsForUser);
router.get('/activity/user/:userId', optionalAuth, activity.forUser);

export default router;
