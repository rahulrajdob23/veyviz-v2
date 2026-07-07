import test from 'node:test';
import assert from 'node:assert/strict';

import { validateProductionDayOneParity } from './validate-production-day-one-parity.mjs';

test('production day-one parity gate passes for the checked-in GKE production shape', async () => {
  const result = await validateProductionDayOneParity();

  assert.equal(
    result.valid,
    true,
    result.issues.map((issue) => `${issue.code} ${issue.location}: ${issue.message}`).join('\n'),
  );
  assert.deepEqual(result.summary.dnsTargets, {
    hub: '34.98.80.50',
    idpAdmin: '34.98.80.50',
    ingest: '35.201.126.219',
  });
  assert.equal(result.summary.region, 'asia-south1');
  assert.equal(result.summary.tenantProfile, 'veyviz-prod-premium-cell');
});
