import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1NativeDeviceProofToolCheck } from './mobile-v1-native-device-proof-tool-check.mjs';

test('mobile v1 native device proof tool gate passes against current source and docs', () => {
  const result = runMobileV1NativeDeviceProofToolCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 32);
});