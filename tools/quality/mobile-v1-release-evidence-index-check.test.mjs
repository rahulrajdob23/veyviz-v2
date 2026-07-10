import test from 'node:test';
import assert from 'node:assert/strict';
import { runMobileV1ReleaseEvidenceIndexCheck } from './mobile-v1-release-evidence-index-check.mjs';

test('mobile v1 release evidence index maps DoD to proof and remains not-ready', () => {
  const result = runMobileV1ReleaseEvidenceIndexCheck();
  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 70);
});
