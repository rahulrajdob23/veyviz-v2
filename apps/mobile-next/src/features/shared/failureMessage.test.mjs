import assert from 'node:assert/strict';
import test from 'node:test';
import { failureMessage } from './failureMessage.ts';

test('a server-stated session expiry is the only thing that may claim one', () => {
  assert.equal(
    failureMessage({ code: 'MOBILE_SESSION_EXPIRED' }, 'Alerts'),
    'Your session has expired. Sign in again.',
  );
});

test('a bare 401 does not claim the session expired', () => {
  const message = failureMessage({ code: 'HTTP_401', retryable: false }, 'Plates');
  assert.ok(!/expired/i.test(message));
  assert.ok(!/sign in/i.test(message));
  assert.equal(message, 'Plates could not be loaded. Retry.');
});

test('a stated permission denial names the account, not the session', () => {
  assert.equal(
    failureMessage({ code: 'MOBILE_PERMISSION_DENIED' }, 'Recordings'),
    'Recordings are not available for this account.',
  );
  assert.equal(
    failureMessage({ code: 'HTTP_403' }, 'Recordings'),
    'Recordings are not available for this account.',
  );
});

test('a connection failure says so and offers the one action that helps', () => {
  for (const code of ['NETWORK_UNAVAILABLE', 'NETWORK_ERROR', 'REQUEST_TIMEOUT']) {
    assert.equal(
      failureMessage({ code, retryable: true }, 'Live cameras'),
      'Live cameras could not be loaded. Check your connection and retry.',
    );
  }
});

test('an unknown failure says what happened and nothing more', () => {
  assert.equal(
    failureMessage({ code: 'HTTP_500', retryable: true }, 'Analytics'),
    'Analytics could not be loaded. Retry.',
  );
  assert.equal(
    failureMessage({ code: 'MOBILE_UPSTREAM_UNAVAILABLE', retryable: false }, 'Analytics'),
    'Analytics could not be loaded. Retry.',
  );
});

test('a subject that is grammatically singular still reads correctly', () => {
  assert.equal(
    failureMessage({ code: 'HTTP_403' }, 'Dashboard data'),
    'Dashboard data is not available for this account.',
  );
});
