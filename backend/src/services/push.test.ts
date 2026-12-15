import assert from 'node:assert/strict';
import { test } from 'node:test';

import { deviceLabel, isPushEndpoint, isPushKeys } from './push';

test('accepts the real push services', () => {
  for (const u of [
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://jmt17.google.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAA',
    'https://web.push.apple.com/QH8p_abc',
    'https://wns2-par02p.notify.windows.com/w/?token=x',
  ]) {
    assert.equal(isPushEndpoint(u), true, u);
  }
});

test('refuses anything the API should not be made to call', () => {
  for (const u of [
    'http://fcm.googleapis.com/fcm/send/x', // not https
    'https://fcm.googleapis.com.evil.example/x', // suffix trick
    'https://evil.example/?fcm.googleapis.com',
    'https://google.com/fcm/send/x', // not a push host
    'https://jmt17.google.com.evil.example/x', // suffix trick
    'https://mail.google.com/x', // other Google hosts are not push services
    'https://127.0.0.1/push',
    'https://localhost/push',
    'https://169.254.169.254/latest/meta-data',
    'javascript:alert(1)',
    '',
    42,
    null,
  ]) {
    assert.equal(isPushEndpoint(u), false, String(u));
  }
});

test('key shape check', () => {
  assert.equal(isPushKeys({ p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA', auth: 'tBHItJI5svbpez7KI4CCXg' }), true);
  assert.equal(isPushKeys({ p256dh: 'has spaces', auth: 'tBHItJI5svbpez7KI4CCXg' }), false);
  assert.equal(isPushKeys({ p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA' }), false);
  assert.equal(isPushKeys(null), false);
});

test('device label names browser and OS only', () => {
  assert.equal(
    deviceLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'),
    'Chrome on macOS',
  );
  assert.equal(
    deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'),
    'Safari on iOS',
  );
  assert.equal(deviceLabel(undefined), 'Browser on unknown OS');
});
