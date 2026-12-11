import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatFive, outOfFive } from './score';

test('catalogue scores out of 10 become one-decimal scores out of 5', () => {
  assert.equal(outOfFive(8.4), 4.2);
  assert.equal(outOfFive(7), 3.5);
  assert.equal(outOfFive(10), 5);
  assert.equal(outOfFive(0), 0);
  assert.equal(formatFive(outOfFive(8)), '4.0');
});
