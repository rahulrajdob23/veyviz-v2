import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1ReleaseReadinessLocalCheck } from './mobile-v1-release-readiness-local-check.mjs';

test('mobile v1 local release readiness gate passes against current docs and scripts', () => {
  const result = runMobileV1ReleaseReadinessLocalCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 50);
});

test('mobile v1 local release readiness fails if operator proof request omits its local gate', () => {
  const operatorProofRequest = [
    '# Operator proof request',
    '',
    'Status: parked operator action items; not release-ready.',
    '',
    '- ticket://mobile-v1/oidc-auth',
    '- evidence://mobile-v1/auth-smoke',
    '- artifact:artifacts/mobile-v1/auth/summary.json',
    '- check:mobile-v1:operator-inputs-template',
    '',
  ].join('\n');

  assert.throws(
    () => runMobileV1ReleaseReadinessLocalCheck({
      overrides: {
        'docs/mobile-v1/operator-proof-request.md': operatorProofRequest,
      },
    }),
    /Operator proof request must mention its local gate/,
  );
});
