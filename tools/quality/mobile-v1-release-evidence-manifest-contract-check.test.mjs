import test from 'node:test';
import assert from 'node:assert/strict';
import { runMobileV1ReleaseEvidenceManifestContractCheck } from './mobile-v1-release-evidence-manifest-contract-check.mjs';

test('mobile v1 release evidence manifest contract mirrors finalizer requirements', () => {
  const result = runMobileV1ReleaseEvidenceManifestContractCheck();
  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 70);
});
