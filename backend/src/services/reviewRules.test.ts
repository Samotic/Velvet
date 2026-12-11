import { test } from 'node:test';
import assert from 'node:assert/strict';

import { findDuplicateReply, isListedReview, reviewTextUpdate, sortReviews, type ReviewTextState } from './reviewRules';

const now = new Date('2026-12-11T20:00:00Z');
const earlier = new Date('2026-12-10T08:00:00Z');
const state = (over: Partial<ReviewTextState> = {}): ReviewTextState => ({
  review: '',
  reviewedAt: null,
  reviewEditedAt: null,
  reviewDeletedAt: null,
  replyCount: 0,
  ...over,
});

test('publishing stamps reviewedAt', () => {
  assert.deepEqual(reviewTextUpdate(state(), 'Loved it', now), {
    review: 'Loved it',
    reviewedAt: now,
    reviewEditedAt: null,
    reviewDeletedAt: null,
  });
});

test('editing keeps the publish time and marks it edited', () => {
  const patch = reviewTextUpdate(state({ review: 'Loved it', reviewedAt: earlier }), 'Loved it, again', now);
  assert.deepEqual(patch, { review: 'Loved it, again', reviewEditedAt: now });
  assert.equal('reviewedAt' in patch, false);
});

test('unchanged text (whitespace aside) is no change at all', () => {
  assert.deepEqual(reviewTextUpdate(state({ review: 'Same' }), '  Same ', now), {});
  assert.deepEqual(reviewTextUpdate(state(), '   ', now), {});
});

test('deleting without replies removes it from the list entirely', () => {
  assert.deepEqual(reviewTextUpdate(state({ review: 'x', reviewedAt: earlier }), '', now), {
    review: '',
    reviewedAt: null,
    reviewEditedAt: null,
    reviewDeletedAt: null,
  });
});

test('deleting with replies leaves a placeholder so the replies survive', () => {
  assert.deepEqual(reviewTextUpdate(state({ review: 'x', reviewedAt: earlier, replyCount: 2 }), '', now), {
    review: '',
    reviewEditedAt: null,
    reviewDeletedAt: now,
  });
});

test('writing again after a delete is a fresh post', () => {
  const patch = reviewTextUpdate(state({ reviewDeletedAt: earlier, replyCount: 1 }), 'Second thoughts', now);
  assert.equal(patch.reviewedAt, now);
  assert.equal(patch.reviewDeletedAt, null);
});

test('star-only ratings are not listed; placeholders with replies are', () => {
  assert.equal(isListedReview({ review: '', replyCount: 0 }), false);
  assert.equal(isListedReview({ review: 'Hi', replyCount: 0 }), true);
  assert.equal(isListedReview({ review: '', reviewDeletedAt: now, replyCount: 1 }), true);
  assert.equal(isListedReview({ review: '', reviewDeletedAt: now, replyCount: 0 }), false);
});

test('sorting: recent by publish time, liked by likes then recency', () => {
  const rows = [
    { id: 'a', publishedAt: '2026-12-01T00:00:00Z', likeCount: 3 },
    { id: 'b', publishedAt: '2026-12-09T00:00:00Z', likeCount: 1 },
    { id: 'c', publishedAt: '2026-12-05T00:00:00Z', likeCount: 3 },
  ];
  assert.deepEqual(sortReviews(rows, 'recent').map((r) => r.id), ['b', 'c', 'a']);
  assert.deepEqual(sortReviews(rows, 'liked').map((r) => r.id), ['c', 'a', 'b']);
});

test('a repeated key, or the same text seconds later, is the same reply', () => {
  const replies = [{ userId: 'u1', text: 'Same here', createdAt: new Date(now.getTime() - 3000), clientKey: 'k1' }];
  assert.equal(findDuplicateReply(replies, 'u1', 'Different', 'k1', now), replies[0]);
  assert.equal(findDuplicateReply(replies, 'u1', 'Same here', null, now), replies[0]);
  assert.equal(findDuplicateReply(replies, 'u2', 'Same here', 'k1', now), null, 'another author');
  const later = new Date(now.getTime() + 60_000);
  assert.equal(findDuplicateReply(replies, 'u1', 'Same here', 'k2', later), null, 'deliberate repeat later');
});
