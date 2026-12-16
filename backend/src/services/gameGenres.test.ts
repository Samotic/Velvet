import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanGameGenres, GAME_GENRES } from './gameGenres';

test('cleanGameGenres keeps known slugs once, in order, and drops the rest', () => {
  assert.deepEqual(cleanGameGenres(['rpg', 'nope', 'rpg', 'shooter', 7, null]), ['rpg', 'shooter']);
  assert.deepEqual(cleanGameGenres('rpg'), []);
  assert.deepEqual(cleanGameGenres(undefined), []);
});

test('every game genre maps to a distinct IGDB id', () => {
  const ids = Object.values(GAME_GENRES).map((g) => g.igdbId);
  assert.equal(new Set(ids).size, ids.length);
});
