import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1LoadEvidencePlanCheck } from './mobile-v1-load-evidence-plan-check.mjs';

test('mobile v1 load evidence plan gate passes against current docs and scripts', () => {
  const result = runMobileV1LoadEvidencePlanCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 40);
});