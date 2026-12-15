import assert from 'node:assert/strict';
import { test } from 'node:test';

import { presenceFor, recentlyLabel } from './presence';

const NOW = Date.UTC(2026, 11, 15, 12, 0, 0);
const ago = (ms: number) => new Date(NOW - ms);
const H = 3_600_000;
const D = 24 * H;

test('hidden discloses nothing, online or not', () => {
  assert.equal(presenceFor('hidden', true, ago(H), NOW), null);
  assert.equal(presenceFor('hidden', false, ago(H), NOW), null);
});

test('exact shows Online while a tab is open', () => {
  assert.deepEqual(presenceFor('exact', true, ago(5 * D), NOW), { kind: 'online' });
});

test('exact shows the real time when closed', () => {
  assert.deepEqual(presenceFor('exact', false, ago(90_000), NOW), {
    kind: 'lastSeen',
    at: new Date(NOW - 90_000).toISOString(),
  });
});

test('exact with no recorded time shows nothing', () => {
  assert.equal(presenceFor('exact', false, null, NOW), null);
});

test('recently never says Online and never carries a time', () => {
  const p = presenceFor('recently', true, ago(10 * D), NOW);
  assert.deepEqual(p, { kind: 'recently', label: 'Active recently' });
  assert.equal(JSON.stringify(p).includes('at'), false);
});

test('recently buckets', () => {
  assert.equal(recentlyLabel(ago(2 * H), false, NOW), 'Active recently');
  assert.equal(recentlyLabel(ago(3 * D), false, NOW), 'Active recently');
  assert.equal(recentlyLabel(ago(5 * D), false, NOW), 'Active this week');
  assert.equal(recentlyLabel(ago(20 * D), false, NOW), 'Active this month');
  assert.equal(recentlyLabel(ago(90 * D), false, NOW), 'Active a long time ago');
});

test('an account without the setting reads as recently', () => {
  assert.deepEqual(presenceFor(undefined, false, ago(H), NOW), { kind: 'recently', label: 'Active recently' });
});

test('recently with no activity ever recorded shows nothing', () => {
  assert.equal(presenceFor('recently', false, null, NOW), null);
});
