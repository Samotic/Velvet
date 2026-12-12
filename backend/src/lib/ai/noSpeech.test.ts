import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { NO_SPEECH, withoutNoSpeech } from './gemini';

describe('withoutNoSpeech', () => {
  it('turns the sentinel, however it is dressed, into an empty transcript', () => {
    for (const t of [NO_SPEECH, ' NO_SPEECH\n', '"NO_SPEECH"', 'no speech.', '**NO_SPEECH**']) {
      assert.equal(withoutNoSpeech(t), '', t);
    }
  });
  it('keeps real words, including ones that mention speech', () => {
    assert.equal(withoutNoSpeech('  Recommend two cozy mysteries '), 'Recommend two cozy mysteries');
    assert.equal(withoutNoSpeech('No speech films please, something visual'), 'No speech films please, something visual');
  });
});
