import test from 'node:test';
import assert from 'node:assert/strict';
import { runMobileV1ObservabilityEvidencePlanCheck } from './mobile-v1-observability-evidence-plan-check.mjs';

test('mobile v1 observability evidence plan is complete and safely blocked', () => {
  const result = runMobileV1ObservabilityEvidencePlanCheck();
  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 60);
});
