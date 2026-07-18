import assert from 'node:assert/strict';
import test from 'node:test';
import {
  certificateExpiryTime,
  DeviceIdentityStore,
  sanitizeRuntimeProjectionFailure,
} from './device-identity.store';

test('saves a device mapping and tenant runtime projection request in one transaction', async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  let transactions = 0;
  const db = {
    transaction: async (
      callback: (client: {
        query: (sql: string, values?: unknown[]) => Promise<unknown>;
      }) => Promise<unknown>,
    ) => {
      transactions += 1;
      return callback({
        query: async (sql: string, values: unknown[] = []) => {
          statements.push({ sql, values });
          if (sql.includes('select document')) return { rows: [] };
          return { rows: [], rowCount: 1 };
        },
      });
    },
  };
  const store = new DeviceIdentityStore(db as never);

  const document = await store.upsertDeviceAndScheduleRuntimeProjection(
    'tenant-a',
    'device-a',
    { cameras: [{ cameraId: 'cam-01', agentId: 'agent-a' }] },
    'device_identity.mappings_replaced.v1',
  );

  assert.equal(transactions, 1);
  assert.equal(document.tenantId, 'tenant-a');
  assert.equal(document.deviceId, 'device-a');
  assert.equal(
    statements.filter(({ sql }) => sql.includes('insert into device_identity_devices')).length,
    1,
  );
  const outbox = statements.find(({ sql }) =>
    sql.includes('insert into device_identity_runtime_projection_outbox'),
  );
  assert.ok(outbox);
  assert.equal(outbox.values[0], 'tenant-a');
  assert.equal(outbox.values[2], 'device_identity.mappings_replaced.v1');
});

test('deleting a device atomically schedules the same tenant ACL projection', async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    transaction: async (
      callback: (client: {
        query: (sql: string, values?: unknown[]) => Promise<unknown>;
      }) => Promise<unknown>,
    ) =>
      callback({
        query: async (sql: string, values: unknown[] = []) => {
          statements.push({ sql, values });
          return { rows: [], rowCount: 1 };
        },
      }),
  };
  const store = new DeviceIdentityStore(db as never);

  await store.deleteDevice('tenant-a', 'device-a');

  const outbox = statements.find(({ sql }) =>
    sql.includes('insert into device_identity_runtime_projection_outbox'),
  );
  assert.ok(outbox);
  assert.equal(outbox.values[0], 'tenant-a');
  assert.equal(outbox.values[2], 'device_identity.device_deleted.v1');
});

test('does not report a mapping save when durable projection scheduling fails', async () => {
  const db = {
    transaction: async (
      callback: (client: { query: (sql: string) => Promise<unknown> }) => Promise<unknown>,
    ) =>
      callback({
        query: async (sql: string) => {
          if (sql.includes('select document')) return { rows: [] };
          if (sql.includes('device_identity_runtime_projection_outbox')) {
            throw new Error('outbox unavailable');
          }
          return { rows: [], rowCount: 1 };
        },
      }),
  };
  const store = new DeviceIdentityStore(db as never);

  await assert.rejects(
    store.upsertDeviceAndScheduleRuntimeProjection(
      'tenant-a',
      'device-a',
      { cameras: [{ cameraId: 'cam-01', agentId: 'agent-a' }] },
      'device_identity.mappings_replaced.v1',
    ),
    /outbox unavailable/,
  );
});

test('startup reconciliation includes tenants whose final device was already deleted', async () => {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes('union')) return { rows: [{ tenant_id: 'tenant-with-delete' }] };
      return { rows: [], rowCount: 1 };
    },
  };
  const store = new DeviceIdentityStore(db as never);

  await store.enqueueRuntimeProjectionForAllTenants();

  assert.match(calls[0].sql, /device_identity_devices/);
  assert.match(calls[0].sql, /device_identity_runtime_projection_outbox/);
  assert.equal(calls[1].values[0], 'tenant-with-delete');
  assert.equal(calls[1].values[2], 'device_identity.startup_reconcile.v1');
});

test('claims only due tenant projection rows and records retry-safe failures', async () => {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const db = {
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      if (sql.includes('returning outbox.tenant_id')) {
        return {
          rows: [
            {
              tenant_id: 'tenant-a',
              event_id: 'event-a',
              action: 'device_identity.mappings_replaced.v1',
              attempts: 2,
            },
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  const store = new DeviceIdentityStore(db as never);

  const events = await store.claimRuntimeProjectionEvents(20, 30_000);
  await store.markRuntimeProjectionFailed(
    events[0],
    2_000,
    'authorization=raw-token https://runtime.example.test/path?X-Goog-Signature=raw',
  );

  assert.deepEqual(events, [
    {
      tenantId: 'tenant-a',
      eventId: 'event-a',
      action: 'device_identity.mappings_replaced.v1',
      attempts: 2,
    },
  ]);
  const failure = calls.at(-1);
  assert.equal(failure?.values[0], 'tenant-a');
  assert.equal(failure?.values[1], 'event-a');
  assert.equal(failure?.values[2], 2_000);
  assert.doesNotMatch(String(failure?.values[3]), /raw-token|X-Goog-Signature/);
});

test('runtime projection failure summaries redact credentials and signed query strings', () => {
  const result = sanitizeRuntimeProjectionFailure(
    'token=abc123 https://storage.example.test/object?X-Goog-Signature=signed-value',
  );
  assert.equal(result, 'token=[redacted] [redacted-url-query]');
});

test('active certificate accepts canonical validTo and migrated expiresAt', async () => {
  const now = Date.now();
  const documents = [
    {
      serial: 'expired-canonical',
      validTo: new Date(now - 60_000).toISOString(),
    },
    {
      serial: 'active-migrated',
      expiresAt: new Date(now + 60_000).toISOString(),
    },
  ];
  const db = {
    query: async () => ({
      rows: documents.map((document) => ({ document, revoked_at: null })),
    }),
  };
  const store = new DeviceIdentityStore(db as never);

  const active = await store.getActiveCertificate('tenant-a', 'device', 'device-a');

  assert.equal(active?.serial, 'active-migrated');
  assert.ok(certificateExpiryTime(documents[1]) > now);
});

test('active certificate rejects malformed or expired legacy expiry values', () => {
  assert.equal(certificateExpiryTime({ expiresAt: 'not-a-date' }), Number.NEGATIVE_INFINITY);
  assert.ok(certificateExpiryTime({ expiresAt: '2020-01-01T00:00:00.000Z' }) < Date.now());
});

test('revocation selects active migrated certificates using the same expiry fallback', async () => {
  let selectSql = '';
  const db = {
    transaction: async (
      callback: (client: { query: (...args: unknown[]) => Promise<unknown> }) => Promise<unknown>,
    ) =>
      callback({
        query: async (...args: unknown[]) => {
          const sql = String(args[0] ?? '');
          if (sql.includes('select serial')) {
            selectSql = sql;
            return {
              rows: [
                {
                  serial: 'active-migrated',
                  document: {
                    serial: 'active-migrated',
                    expiresAt: '2099-01-01T00:00:00.000Z',
                  },
                  revoked_at: null,
                },
              ],
            };
          }
          return { rows: [], rowCount: 1 };
        },
      }),
  };
  const store = new DeviceIdentityStore(db as never);

  await store.revokeActiveCertificate({
    tenantId: 'tenant-a',
    kind: 'device',
    subjectId: 'device-a',
    actorId: 'admin-a',
    reason: 'rotated',
  });

  assert.match(selectSql, /document->>'validTo'/);
  assert.match(selectSql, /document->>'expiresAt'/);
});
