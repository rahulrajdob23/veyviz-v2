import test from 'node:test';
import assert from 'node:assert/strict';

import { runMobileV1FinalIntegrationAuditCheck } from './mobile-v1-final-integration-audit-check.mjs';

test('mobile v1 final integration audit remains a truthful not-ready verdict', () => {
  const result = runMobileV1FinalIntegrationAuditCheck();

  assert.equal(result.status, 'passed');
  assert.ok(result.checks >= 37);
});
