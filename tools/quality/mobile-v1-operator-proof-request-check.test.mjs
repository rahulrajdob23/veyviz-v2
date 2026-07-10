import test from 'node:test';
import assert from 'node:assert/strict';
import { runMobileV1OperatorProofRequestCheck } from './mobile-v1-operator-proof-request-check.mjs';

test('mobile v1 operator proof request keeps external blockers concrete and safe', () => {
  const result = runMobileV1OperatorProofRequestCheck();
  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 60);
});
