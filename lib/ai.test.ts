import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streamingText } from './ai';

test('finished [[Title]] markers show as the title while streaming', () => {
  assert.equal(streamingText('Try [[Heat]] tonight.'), 'Try Heat tonight.');
  assert.equal(streamingText('Try [[Heat|film|949]] tonight.'), 'Try Heat tonight.');
});

test('a marker still being written is held back, never shown as brackets', () => {
  assert.equal(streamingText('Try [[He'), 'Try ');
  assert.equal(streamingText('Try [[Heat]] and [[Zodi'), 'Try Heat and ');
  assert.equal(streamingText('Try [['), 'Try ');
});

test('plain text passes through untouched', () => {
  assert.equal(streamingText('Three picks for tonight:'), 'Three picks for tonight:');
  assert.equal(streamingText(''), '');
});

test('markdown marks are taken off, words kept', async () => {
  const { plainText, parseAiContent } = await import('./ai');
  assert.equal(plainText('sitting 40% into *Dune: Part Three*!'), 'sitting 40% into Dune: Part Three!');
  assert.equal(plainText('**Rear Window** is the one'), 'Rear Window is the one');
  assert.equal(plainText('* first\n* second\n- third'), '• first\n• second\n• third');
  assert.equal(plainText('## Picks\nTwo of them'), 'Picks\nTwo of them');
  // Arithmetic and lone stars are left alone.
  assert.equal(plainText('rated 4 * 2 = 8, ★ 4.5'), 'rated 4 * 2 = 8, ★ 4.5');
  // Bold around a link marker still links.
  const segs = parseAiContent('watch **[[Heat|movie|949]]** tonight');
  assert.deepEqual(segs, [{ text: 'watch ' }, { text: 'Heat', href: '/movie/949' }, { text: ' tonight' }]);
});
