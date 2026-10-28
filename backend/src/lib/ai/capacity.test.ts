import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { AIError, AiBlockedError, capacityOutage, MAX_BACKOFF_MS, retryPlan } from './provider';

describe('retryPlan', () => {
  it('does not retry a bad request', () => {
    assert.deepEqual(retryPlan(400, undefined, 1), { retry: false, waitMs: 0 });
    assert.deepEqual(retryPlan(undefined, undefined, 1), { retry: false, waitMs: 0 });
  });

  it('retries a rate limit for exactly the window the provider states', () => {
    assert.deepEqual(retryPlan(429, 15_000, 1), { retry: true, waitMs: 15_000 });
  });

  it('refuses to retry a wait it will not hold', () => {
    // A per-day quota answers with ~14 hours in the same field a per-minute
    // quota puts 15s in. Capping that at 20s and retrying twice made the user
    // wait 40s for a request that could not succeed before tomorrow.
    assert.deepEqual(retryPlan(429, 50_458_000, 1), { retry: false, waitMs: 0 });
  });

  it('holds a wait right up to the limit', () => {
    assert.deepEqual(retryPlan(429, MAX_BACKOFF_MS, 1), { retry: true, waitMs: MAX_BACKOFF_MS });
    assert.equal(retryPlan(429, MAX_BACKOFF_MS + 1, 1).retry, false);
  });

  it('backs off exponentially when the provider names no window', () => {
    assert.equal(retryPlan(503, undefined, 1).waitMs, 1500);
    assert.equal(retryPlan(503, undefined, 2).waitMs, 3000);
    assert.equal(retryPlan(503, undefined, 3).waitMs, 6000);
  });

  it('never waits longer than the cap, however many attempts', () => {
    assert.equal(retryPlan(503, undefined, 9).waitMs, MAX_BACKOFF_MS);
  });
});

describe('capacityOutage', () => {
  it('reads a long window as a spent quota', () => {
    assert.deepEqual(capacityOutage(new AIError('Gemini 429', 429, 50_458_000)), {
      kind: 'quota',
      retryAfterMs: 50_458_000,
    });
  });

  it('reads a short window as momentary busyness', () => {
    assert.equal(capacityOutage(new AIError('Gemini 429', 429, 15_000))?.kind, 'busy');
  });

  it('reads a rate limit with no window as busyness, not a spent quota', () => {
    // Claiming "no quota until tomorrow" on a 429 that said nothing would be a
    // worse lie than claiming "try again shortly".
    assert.deepEqual(capacityOutage(new AIError('Gemini 429', 429)), {
      kind: 'busy',
      retryAfterMs: undefined,
    });
  });

  it('reads any 5xx as busyness', () => {
    assert.equal(capacityOutage(new AIError('Gemini 503', 503))?.kind, 'busy');
    assert.equal(capacityOutage(new AIError('Gemini 500', 500))?.kind, 'busy');
  });

  it('is not an outage: a bad request, a refusal, anything else', () => {
    assert.equal(capacityOutage(new AIError('Gemini 400', 400)), null);
    assert.equal(capacityOutage(new AIError('transport blew up')), null);
    assert.equal(capacityOutage(new AiBlockedError('SAFETY')), null);
    assert.equal(capacityOutage(new Error('nope')), null);
    assert.equal(capacityOutage(null), null);
  });
});
