import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1LocalPerformanceSafetyCheck } from './mobile-v1-local-performance-safety-check.mjs';

test('mobile v1 local performance safety gate passes against current source contracts', () => {
  const result = runMobileV1LocalPerformanceSafetyCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 57);
});
