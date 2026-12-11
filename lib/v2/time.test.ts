import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishedAgo } from './time';

const now = new Date('2026-12-11T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);

test('the whole first minute reads Just now — never "0m"', () => {
  assert.equal(publishedAgo(ago(0), now), 'Just now');
  assert.equal(publishedAgo(ago(45_000), now), 'Just now');
  assert.equal(publishedAgo(ago(59_999), now), 'Just now');
});

test('a clock slightly ahead of ours is still Just now', () => {
  assert.equal(publishedAgo(new Date(now.getTime() + 5_000), now), 'Just now');
});

test('minutes, hours, yesterday, days', () => {
  assert.equal(publishedAgo(ago(60_000), now), '1 minute ago');
  assert.equal(publishedAgo(ago(59 * 60_000), now), '59 minutes ago');
  assert.equal(publishedAgo(ago(3_600_000), now), '1 hour ago');
  assert.equal(publishedAgo(ago(2 * 3_600_000), now), '2 hours ago');
  assert.equal(publishedAgo(ago(30 * 3_600_000), now), 'Yesterday');
  assert.equal(publishedAgo(ago(3 * 86_400_000), now), '3 days ago');
});

test('a week or more becomes a date; another year carries the year', () => {
  assert.equal(publishedAgo(new Date('2026-11-20T10:00:00Z'), now), '20 Nov');
  assert.equal(publishedAgo(new Date('2025-11-20T10:00:00Z'), now), '20 Nov 2025');
});

test('missing or broken input prints nothing', () => {
  assert.equal(publishedAgo(null, now), '');
  assert.equal(publishedAgo('not a date', now), '');
});
