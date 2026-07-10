import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1WebNonRegressionCheck } from './mobile-v1-web-nonregression-check.mjs';

test('mobile v1 web non-regression local gate passes', () => {
  const result = runMobileV1WebNonRegressionCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 35);
});
