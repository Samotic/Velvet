import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedOrigin, parseOrigins } from './origins';

test('a single origin still works exactly as before', () => {
  assert.deepEqual(parseOrigins('https://velvet.example'), ['https://velvet.example']);
});

test('a comma-separated list keeps its order; the first entry is canonical', () => {
  const list = parseOrigins('https://velvet.example, https://preview.vercel.app/ ,');
  assert.deepEqual(list, ['https://velvet.example', 'https://preview.vercel.app']);
  assert.equal(list[0], 'https://velvet.example');
});

test('duplicates collapse and blanks fall back to localhost', () => {
  assert.deepEqual(parseOrigins('https://a.example,https://a.example/'), ['https://a.example']);
  assert.deepEqual(parseOrigins(undefined), ['http://localhost:3000']);
  assert.deepEqual(parseOrigins(' , '), ['http://localhost:3000']);
});

test('every listed origin is allowed in production, nothing else is', () => {
  const allowed = parseOrigins('https://velvet.example,https://preview.vercel.app');
  assert.equal(isAllowedOrigin('https://velvet.example', allowed, true), true);
  assert.equal(isAllowedOrigin('https://preview.vercel.app', allowed, true), true);
  assert.equal(isAllowedOrigin('https://evil.vercel.app', allowed, true), false);
  assert.equal(isAllowedOrigin('https://velvet.example.evil.com', allowed, true), false);
  assert.equal(isAllowedOrigin('http://localhost:3000', ['https://velvet.example'], true), false);
});

test('no Origin header is allowed; localhost ports only outside production', () => {
  const allowed = ['https://velvet.example'];
  assert.equal(isAllowedOrigin(undefined, allowed, true), true);
  assert.equal(isAllowedOrigin('http://localhost:3001', allowed, false), true);
  assert.equal(isAllowedOrigin('http://localhost:3001', allowed, true), false);
});
