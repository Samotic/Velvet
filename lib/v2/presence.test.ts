import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presenceText } from './presence';

const now = new Date(2026, 11, 15, 18, 0, 0);
const at = (d: Date) => ({ kind: 'lastSeen' as const, at: d.toISOString() });

test('nothing when the server sent nothing', () => {
  assert.equal(presenceText(null, now), null);
  assert.equal(presenceText(undefined, now), null);
});

test('online and the coarse label pass through', () => {
  assert.equal(presenceText({ kind: 'online' }, now), 'Online');
  assert.equal(presenceText({ kind: 'recently', label: 'Active this week' }, now), 'Active this week');
});

test('exact time names the day', () => {
  assert.match(presenceText(at(new Date(2026, 11, 15, 9, 5)), now, 'en-GB')!, /^Last seen today at 09:05$/);
  assert.match(presenceText(at(new Date(2026, 11, 14, 23, 50)), now, 'en-GB')!, /^Last seen yesterday at 23:50$/);
  assert.match(presenceText(at(new Date(2026, 11, 2, 14, 32)), now, 'en-GB')!, /^Last seen 2 Dec at 14:32$/);
  assert.match(presenceText(at(new Date(2025, 5, 1, 8, 0)), now, 'en-GB')!, /^Last seen 1 Jun 2025 at 08:00$/);
});
