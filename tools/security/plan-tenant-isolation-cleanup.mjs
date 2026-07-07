#!/usr/bin/env node
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectMongoSnapshot, loadExpectedTenants } from './audit-live-tenant-isolation.mjs';

const __filename = fileURLToPath(import.meta.url);

const ALLOWED_GLOBAL_POLICY_AUDIT_ACTIONS = new Set([
  'iam.permission.upsert',
  'iam.permission.delete',
]);

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function unique(values) {
  return [...new Set(values)];
}

function normalizeTenantList(value) {
  return Array.isArray(value) ? value.map((tenant) => nonEmpty(tenant)).filter(Boolean) : [];
}

function buildCollectionKey(summary) {
  return `${nonEmpty(summary.db)}.${nonEmpty(summary.collection)}`;
}

function isAllowedGlobalPolicyAuditException(collectionKey, unknown) {
  if (collectionKey !== 'veyviz_prod_topology.policy_audit') return false;
  if (nonEmpty(unknown.tenantId) !== 'global') return false;
  const actions = normalizeTenantList(unknown.actions);
  return (
    actions.length > 0 && actions.every((action) => ALLOWED_GLOBAL_POLICY_AUDIT_ACTIONS.has(action))
  );
}

function buildTenantlessCandidate(summary) {
  return {
    type: 'tenantlessRows',
    db: nonEmpty(summary.db),
    collection: nonEmpty(summary.collection),
    count: Number(summary.tenantless ?? 0),
    mutation: 'none',
    requiredPath: 'approved migration or cleanup job only',
    filterDescription:
      'rows where tenantId/tenant_id is missing, null, or empty in a tenant-owned collection',
  };
}

function buildUnexpectedTenantCandidate(summary, unknown) {
  return {
    type: 'unexpectedTenantRows',
    db: nonEmpty(summary.db),
    collection: nonEmpty(summary.collection),
    tenantId: nonEmpty(unknown.tenantId),
    count: Number(unknown.count ?? 0),
    observedActions: normalizeTenantList(unknown.actions),
    mutation: 'none',
    requiredPath: 'approved migration or cleanup job only',
    filterDescription: 'rows whose tenantId/tenant_id is not in the expected tenant manifest',
  };
}

export function buildCleanupPlan(snapshot, options = {}) {
  const expectedTenants = unique(
    normalizeTenantList(options.expectedTenants ?? snapshot.tenants ?? loadExpectedTenants()),
  );
  const candidates = [];

  for (const summary of snapshot.collectionSummaries ?? []) {
    const collectionKey = buildCollectionKey(summary);
    if (!summary.hasTenantField) continue;

    const tenantless = Number(summary.tenantless ?? 0);
    if (tenantless > 0) {
      candidates.push(buildTenantlessCandidate(summary));
    }

    for (const unknown of summary.unknownTenants ?? []) {
      const tenantId = nonEmpty(unknown.tenantId);
      if (!tenantId || expectedTenants.includes(tenantId)) continue;
      if (isAllowedGlobalPolicyAuditException(collectionKey, unknown)) continue;
      candidates.push(buildUnexpectedTenantCandidate(summary, unknown));
    }
  }

  return {
    schemaVersion: 'veyviz.tenantIsolationCleanupPlan.v1',
    mutation: 'none',
    status: candidates.length > 0 ? 'needs-review' : 'clean',
    expectedTenants,
    candidates,
  };
}

function selfTest() {
  const cleanPlan = buildCleanupPlan(
    {
      tenants: ['kgf-studio', 'pukalakkatt-builders'],
      collectionSummaries: [
        {
          db: 'veyviz_prod_topology',
          collection: 'policy_audit',
          total: 2,
          hasTenantField: true,
          tenantless: 0,
          unknownTenants: [
            {
              tenantId: 'global',
              count: 2,
              actions: ['iam.permission.upsert'],
            },
          ],
        },
      ],
    },
    { expectedTenants: ['kgf-studio', 'pukalakkatt-builders'] },
  );
  assert.equal(cleanPlan.status, 'clean');
  assert.deepEqual(cleanPlan.candidates, []);

  const dirtyPlan = buildCleanupPlan(
    {
      tenants: ['kgf-studio', 'pukalakkatt-builders'],
      collectionSummaries: [
        {
          db: 'veyviz_prod_topology',
          collection: 'heartbeats',
          total: 4,
          hasTenantField: true,
          tenantless: 1,
          unknownTenants: [
            {
              tenantId: 'default',
              count: 2,
              actions: [],
            },
          ],
        },
        {
          db: 'veyviz_prod_topology',
          collection: 'policy_audit',
          total: 1,
          hasTenantField: true,
          tenantless: 0,
          unknownTenants: [
            {
              tenantId: 'global',
              count: 1,
              actions: ['auth.login.success'],
            },
          ],
        },
      ],
    },
    { expectedTenants: ['kgf-studio', 'pukalakkatt-builders'] },
  );
  assert.equal(dirtyPlan.status, 'needs-review');
  assert.equal(dirtyPlan.mutation, 'none');
  assert.deepEqual(
    dirtyPlan.candidates.map((candidate) => candidate.type),
    ['tenantlessRows', 'unexpectedTenantRows', 'unexpectedTenantRows'],
  );
  assert.ok(
    dirtyPlan.candidates.every(
      (candidate) => candidate.requiredPath === 'approved migration or cleanup job only',
    ),
  );
}

function printUsage() {
  console.log(`Tenant isolation cleanup planner

Usage:
  node tools/security/plan-tenant-isolation-cleanup.mjs --self-test
  node tools/security/plan-tenant-isolation-cleanup.mjs --from-live

This tool never mutates data. It only emits a cleanup plan for tenantless or
unexpected-tenant rows that would require a separate approved cleanup job.
`);
}

function main() {
  if (process.argv.includes('--apply')) {
    console.error('Refusing --apply: this cleanup planner is non-mutating by design.');
    process.exit(2);
  }
  if (process.argv.includes('--self-test')) {
    selfTest();
    console.log('Tenant isolation cleanup planner self-test passed.');
    return;
  }
  if (process.argv.includes('--from-live')) {
    const plan = buildCleanupPlan(collectMongoSnapshot());
    console.log(JSON.stringify(plan, null, 2));
    if (plan.status !== 'clean') {
      process.exitCode = 1;
    }
    return;
  }

  printUsage();
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
