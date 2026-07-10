import test from 'node:test';
import assert from 'node:assert/strict';
import { runMobileV1LiveProofPreflightCheck } from './mobile-v1-live-proof-preflight-check.mjs';

test('mobile v1 live proof preflight keeps live dependencies explicit and not-ready', () => {
  const result = runMobileV1LiveProofPreflightCheck();
  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 80);
});
