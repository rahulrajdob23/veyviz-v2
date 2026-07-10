import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1NativeMediaBoundaryCheck } from './mobile-v1-native-media-boundary-check.mjs';

test('mobile v1 native media boundary gate passes against current source and docs', () => {
  const result = runMobileV1NativeMediaBoundaryCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 35);
});
