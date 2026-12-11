import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  keyOf,
  orderByRatingAndRecency,
  planRails,
  rankOf,
  recencyOf,
  widelyLoved,
} from './homeRails';

type Item = { id: string; type: 'movie' | 'series' | 'game'; score: number | null; year: string | null };
const k = (i: Item) => keyOf(i.type, i.id);
const NOW = new Date('2026-12-11T12:00:00Z');
const mk = (id: string, score: number | null = 7, year: string | null = '2026', type: Item['type'] = 'movie'): Item => ({
  id,
  type,
  score,
  year,
});
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('orderByRatingAndRecency', () => {
  test('breaks the round-robin: a strong title is not held back by its source slot', () => {
    // The API's shape: film, series, game, film, series, game.
    const roundRobin = [
      mk('f1', 6.1, '2019', 'movie'),
      mk('s1', 6.0, '2018', 'series'),
      mk('g1', 5.5, '2015', 'game'),
      mk('f2', 8.6, '2026', 'movie'),
      mk('s2', 8.9, '2025', 'series'),
      mk('g2', 9.1, '2026', 'game'),
    ];
    const out = ids(orderByRatingAndRecency(roundRobin, NOW));
    assert.deepEqual(out.slice(0, 3).sort(), ['f2', 'g2', 's2']);
    assert.deepEqual(out.slice(3), ['f1', 's1', 'g1']);
  });

  test('rating outweighs recency, recency breaks near-ties', () => {
    const old = mk('classic', 9.0, '2000');
    const fresh = mk('fresh', 6.0, '2026');
    assert.ok(rankOf(old, 2026) > rankOf(mk('x', 5, '2026'), 2026));
    const near = orderByRatingAndRecency([mk('a', 7.5, '2016'), mk('b', 7.4, '2026')], NOW);
    assert.deepEqual(ids(near), ['b', 'a']);
    assert.equal(orderByRatingAndRecency([old, fresh], NOW).length, 2);
  });

  test('an unrated title sits mid-table, neither first nor last', () => {
    const out = ids(orderByRatingAndRecency([mk('lo', 3, '2026'), mk('none', null, '2026'), mk('hi', 9, '2026')], NOW));
    assert.deepEqual(out, ['hi', 'none', 'lo']);
  });

  test('is stable and does not mutate its input', () => {
    const input = [mk('a'), mk('b'), mk('c')];
    const before = ids(input);
    assert.deepEqual(ids(orderByRatingAndRecency(input, NOW)), ['a', 'b', 'c']);
    assert.deepEqual(ids(input), before);
  });

  test('recency: this year and upcoming are 1, decays per year, unknown is 0.3', () => {
    assert.equal(recencyOf('2027', 2026), 1);
    assert.equal(recencyOf('2026', 2026), 1);
    assert.ok(Math.abs(recencyOf('2021', 2026) - 0.4) < 1e-9);
    assert.equal(recencyOf('1990', 2026), 0);
    assert.equal(recencyOf(null, 2026), 0.3);
    assert.equal(recencyOf('n/a', 2026), 0.3);
  });
});

describe('widelyLoved', () => {
  test('drops unscored titles and ranks by score, ties in incoming order', () => {
    const out = widelyLoved([mk('a', 7), mk('b', null), mk('c', 9), mk('d', 7)]);
    assert.deepEqual(ids(out), ['c', 'a', 'd']);
  });
});

describe('planRails', () => {
  const range = (prefix: string, n: number, type: Item['type'] = 'movie') =>
    Array.from({ length: n }, (_, i) => mk(`${prefix}${i}`, 7, '2026', type));

  test('a title shown in one rail is excluded from every rail below it', () => {
    const shared = range('s', 3);
    const { rails } = planRails(
      [
        { id: 'top', items: [...shared, ...range('t', 5)], take: 6 },
        { id: 'below', items: [...shared, ...range('b', 6)], take: 6 },
      ],
      k,
    );
    assert.deepEqual(ids(rails[0].items), ['s0', 's1', 's2', 't0', 't1', 't2']);
    assert.ok(!rails[1].items.some((i) => i.id.startsWith('s')));
  });

  test('only displayed titles are claimed; overflow stays free for lower rails', () => {
    const { rails } = planRails(
      [
        { id: 'top', items: range('x', 10), take: 6 }, // shows x0..x5
        { id: 'below', items: range('x', 10), take: 6 }, // x6..x9 left: 4 < 5
        { id: 'third', items: [...range('x', 10), ...range('y', 1)], take: 6 },
      ],
      k,
    );
    assert.deepEqual(ids(rails.map((r) => ({ id: r.id }))), ['top', 'third']);
    assert.deepEqual(ids(rails[1].items), ['x6', 'x7', 'x8', 'x9', 'y0']);
  });

  test('the hero’s titles are seen before any rail', () => {
    const { rails } = planRails([{ id: 'r', items: range('h', 8), take: 6 }], k, ['movie:h0', 'movie:h1']);
    assert.equal(rails[0].items[0].id, 'h2');
  });

  test('a rail with fewer than five titles left is hidden and claims nothing', () => {
    const { rails, claimed } = planRails(
      [
        { id: 'short', items: range('a', 4), take: 6 },
        { id: 'full', items: range('a', 6), take: 6 },
      ],
      k,
    );
    assert.deepEqual(rails.map((r) => r.id), ['full']);
    assert.equal(rails[0].items.length, 6);
    assert.ok(claimed.has('movie:a0'));
  });

  test('never hides every rail: the fullest survives, ties go to priority', () => {
    const { rails } = planRails(
      [
        { id: 'two', items: range('a', 2), take: 6 },
        { id: 'four-a', items: range('b', 4), take: 6 },
        { id: 'four-b', items: range('c', 4), take: 6 },
      ],
      k,
    );
    assert.deepEqual(rails.map((r) => r.id), ['four-a']);
    assert.equal(rails[0].items.length, 4);
  });

  test('the fullest is measured after de-duplication', () => {
    const { rails } = planRails(
      [{ id: 'mostly-hero', items: range('h', 4), take: 6 }, { id: 'fresh', items: range('f', 3), take: 6 }],
      k,
      ['movie:h0', 'movie:h1', 'movie:h2'],
    );
    assert.deepEqual(rails.map((r) => r.id), ['fresh']);
  });

  test('nothing to show at all returns no rails rather than an empty one', () => {
    const { rails } = planRails([{ id: 'r', items: range('h', 2), take: 6 }], k, ['movie:h0', 'movie:h1']);
    assert.deepEqual(rails, []);
  });

  test('duplicates inside one rail collapse to one', () => {
    const a = range('a', 5);
    const { rails } = planRails([{ id: 'r', items: [...a, ...a], take: 10 }], k);
    assert.equal(rails[0].items.length, 5);
  });
});
