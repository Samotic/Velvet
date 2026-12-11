import { test } from 'node:test';
import assert from 'node:assert/strict';

import { formatPlayed, progressFraction, progressSummary, startLabel } from './progress';

const base = {
  status: 'watching' as const,
  progressPercent: 0,
  progressMinutes: null,
  runtimeMinutes: null,
  progressSeason: null,
  progressEpisode: null,
  playedMinutes: null,
};

test('start labels follow the type', () => {
  assert.equal(startLabel('movie'), 'Start watching');
  assert.equal(startLabel('series'), 'Start watching');
  assert.equal(startLabel('game'), 'Start playing');
});

test('played time reads in hours and minutes', () => {
  assert.equal(formatPlayed(45), '45 min');
  assert.equal(formatPlayed(120), '2 h');
  assert.equal(formatPlayed(750), '12 h 30 min');
});

test('film summary uses the runtime when it is known', () => {
  assert.equal(progressSummary({ ...base, contentType: 'movie', progressMinutes: 45, runtimeMinutes: 132 }), '45 of 132 min');
  assert.equal(progressSummary({ ...base, contentType: 'movie', progressMinutes: 45 }), 'At 45 min');
  assert.equal(progressFraction({ ...base, contentType: 'movie', progressMinutes: 66, runtimeMinutes: 132 }), 50);
});

test('series and game summaries', () => {
  assert.equal(progressSummary({ ...base, contentType: 'series', progressSeason: 2, progressEpisode: 5 }), 'Season 2, episode 5');
  assert.equal(progressSummary({ ...base, contentType: 'series', progressSeason: 3 }), 'Season 3');
  assert.equal(progressSummary({ ...base, contentType: 'game', playedMinutes: 750 }), 'Played 12 h 30 min');
});

test('started with no number, saved, finished, and an old percentage row', () => {
  assert.equal(progressSummary({ ...base, contentType: 'movie' }), 'Started watching');
  assert.equal(progressSummary({ ...base, contentType: 'game' }), 'Started playing');
  assert.equal(progressSummary({ ...base, contentType: 'movie', status: 'want' }), null);
  assert.equal(progressSummary({ ...base, contentType: 'series', status: 'finished', progressPercent: 100, progressSeason: 4 }), 'Finished');
  assert.equal(progressSummary({ ...base, contentType: 'game', status: 'finished', progressPercent: 100, playedMinutes: 600 }), 'Finished · Played 10 h');
  assert.equal(progressSummary({ ...base, contentType: 'series', progressPercent: 40 }), 'About 40% through');
  assert.equal(progressFraction({ ...base, contentType: 'series' }), null);
});
