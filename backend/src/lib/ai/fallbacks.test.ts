import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFallbacks } from './gemini';

test('the fallback is a list of exact ids, never the pinned model, never twice', () => {
  assert.deepEqual(parseFallbacks('gemini-3.5-flash-lite,gemini-3.1-flash-lite', 'gemini-3.6-flash'), ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  assert.deepEqual(parseFallbacks('gemini-3.6-flash', 'gemini-3.6-flash'), []);
  assert.deepEqual(parseFallbacks('', 'gemini-3.6-flash'), []);
  assert.deepEqual(parseFallbacks(' a , b ,a,gemini-3.6-flash,, ', 'gemini-3.6-flash'), ['a', 'b']);
});
