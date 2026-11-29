import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TENANT_PURGE_OWNED_COLLECTIONS } from '@veyviz/contracts';
import { DeviceIdentityTenantPurgeService } from './device-identity-tenant-purge.service';

type FakeRow = { tenant_id: string };
type FakeTables = Record<string, FakeRow[]>;

/**
 * Stands in for `DeviceIdentityPostgresService`: a real per-table row store so the deletes are
 * genuinely scoped by the query, not merely by a mock's return value.
 */
function fakeDb(seed: FakeTables) {
  const rows: FakeTables = {};
  for (const [table, tableRows] of Object.entries(seed)) rows[table] = [...tableRows];

  return {
    rows,
    db: {
      transaction: async <T>(work: (client: { query: FakeQuery }) => Promise<T>) => {
        const client = { query: makeFakeQuery(rows) };
        return work(client);
      },
    },
  };
}

type FakeQuery = (sql: string, values: unknown[]) => Promise<{ rowCount: number }>;

function makeFakeQuery(rows: FakeTables): FakeQuery {
  return async (sql, values) => {
    const match = /delete from (\w+) where tenant_id = \$1/.exec(sql);
    if (!match) throw new Error(`unscoped or unrecognised query: ${sql}`);
    const table = match[1];
    const tenantId = values[0];
    const before = rows[table] ?? [];
    const kept = before.filter((row) => row.tenant_id !== tenantId);
    rows[table] = kept;
    return { rowCount: before.length - kept.length };
  };
}

const OWNED = TENANT_PURGE_OWNED_COLLECTIONS['device-identity.tenant.purge'];
const TABLE_BY_KEY: Record<string, string> = {
  deviceCertificates: 'device_identity_device_certificates',
  serviceClientCertificates: 'device_identity_service_client_certificates',
  bootstrapTokens: 'device_identity_bootstrap_tokens',
  revocations: 'device_identity_revocations',
  device_identity_ai_assignment_audit: 'device_identity_ai_assignment_audit',
  device_identity_measurement_work_members: 'device_identity_measurement_work_members',
  device_identity_measurement_work_commands: 'device_identity_measurement_work_commands',
  device_identity_measurement_work: 'device_identity_measurement_work',
  device_identity_measurement_plan_commands: 'device_identity_measurement_plan_commands',
  device_identity_measurement_plan_control: 'device_identity_measurement_plan_control',
  device_identity_observation_grant_commands: 'device_identity_observation_grant_commands',
  device_identity_observation_grant_cohorts: 'device_identity_observation_grant_cohorts',
  device_identity_observation_grant_guards: 'device_identity_observation_grant_guards',
};

function seedTwoTenants() {
  const seed: FakeTables = {};
  for (const table of Object.values(TABLE_BY_KEY)) {
    seed[table] = [{ tenant_id: 'tenant-a' }, { tenant_id: 'tenant-a' }, { tenant_id: 'tenant-b' }];
  }
  return seed;
}

test('reports every owned table and all required contract counts', async () => {
  const { db } = fakeDb(seedTwoTenants());
  const service = new DeviceIdentityTenantPurgeService(db as never);

  const result = await service.purgeTenant('tenant-a');

  assert.equal(result.ok, true);
  if (!result.ok) return;
  const keys = Object.keys(result.deleted);
  assert.deepEqual(keys.sort(), Object.keys(TABLE_BY_KEY).sort());
  assert.ok(OWNED.every(key => keys.includes(key)));
});

test('deletes exactly the target tenant, and every other tenant survives — per collection', async () => {
  const { db, rows } = fakeDb(seedTwoTenants());
  const service = new DeviceIdentityTenantPurgeService(db as never);

  const result = await service.purgeTenant('tenant-a');

  assert.equal(result.ok, true);
  if (!result.ok) return;
  for (const key of OWNED) {
    const table = TABLE_BY_KEY[key];
    assert.equal(result.deleted[key], 2, `${key} should report 2 deleted rows`);
    assert.deepEqual(
      rows[table],
      [{ tenant_id: 'tenant-b' }],
      `${key} must keep tenant-b's row untouched`,
    );
  }
});

test('is idempotent: a second purge of the same tenant reports honest zeros', async () => {
  const { db } = fakeDb(seedTwoTenants());
  const service = new DeviceIdentityTenantPurgeService(db as never);

  await service.purgeTenant('tenant-a');
  const second = await service.purgeTenant('tenant-a');

  assert.equal(second.ok, true);
  if (!second.ok) return;
  for (const key of OWNED) assert.equal(second.deleted[key], 0);
});

test('refuses a blank tenant id without touching any table', async () => {
  const { db, rows } = fakeDb(seedTwoTenants());
  const service = new DeviceIdentityTenantPurgeService(db as never);

  const result = await service.purgeTenant('   ');

  assert.deepEqual(result, { ok: false, reason: 'device_identity_purge_tenant_id_required' });
  for (const table of Object.values(TABLE_BY_KEY)) assert.equal(rows[table].length, 3);
});

test('answers a retryable refusal, not a fake success, when the store throws', async () => {
  const db = {
    transaction: async () => {
      throw new Error('connection reset');
    },
  };
  const service = new DeviceIdentityTenantPurgeService(db as never);

  const result = await service.purgeTenant('tenant-a');

  assert.deepEqual(result, {
    ok: false,
    reason: 'device_identity_purge_store_unavailable',
    retryable: true,
  });
});
