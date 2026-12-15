import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchInstagramPreview, isInstagramCdn, normaliseTitle, parseInstagramUrl, pickMatch } from './mediaIdentify';
import { guessLanguage, parseIdentifyAnswer } from '../lib/ai/identify';
import type { CatalogSummary } from './catalogTypes';

test('accepts Instagram post and reel links only, rebuilt from the shortcode', () => {
  assert.deepEqual(parseInstagramUrl('https://www.instagram.com/reel/Cabc123XYZ/?igsh=foo'), { kind: 'reel', code: 'Cabc123XYZ', url: 'https://www.instagram.com/reel/Cabc123XYZ/' });
  assert.equal(parseInstagramUrl('https://instagram.com/p/Caxv7MbPjLQ')?.url, 'https://www.instagram.com/p/Caxv7MbPjLQ/');
  assert.equal(parseInstagramUrl('https://www.instagram.com/someone/reel/Cabc123XYZ/')?.kind, 'reel');
  for (const bad of [
    'https://evil.com/reel/Cabc123XYZ/',
    'https://instagram.com.evil.com/reel/Cabc123XYZ/',
    'https://user:pw@instagram.com/reel/Cabc123XYZ/',
    'https://www.instagram.com:8443/reel/Cabc123XYZ/',
    'https://www.instagram.com/accounts/login/',
    'https://www.instagram.com/netflix/',
    'javascript:alert(1)',
    'not a url',
  ]) assert.equal(parseInstagramUrl(bad), null, bad);
});

test('only Instagram CDN hosts may serve the thumbnail', () => {
  assert.ok(isInstagramCdn('https://scontent.cdninstagram.com/v/t51/x.jpg'));
  assert.ok(isInstagramCdn('https://scontent-ist1-1.xx.fbcdn.net/v/x.jpg'));
  assert.ok(!isInstagramCdn('http://scontent.cdninstagram.com/x.jpg'));
  assert.ok(!isInstagramCdn('https://cdninstagram.com.evil.com/x.jpg'));
  assert.ok(!isInstagramCdn('https://169.254.169.254/latest'));
});

const page = (html: string, status = 200, headers: Record<string, string> = {}) =>
  (async () => new Response(html, { status, headers })) as unknown as typeof fetch;

test('a public post gives its caption and thumbnail', async () => {
  const html = '<meta property="og:title" content="Clips on Instagram: &quot;The station scene&quot;" /><meta property="og:description" content="1K likes - The Batman (2022)" /><meta property="og:image" content="https://scontent.cdninstagram.com/v/a.jpg?x=1&amp;y=2" />';
  const r = await fetchInstagramPreview(parseInstagramUrl('https://www.instagram.com/reel/Cabc123XYZ/')!, page(html));
  assert.equal(r.status, 'ok');
  if (r.status !== 'ok') return;
  assert.equal(r.title, 'Clips on Instagram: "The station scene"');
  assert.equal(r.imageUrl, 'https://scontent.cdninstagram.com/v/a.jpg?x=1&y=2');
  assert.equal(r.isVideo, true);
});

test('a private, removed or made-up post is unavailable', async () => {
  const ref = parseInstagramUrl('https://www.instagram.com/p/DZZZZZZZZZZ/')!;
  assert.deepEqual(await fetchInstagramPreview(ref, page('<html>no tags</html>')), { status: 'unavailable', reason: 'restricted' });
  assert.deepEqual(await fetchInstagramPreview(ref, page('', 404)), { status: 'unavailable', reason: 'missing' });
  assert.deepEqual(await fetchInstagramPreview(ref, page('', 302, { location: 'https://www.instagram.com/accounts/login/?next=x' })), { status: 'unavailable', reason: 'restricted' });
  assert.deepEqual(await fetchInstagramPreview(ref, page('', 302, { location: 'http://169.254.169.254/' })), { status: 'unavailable', reason: 'restricted' });
  const boom = (async () => { throw new Error('network'); }) as unknown as typeof fetch;
  assert.deepEqual(await fetchInstagramPreview(ref, boom), { status: 'unavailable', reason: 'error' });
});

const hit = (title: string, year: string | null, id = '1'): CatalogSummary => ({ id, type: 'movie', title, year, posterUrl: null, score: null } as unknown as CatalogSummary);

test('verification needs the title, and a year within one when given', () => {
  assert.equal(normaliseTitle('The Batman'), 'batman');
  assert.equal(normaliseTitle('Amélie'), normaliseTitle('Amelie'));
  assert.equal(pickMatch({ title: 'The Batman', year: '2022' }, [hit('Batman', '1989', 'a'), hit('The Batman', '2022', 'b')])?.id, 'b');
  assert.equal(pickMatch({ title: 'The Batman', year: '2022' }, [hit('The Batman', '2023', 'c')])?.id, 'c');
  assert.equal(pickMatch({ title: 'The Batman', year: '2022' }, [hit('The Batman Returns', '2022')]), null);
  assert.equal(pickMatch({ title: 'Heat', year: null }, [hit('Heat', '1995', 'h')])?.id, 'h');
  assert.equal(pickMatch({ title: 'Heat', year: '1995' }, [hit('Heat', '1986')]), null);
});

test('a malformed model answer drops fields instead of throwing', () => {
  assert.deepEqual(parseIdentifyAnswer('not json'), { reply: '', candidates: [], needMore: null });
  const a = parseIdentifyAnswer(JSON.stringify({ reply: 'Hi', candidates: [{ title: 'Heat', kind: 'film', confidence: 'sure', evidence: 'x', year: '95' }, { title: '', kind: 'film' }, { title: 'X', kind: 'podcast' }], needMore: '' }));
  assert.equal(a.candidates.length, 1);
  assert.equal(a.candidates[0].confidence, 'low');
  assert.equal(a.candidates[0].year, null);
  assert.equal(a.needMore, null);
});

test('guesses Persian, Turkish and English for the fixed sentences', () => {
  assert.equal(guessLanguage('این از کدوم فیلمه؟'), 'fa');
  assert.equal(guessLanguage('Bu hangi diziden? Çok güzeldi'), 'tr');
  assert.equal(guessLanguage('What film is this?'), 'en');
  assert.equal(guessLanguage(''), 'en');
});
