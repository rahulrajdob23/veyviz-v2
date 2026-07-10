import test from 'node:test';
import assert from 'node:assert/strict';
import { runMobileV1ReleaseEvidenceBundleIndexCheck } from './mobile-v1-release-evidence-bundle-index-check.mjs';

test('mobile v1 release evidence bundle index maps safe artifacts to final manifest evidence', () => {
  const result = runMobileV1ReleaseEvidenceBundleIndexCheck();
  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 70);
});
