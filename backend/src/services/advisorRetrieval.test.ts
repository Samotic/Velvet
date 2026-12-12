import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fallbackReply, groundingPrompt, matchCandidate, parseRequest, type Candidate } from './advisorRetrieval';

test('greetings and small talk skip the catalogue', () => {
  for (const s of ['hi', 'Hello!', 'thanks', 'ok', 'good evening']) assert.equal(parseRequest(s).intent, 'chat', s);
});

test('the acceptance question: three slow-burn thrillers under two hours', () => {
  const r = parseRequest('Recommend three slow-burn thrillers under two hours');
  assert.equal(r.intent, 'recommend');
  assert.equal(r.maxRuntime, 120);
  assert.equal(r.count, 3);
  assert.deepEqual(r.genres, ['thriller']);
});

test('runtime ceilings in several spellings; "short" alone is not a hard limit', () => {
  assert.equal(parseRequest('a comedy under 90 minutes').maxRuntime, 90);
  assert.equal(parseRequest('films less than 1.5 hours').maxRuntime, 90);
  assert.equal(parseRequest('something no longer than an hour and a half').maxRuntime, 90);
  assert.equal(parseRequest('a movie under 2h').maxRuntime, 120);
  assert.equal(parseRequest('something shorter tonight').maxRuntime, null);
});

test('kinds, decades, years and counts', () => {
  const r = parseRequest('Suggest 2 sci-fi series from the 90s');
  assert.deepEqual(r.types, ['series']);
  assert.equal(r.yearFrom, 1990);
  assert.equal(r.yearTo, 1999);
  assert.equal(r.count, 2);
  assert.deepEqual(parseRequest('What should I play tonight?').types, ['game']);
  assert.equal(parseRequest('best horror films after 2015').yearFrom, 2015);
  assert.equal(parseRequest('top 5 heist movies').count, 5);
});

test('"films like X" captures the title', () => {
  assert.equal(parseRequest('Best films like Parasite?').likeTitle, 'Parasite');
  assert.equal(parseRequest('something similar to The Night Of').likeTitle, 'The Night Of');
  assert.equal(parseRequest('Best films like Parasite?').intent, 'recommend');
});

test('follow-ups about what was said are conversation, not a search', () => {
  assert.equal(parseRequest('Tell me more about Cure').intent, 'chat');
  assert.equal(parseRequest('Which of those should I start with?').intent, 'chat');
  assert.equal(parseRequest('Why do I always love thrillers?').intent, 'chat');
});

const c = (title: string, runtimeMinutes: number | null = 100): Candidate => ({
  id: title.length.toString(), type: 'movie', title, year: '2014', posterUrl: null, score: 7.5, genres: ['Thriller'], overview: '', runtimeMinutes, onWatchlist: false,
});

test('markers resolve only to listed candidates, tolerant of case and punctuation', () => {
  const list = [c('Blue Ruin'), c('Prisoners'), c('Cure')];
  assert.equal(matchCandidate('blue ruin', list)?.title, 'Blue Ruin');
  assert.equal(matchCandidate('Prisoners.', list)?.title, 'Prisoners');
  assert.equal(matchCandidate('Heat', list), null);
});

test('the prompt states constraints, lists candidates, and admits an empty result', () => {
  const req = parseRequest('Recommend three slow-burn thrillers under two hours');
  const p = groundingPrompt({ request: req, candidates: [c('Blue Ruin', 90)], notes: ['1 match left out because the catalogue has no runtime for it'], timings: {} });
  assert.match(p, /\[\[Blue Ruin\]\] — film, 2014, 90 min/);
  assert.match(p, /at most 120 minutes/);
  assert.match(p, /Not available: 1 match left out/);
  const none = groundingPrompt({ request: req, candidates: [], notes: [], timings: {} });
  assert.match(none, /no Velvet catalogue titles matched/);
});

test('the fallback names verified matches only', () => {
  const req = parseRequest('Recommend three slow-burn thrillers under two hours');
  const text = fallbackReply({ request: req, candidates: [c('Blue Ruin', 90), c('Cure', 111)], notes: [], timings: {} });
  assert.match(text, /\[\[Blue Ruin\]\]/);
  assert.match(text, /\[\[Cure\]\]/);
});

test('a verdict on one title is conversation, not a catalogue search', () => {
  assert.equal(parseRequest('Is Heat worth watching?').intent, 'chat');
  assert.equal(parseRequest('Was Elden Ring worth playing in the end?').intent, 'chat');
  assert.equal(parseRequest('Anything worth watching tonight?').intent, 'recommend');
});
