import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1NativeScreenBridgeCheck } from './mobile-v1-native-screen-bridge-check.mjs';

test('mobile v1 native screen bridge gate passes', () => {
  const result = runMobileV1NativeScreenBridgeCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 1100);
});
