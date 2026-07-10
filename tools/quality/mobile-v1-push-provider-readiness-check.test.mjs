import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1PushProviderReadinessCheck } from './mobile-v1-push-provider-readiness-check.mjs';

test('mobile v1 push provider readiness gate passes', () => {
  const result = runMobileV1PushProviderReadinessCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 40);
});
