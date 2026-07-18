import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DeviceIdentityMigrationError,
  migrateDeviceIdentity,
  type JsonRecord,
  type MigrationRecord,
  type MigrationSource,
  type MigrationTarget,
  type SourceCollection,
  type TargetTable,
} from './device-identity-migration';

class FakeSource implements MigrationSource {
  constructor(private readonly collections: Partial<Record<SourceCollection, JsonRecord[]>>) {}

  async readCollection(name: SourceCollection) {
    return structuredClone(this.collections[name] ?? []);
  }
}

class FakeTarget implements MigrationTarget {
  writes = 0;
  readonly rows: MigrationRecord[] = [];
  mismatch = false;

  async upsertBatch(table: TargetTable, records: MigrationRecord[]) {
    this.writes += 1;
    for (const record of records) {
      const index = this.rows.findIndex((row) => sameIdentity(row, record));
      if (index >= 0) this.rows[index] = structuredClone(record);
      else this.rows.push(structuredClone(record));
    }
  }

  async readTenantTable(tenantId: string, table: TargetTable) {
    const rows = this.rows.filter((row) => row.tenantId === tenantId && row.table === table);
    return this.mismatch && rows.length ? rows.slice(0, -1) : structuredClone(rows);
  }
}

describe('device identity topology migration', () => {
  it('dry-runs without target writes and exposes only aggregate proof', async () => {
    const target = new FakeTarget();
    const proof = await migrateDeviceIdentity({
      mode: 'dry-run',
      source: new FakeSource({
        devices: [{ tenantId: 'tenant-a-private', deviceId: 'device-secret-id', status: 'active' }],
      }),
      target,
    });

    assert.equal(target.writes, 0);
    assert.equal(proof.status, 'dry_run_ready');
    assert.equal(proof.records, 1);
    assert.equal(proof.proof[0]?.targetCount, null);
    const serialized = JSON.stringify(proof);
    assert.doesNotMatch(serialized, /tenant-a-private|device-secret-id/);
  });

  it('fails closed before writing when any source row is tenantless', async () => {
    const target = new FakeTarget();
    await assert.rejects(
      migrateDeviceIdentity({
        mode: 'apply',
        source: new FakeSource({ devices: [{ deviceId: 'device-1' }] }),
        target,
      }),
      (error: unknown) =>
        error instanceof DeviceIdentityMigrationError && error.code === 'TENANTLESS_SOURCE_ROWS',
    );
    assert.equal(target.writes, 0);
  });

  it('keeps identically named identities isolated by tenant', async () => {
    const target = new FakeTarget();
    const proof = await migrateDeviceIdentity({
      mode: 'apply',
      source: new FakeSource({
        devices: [
          { tenantId: 'tenant-a', deviceId: 'shared-device-id', status: 'active' },
          { tenantId: 'tenant-b', deviceId: 'shared-device-id', status: 'active' },
        ],
      }),
      target,
    });

    assert.equal(proof.tenants, 2);
    assert.equal(target.rows.length, 2);
    assert.equal(new Set(target.rows.map((row) => row.tenantId)).size, 2);
    assert.equal(
      proof.proof.every((row) => row.sourceCount === 1 && row.verified),
      true,
    );
  });

  it('deduplicates registry and service-client rows and is rerunnable', async () => {
    const target = new FakeTarget();
    const source = new FakeSource({
      service_client_registry: [
        {
          tenantId: 'tenant-a',
          clientId: 'client-1',
          displayName: 'old',
          adminStatus: 'active',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      service_clients: [
        {
          tenantId: 'tenant-a',
          clientId: 'client-1',
          displayName: 'current',
          adminStatus: 'active',
          updatedAt: '2026-02-01T00:00:00.000Z',
        },
      ],
    });

    await migrateDeviceIdentity({ mode: 'apply', source, target });
    await migrateDeviceIdentity({ mode: 'apply', source, target });

    const clients = target.rows.filter((row) => row.table === 'device_identity_service_clients');
    assert.equal(clients.length, 1);
    assert.equal((clients[0]?.values.document as JsonRecord).displayName, 'current');
  });

  it('migrates tenant-scoped integration subscriptions and is rerunnable', async () => {
    const target = new FakeTarget();
    const source = new FakeSource({
      integration_subscriptions: [
        {
          tenantId: 'tenant-a',
          clientId: 'client-a',
          domain: 'watchlist',
          enabled: true,
          webhookUrl: 'https://receiver.example/watchlist',
          signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
          subscribedEvents: ['watchlist.person.upsert'],
          replayWindowSeconds: 300,
        },
      ],
    });

    await migrateDeviceIdentity({ mode: 'apply', source, target });
    await migrateDeviceIdentity({ mode: 'apply', source, target });

    const subscriptions = target.rows.filter(
      (row) => row.table === 'device_identity_integration_subscriptions',
    );
    assert.equal(subscriptions.length, 1);
    assert.equal(subscriptions[0]?.values.clientId, 'client-a');
    assert.equal(subscriptions[0]?.values.domain, 'watchlist');
    assert.equal(subscriptions[0]?.values.enabled, true);
    assert.deepEqual(
      (subscriptions[0]?.values.document as JsonRecord).subscribedEvents,
      ['watchlist.person.upsert'],
    );
  });

  it('preserves active identity documents, token use, and certificate revocation state', async () => {
    const target = new FakeTarget();
    const revokedAt = '2026-03-01T12:00:00.000Z';
    const proof = await migrateDeviceIdentity({
      mode: 'apply',
      source: new FakeSource({
        devices: [{ tenantId: 'tenant-a', deviceId: 'device-1', status: 'active' }],
        device_certificates: [
          {
            tenantId: 'tenant-a',
            deviceId: 'device-1',
            serial: 'serial-1',
            certificatePem: 'certificate-material',
            revokedAt,
          },
        ],
        device_bootstrap_tokens: [
          {
            tenantId: 'tenant-a',
            deviceId: 'device-1',
            tokenHash: 'bootstrap-hash',
            expiresAt: '2026-12-01T00:00:00.000Z',
            consumedAt: '2026-02-01T00:00:00.000Z',
          },
        ],
        certificate_revocations: [
          {
            tenantId: 'tenant-a',
            serial: 'serial-1',
            reason: 'rotation',
            revokedBy: 'operator-private-id',
            revokedAt,
          },
        ],
      }),
      target,
    });

    assert.equal(proof.status, 'applied_and_verified');
    const device = target.rows.find((row) => row.table === 'device_identity_devices');
    assert.equal((device?.values.document as JsonRecord).status, 'active');
    const certificate = target.rows.find(
      (row) => row.table === 'device_identity_device_certificates',
    );
    assert.equal(certificate?.values.revokedAt, revokedAt);
    const token = target.rows.find((row) => row.table === 'device_identity_bootstrap_tokens');
    assert.equal(token?.values.usedAt, '2026-02-01T00:00:00.000Z');
    assert.ok(target.rows.some((row) => row.table === 'device_identity_revocations'));
  });

  it('fails closed when target readback count or digest differs', async () => {
    const target = new FakeTarget();
    target.mismatch = true;
    await assert.rejects(
      migrateDeviceIdentity({
        mode: 'apply',
        source: new FakeSource({
          devices: [{ tenantId: 'tenant-a', deviceId: 'device-1', status: 'active' }],
        }),
        target,
      }),
      (error: unknown) =>
        error instanceof DeviceIdentityMigrationError && error.code === 'READBACK_MISMATCH',
    );
  });

  it('never exposes secrets, certificates, token hashes, or full identifiers in proof', async () => {
    const target = new FakeTarget();
    const secretValues = [
      'tenant-private-name',
      'client-private-id',
      'token-hash-private',
      'certificate-private',
      'private-key-private',
    ];
    const proof = await migrateDeviceIdentity({
      mode: 'apply',
      source: new FakeSource({
        service_clients: [
          {
            tenantId: secretValues[0],
            clientId: secretValues[1],
            displayName: 'integration',
            adminStatus: 'active',
          },
        ],
        service_client_bootstrap_tokens: [
          {
            tenantId: secretValues[0],
            clientId: secretValues[1],
            tokenHash: secretValues[2],
            expiresAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        service_client_certificate_authorities: [
          {
            tenantId: secretValues[0],
            certPem: secretValues[3],
            keyPem: secretValues[4],
          },
        ],
      }),
      target,
    });

    const serialized = JSON.stringify(proof);
    for (const secret of secretValues) assert.equal(serialized.includes(secret), false);
  });
});

function sameIdentity(left: MigrationRecord, right: MigrationRecord) {
  if (left.tenantId !== right.tenantId || left.table !== right.table) return false;
  const keys = [
    'deviceId',
    'clientId',
    'domain',
    'serial',
    'subjectKind',
    'subjectId',
    'tokenHash',
  ];
  return keys.every((key) => left.values[key] === right.values[key]);
}
