import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { retryDelayMs } from './gemini';
import { AIError, capacityOutage } from './provider';

// The streaming error as it reached the log on 12 Dec 2026: Google's JSON
// escaped inside the SDK's message string.
const streamed =
  '{"error":{"message":"{\\n  \\"error\\": {\\n    \\"code\\": 429,\\n    \\"status\\": \\"RESOURCE_EXHAUSTED\\",\\n' +
  '    \\"details\\": [{\\"@type\\": \\"type.googleapis.com/google.rpc.RetryInfo\\", \\"retryDelay\\": \\"28852s\\"}]\\n  }\\n}\\n","code":429}}';
const plain = '{"error":{"code":429,"details":[{"retryDelay":"15.5s"}]}}';

describe('retryDelayMs', () => {
  it('reads the window from a streamed (escaped) error', () => {
    assert.equal(retryDelayMs(streamed), 28_852_000);
  });
  it('still reads the plain form', () => {
    assert.equal(retryDelayMs(plain), 15_500);
  });
  it('is undefined when no window is stated', () => {
    assert.equal(retryDelayMs('{"error":{"code":503}}'), undefined);
  });
  it('a spent daily quota from a stream is "quota", not "busy"', () => {
    const outage = capacityOutage(new AIError('Gemini 429', 429, retryDelayMs(streamed)));
    assert.equal(outage?.kind, 'quota');
  });
});
