import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const seed = read('deploy/helm/veyviz-hub/templates/operations-ledger-seed-job.yaml');
const migration = read(
  'deploy/helm/veyviz-hub/templates/operations-ledger-authority-migration-job.yaml',
);
const runtime = read('deploy/helm/veyviz-hub/templates/runtime-bundle.yaml');
const production = read('deploy/helm/veyviz-hub/vevyiz-tenants-premium-shared-cost.yaml');

test('Operations Ledger seed writes only through the owner identity and private DB', () => {
  assert.match(seed, /serviceAccountName: operations-ledger-service/);
  assert.match(seed, /"name" "operations-ledger-service"/);
  assert.match(seed, /OPERATIONS_LEDGER_MONGO_DB/);
  assert.match(seed, /operations-ledger-service-secret-manager-placeholder/);
  assert.doesNotMatch(seed, /ANALYTICS_MONGO_DB|serviceAccountName: topology-service/);
});

test('authority migration is an idempotent Helm hook with tenant and readback proof', () => {
  assert.match(migration, /pre-upgrade/);
  assert.doesNotMatch(migration, /pre-install/);
  assert.match(migration, /name\.startsWith\('operations_'\)/);
  assert.match(migration, /tenantId: \{ \$type: 'string', \$ne: '' \}/);
  assert.match(migration, /replaceOne: \{ filter: \{ _id: document\._id \}/);
  assert.match(migration, /readback digest mismatch/);
  assert.match(migration, /targetTenantless > 0/);
  assert.match(migration, /_veyviz_migrations/);
  assert.doesNotMatch(migration, /dropDatabase|dropCollection|deleteMany|deleteOne/);
});

test('production enables owner authority and disables the completed one-time migration', () => {
  assert.match(runtime, /OPERATIONS_LEDGER_AUTHORITY_ENABLED/);
  assert.match(production, /operations-ledger-authority-enabled: 'true'/);
  assert.match(
    production,
    /operationsLedgerAuthorityMigration:[\s\S]*?Completed and digest-verified[\s\S]*?enabled: false/,
  );
});
