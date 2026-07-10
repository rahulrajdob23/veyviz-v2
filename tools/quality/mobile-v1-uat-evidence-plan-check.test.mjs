import test from 'node:test';
import assert from 'node:assert/strict';
import { runMobileV1UatEvidencePlanCheck } from './mobile-v1-uat-evidence-plan-check.mjs';

test('mobile v1 UAT evidence plan is complete and safely blocked', () => {
  const result = runMobileV1UatEvidencePlanCheck();
  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 50);
});
