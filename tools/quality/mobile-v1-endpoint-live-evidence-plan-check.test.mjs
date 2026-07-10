import test from 'node:test';
import assert from 'node:assert/strict';
import { runMobileV1EndpointLiveEvidencePlanCheck } from './mobile-v1-endpoint-live-evidence-plan-check.mjs';

test('mobile v1 endpoint live evidence plan gate passes', () => {
  const result = runMobileV1EndpointLiveEvidencePlanCheck();
  assert.equal(result.status, 'passed');
  assert.equal(result.checks, 49);
});
