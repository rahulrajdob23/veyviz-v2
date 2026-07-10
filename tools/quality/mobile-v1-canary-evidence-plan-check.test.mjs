import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1CanaryEvidencePlanCheck } from './mobile-v1-canary-evidence-plan-check.mjs';

test('mobile v1 canary evidence plan gate passes against current docs and scripts', () => {
  const result = runMobileV1CanaryEvidencePlanCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 50);
});