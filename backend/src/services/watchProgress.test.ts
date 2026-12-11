import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyProgress, type ProgressState } from './watchProgress';

const fresh = (over: Partial<ProgressState> = {}): ProgressState => ({
  status: 'want',
  progressPercent: 0,
  progressMinutes: null,
  runtimeMinutes: null,
  progressSeason: null,
  progressEpisode: null,
  playedMinutes: null,
  ...over,
});

test('starting needs no number', () => {
  const r = applyProgress({ status: 'watching' }, 'movie', fresh());
  assert.deepEqual(r, { ok: true, patch: { status: 'watching' } });
});

test('a film minute with a runtime derives the percentage', () => {
  const r = applyProgress({ progressMinutes: 45, runtimeMinutes: 132 }, 'movie', fresh({ status: 'watching' }));
  assert.ok(r.ok);
  assert.equal(r.patch.progressMinutes, 45);
  assert.equal(r.patch.progressPercent, 34);
});

test('a film minute without a runtime is kept and leaves the old percentage alone', () => {
  const r = applyProgress({ progressMinutes: 50 }, 'movie', fresh({ status: 'watching', progressPercent: 40 }));
  assert.ok(r.ok);
  assert.equal(r.patch.progressMinutes, 50);
  assert.equal(r.patch.progressPercent, undefined);
});

test('a minute past the runtime is refused', () => {
  const r = applyProgress({ progressMinutes: 140 }, 'movie', fresh({ runtimeMinutes: 132 }));
  assert.deepEqual(r, { ok: false, error: 'The film is 132 minutes long' });
});

test('series progress is season and episode; an episode alone is refused', () => {
  const ok = applyProgress({ progressSeason: 2, progressEpisode: 5 }, 'series', fresh({ status: 'watching' }));
  assert.ok(ok.ok);
  assert.equal(ok.patch.progressSeason, 2);
  assert.equal(ok.patch.progressEpisode, 5);

  const bad = applyProgress({ progressEpisode: 5 }, 'series', fresh());
  assert.deepEqual(bad, { ok: false, error: 'Add the season as well as the episode' });

  const seasonOnly = applyProgress({ progressSeason: 3 }, 'series', fresh());
  assert.ok(seasonOnly.ok);
});

test('game progress is total minutes played', () => {
  const r = applyProgress({ playedMinutes: 750 }, 'game', fresh({ status: 'watching' }));
  assert.ok(r.ok);
  assert.equal(r.patch.playedMinutes, 750);
});

test('a field for another type is refused, not silently dropped', () => {
  assert.deepEqual(applyProgress({ playedMinutes: 30 }, 'movie', fresh()), {
    ok: false,
    error: "That kind of progress doesn't apply to a film",
  });
  assert.deepEqual(applyProgress({ progressMinutes: 30 }, 'game', fresh()), {
    ok: false,
    error: "That kind of progress doesn't apply to a game",
  });
});

test('null and empty string clear a field, and the percentage with it', () => {
  const r = applyProgress({ progressSeason: null, progressEpisode: '' }, 'series', fresh({ status: 'watching', progressSeason: 2, progressEpisode: 4 }));
  assert.deepEqual(r, { ok: true, patch: { progressSeason: null, progressEpisode: null, progressPercent: 0 } });
});

test('clearing a film minute drops the percentage derived from it', () => {
  const r = applyProgress(
    { progressMinutes: null, runtimeMinutes: 109 },
    'movie',
    fresh({ status: 'watching', progressPercent: 41, progressMinutes: 45, runtimeMinutes: 109 }),
  );
  assert.ok(r.ok);
  assert.equal(r.patch.progressMinutes, null);
  assert.equal(r.patch.progressPercent, 0);
});

test('fractions, negatives, text and huge values are refused', () => {
  for (const v of [1.5, -1, 'abc', 10_000_000]) {
    const r = applyProgress({ playedMinutes: v }, 'game', fresh());
    assert.equal(r.ok, false, `accepted ${String(v)}`);
  }
  assert.equal(applyProgress({ progressSeason: 0 }, 'series', fresh()).ok, false);
});

test('finishing sets 100% and keeps the numbers', () => {
  const r = applyProgress({ status: 'finished' }, 'series', fresh({ status: 'watching', progressSeason: 3, progressEpisode: 8 }));
  assert.deepEqual(r, { ok: true, patch: { status: 'finished', progressPercent: 100 } });
});

test('reopening re-derives from the numbers, or drops the finished 100', () => {
  const film = applyProgress(
    { status: 'watching' },
    'movie',
    fresh({ status: 'finished', progressPercent: 100, progressMinutes: 66, runtimeMinutes: 132 }),
  );
  assert.ok(film.ok);
  assert.equal(film.patch.progressPercent, 50);

  const game = applyProgress({ status: 'watching' }, 'game', fresh({ status: 'finished', progressPercent: 100, playedMinutes: 600 }));
  assert.deepEqual(game, { ok: true, patch: { status: 'watching', progressPercent: 0 } });
});

test('an unknown status is refused', () => {
  assert.deepEqual(applyProgress({ status: 'paused' }, 'movie', fresh()), { ok: false, error: 'Unrecognised status' });
});
