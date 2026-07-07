import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isAllowedOrigin,
  parseAllowedOrigins,
  validateWsOriginHeader,
} from './ws-origin-policy.ts';

test('parseAllowedOrigins rejects missing origin configuration', () => {
  assert.throws(
    () => parseAllowedOrigins(undefined),
    /CORS_ALLOWED_ORIGINS environment variable is missing/,
  );
});

test('parseAllowedOrigins rejects wildcard origin configuration', () => {
  assert.throws(
    () => parseAllowedOrigins('https://hub.localtest.me,*'),
    /CORS wildcard origin/,
  );
});

test('isAllowedOrigin allows only configured origins', () => {
  const allowedOrigins = parseAllowedOrigins('https://hub.localtest.me,https://hub.veyviz.com');
  assert.equal(isAllowedOrigin('https://hub.localtest.me', allowedOrigins), true);
  assert.equal(isAllowedOrigin('https://evil.example', allowedOrigins), false);
});

test('validateWsOriginHeader rejects missing websocket origin', () => {
  const allowedOrigins = parseAllowedOrigins('https://hub.localtest.me');
  assert.deepEqual(validateWsOriginHeader(undefined, allowedOrigins), {
    ok: false,
    code: 401,
    reason: 'missing_origin',
  });
});

test('validateWsOriginHeader rejects untrusted websocket origin', () => {
  const allowedOrigins = parseAllowedOrigins('https://hub.localtest.me');
  assert.deepEqual(validateWsOriginHeader('https://evil.example', allowedOrigins), {
    ok: false,
    code: 403,
    reason: 'origin_denied',
  });
});

test('validateWsOriginHeader accepts configured websocket origin', () => {
  const allowedOrigins = parseAllowedOrigins('https://hub.localtest.me');
  assert.deepEqual(validateWsOriginHeader('https://hub.localtest.me', allowedOrigins), {
    ok: true,
  });
});
