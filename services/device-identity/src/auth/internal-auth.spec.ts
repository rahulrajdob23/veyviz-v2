import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { requireDeviceIdentityInternalToken } from './internal-auth';

const original = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;

afterEach(() => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = original;
  delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
});

test('requires the configured internal token', () => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'current-token';
  assert.doesNotThrow(() => requireDeviceIdentityInternalToken({ internalToken: 'current-token' }));
  assert.throws(
    () => requireDeviceIdentityInternalToken({ internalToken: 'wrong-token' }),
    /invalid internal service token/,
  );
});
