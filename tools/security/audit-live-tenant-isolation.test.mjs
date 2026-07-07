import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { loadExpectedTenants, loadOperationalTenants } from './audit-live-tenant-isolation.mjs';

test('live audit expected tenants come from the evidence manifest', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'live-audit-tenants-'));
  try {
    const evidencePath = path.join(tmp, 'EVIDENCE.json');
    writeFileSync(
      evidencePath,
      `${JSON.stringify(
        {
          schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
          environment: {
            expectedTenants: ['tenant-a', 'tenant-b'],
          },
        },
        null,
        2,
      )}\n`,
    );

    assert.deepEqual(loadExpectedTenants({ evidencePath }), ['tenant-a', 'tenant-b']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('live audit expected tenant loading fails closed for missing tenant lists', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'live-audit-tenants-invalid-'));
  try {
    const evidencePath = path.join(tmp, 'EVIDENCE.json');
    writeFileSync(
      evidencePath,
      `${JSON.stringify(
        {
          schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
          environment: {
            expectedTenants: [],
          },
        },
        null,
        2,
      )}\n`,
    );

    assert.throws(
      () => loadExpectedTenants({ evidencePath }),
      /environment\.expectedTenants must list unique non-empty tenant ids/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('live audit operational tenants come from evidence and must be configured tenants', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'live-audit-operational-tenants-'));
  try {
    const evidencePath = path.join(tmp, 'EVIDENCE.json');
    writeFileSync(
      evidencePath,
      `${JSON.stringify(
        {
          schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
          environment: {
            expectedTenants: ['tenant-a', 'tenant-b', 'tenant-c'],
            operationalTenants: ['tenant-a', 'tenant-c'],
          },
        },
        null,
        2,
      )}\n`,
    );

    assert.deepEqual(loadOperationalTenants({ evidencePath }), ['tenant-a', 'tenant-c']);

    writeFileSync(
      evidencePath,
      `${JSON.stringify(
        {
          schemaVersion: 'veyviz.tenantIsolationEvidence.v1',
          environment: {
            expectedTenants: ['tenant-a', 'tenant-b'],
            operationalTenants: ['tenant-a', 'tenant-x'],
          },
        },
        null,
        2,
      )}\n`,
    );

    assert.throws(
      () => loadOperationalTenants({ evidencePath }),
      /operationalTenants must be a subset of expectedTenants \(tenant-x\)/,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
