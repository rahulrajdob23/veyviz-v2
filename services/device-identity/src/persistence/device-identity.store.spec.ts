/* eslint-disable @typescript-eslint/no-explicit-any -- Test doubles deliberately accept malformed persisted and transport payloads. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  certificateExpiryTime,
  DeviceIdentityStore,
  sanitizeRuntimeProjectionFailure,
} from './device-identity.store';

test('topology binding compare/save atomically advances the HTTPS epoch and schedules projection without touching job assignment', async () => {
  const current = { tenantId: 'tenant-a', clientId: 'ai-1', topologySyncAssociationVersion: 12,
    aiWorkerAssignment: { associationVersion: 2 }, adminStatus: 'active', requestedPurposes: ['topology_sync', 'ai_jobs'] };
  const f = assignmentStoreFixture(current);
  const binding = { connectorDeviceId: 'device-1', connectorAgentId: 'agent-1', cameraRefs: ['camera-1'] };
  const saved = await f.store.saveTopologySyncBinding('tenant-a', 'ai-1', { updatedBy: 'admin-a' }, 12, binding);
  assert.equal(saved.topologySyncAssociationVersion, 13);
  const write = f.statements.find((statement) => statement.sql.startsWith('update device_identity_service_clients'));
  assert.ok(write);
  assert.deepEqual(JSON.parse(String(write.values[2])).aiWorkerAssignment, current.aiWorkerAssignment);
  assert.ok(f.statements.some((s) => s.values.includes('device_identity.topology_sync_binding_changed.v1')));
  const stale = assignmentStoreFixture(current);
  await assert.rejects(stale.store.saveTopologySyncBinding('tenant-a', 'ai-1', {}, 11, binding), /changed/);
  assert.equal(stale.committed(), false);
  assert.equal(stale.statements.length, 1);
});

test('connector mapping and certificate revocation invalidate only tenant-scoped topology binding epochs in their transaction', async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const bound = { tenantId: 'tenant-a', clientId: 'sync-a', topologySyncAssociationVersion: 12,
    topologySyncBinding: { connectorDeviceId: 'device-a', connectorAgentId: 'agent-a', cameraRefs: ['camera-a'] } };
  const db: any = { transaction: async (work: any) => work({ query: async (sql: string, values: unknown[] = []) => {
    statements.push({ sql, values });
    if (sql.includes('select document from device_identity_service_clients')) return { rows: [{ document: bound }] };
    if (sql.includes('select serial')) return { rows: [{ serial: 'cert-a', document: { deviceId: 'device-a' } }] };
    if (sql.includes('select document from device_identity_devices')) return { rows: [{ document: { tenantId: 'tenant-a', deviceId: 'device-a', cameras: [] } }] };
    return { rows: [], rowCount: 1 };
  } }) };
  const store = new DeviceIdentityStore(db);
  await store.upsertDeviceAndScheduleRuntimeProjection('tenant-a', 'device-a', {
    cameras: [{ cameraId: 'camera-a', agentId: 'agent-a' }],
  }, 'mappings-changed');
  await store.revokeActiveCertificate({ tenantId: 'tenant-a', kind: 'device', subjectId: 'device-a', actorId: 'admin-a', reason: 'revoked' });
  const advances = statements.filter((s) => s.sql.startsWith('update device_identity_service_clients'));
  assert.equal(advances.length, 2);
  for (const advance of advances) {
    assert.deepEqual(advance.values.slice(0, 2), ['tenant-a', 'sync-a']);
    assert.equal(JSON.parse(String(advance.values[2])).topologySyncAssociationVersion, 13);
  }
  for (const read of statements.filter((s) => s.sql.includes("$2 = 'device'"))) {
    assert.deepEqual(read.values, ['tenant-a', 'device', 'device-a']);
    assert.match(read.sql, /tenant_id = \$1/);
    assert.match(read.sql, /for update/);
  }
});

test('device and certificate mutations acquire their resource locks before topology client locks', async () => {
  const certificate = { tenantId: 'tenant-a', kind: 'device' as const, subjectId: 'device-a',
    serial: 'cert-a', document: { deviceId: 'device-a' } };
  const mutations: Array<[string, (store: DeviceIdentityStore) => Promise<unknown>]> = [
    ['mapping', (store) => store.upsertDeviceAndScheduleRuntimeProjection('tenant-a', 'device-a',
      { cameras: [{ cameraId: 'camera-a', agentId: 'agent-a' }] }, 'mappings-changed')],
    ['issue', (store) => store.insertCertificate(certificate)],
    ['rotate', (store) => store.revokeActiveAndInsertCertificate({ ...certificate, actorId: 'admin-a', reason: 'rotated' })],
    ['revoke', (store) => store.revokeActiveCertificate({ tenantId: 'tenant-a', kind: 'device',
      subjectId: 'device-a', actorId: 'admin-a', reason: 'revoked' })],
    ['delete', (store) => store.deleteDevice('tenant-a', 'device-a')],
  ];
  for (const [name, mutate] of mutations) {
    const sqlCalls: string[] = [];
    const store = new DeviceIdentityStore({ transaction: async (work: any) => work({
      query: async (sql: string) => {
        sqlCalls.push(sql);
        if (sql.includes('select document from device_identity_service_clients'))
          return { rows: [{ document: { tenantId: 'tenant-a', clientId: 'sync-a', topologySyncAssociationVersion: 12 } }] };
        if (sql.includes('select serial')) return { rows: [{ serial: 'cert-a', document: certificate.document }] };
        if (sql.includes('select document from device_identity_devices'))
          return { rows: [{ document: { tenantId: 'tenant-a', deviceId: 'device-a', cameras: [] } }] };
        return { rows: [], rowCount: 1 };
      },
    }) } as never);
    await mutate(store);
    const clientLock = sqlCalls.findIndex((sql) => sql.includes('select document from device_identity_service_clients'));
    assert.ok(clientLock > 0, `${name}: resource mutation must precede the client lock`);
    const resourceCalls = sqlCalls.flatMap((sql, index) =>
      /device_identity_(devices|device_certificates|bootstrap_tokens|revocations)\b/.test(sql) ? [index] : []);
    assert.ok(resourceCalls.length > 0, `${name}: expected device/certificate resource operations`);
    assert.ok(resourceCalls.every((index) => index < clientLock), `${name}: never acquire a resource lock after client locks`);
    assert.ok(sqlCalls.findIndex((sql) => sql.includes('insert into device_identity_runtime_projection_outbox')) > clientLock,
      `${name}: projection must follow binding invalidation in the transaction`);
  }
});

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

test('bounds AI assignment candidate lookup to an exact tenant and capability request', async () => {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const store = new DeviceIdentityStore({
    query: async (sql: string, values: unknown[] = []) => {
      calls.push({ sql, values });
      return { rows: [{ client_id: 'ai-1' }] };
    },
  } as never);

  assert.deepEqual(
    await store.listAiAssignmentCandidateIdsForRequest({
      tenantId: 'tenant-a',
      cameraRef: 'camera-a',
      scopeKind: 'zone',
      scopeRef: 'zone-a',
      capability: 'face_search',
      kind: 'read_investigation',
    }),
    ['ai-1'],
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /tenant_id = \$1/);
  assert.match(calls[0].sql, /limit 65/);
  assert.deepEqual(calls[0].values, [
    'tenant-a',
    'camera-a',
    'zone-a',
    'face_search',
    'read_investigation',
  ]);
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

function assignmentStoreFixture(
  current: any = { tenantId: 'tenant-a', clientId: 'ai-1' },
  failure = '',
) {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  let committed = false;
  const db: any = {
    transaction: async (work: any) => {
      const result = await work({
        query: async (sql: string, values: unknown[] = []) => {
          statements.push({ sql, values });
          if (failure && sql.includes(failure)) throw new Error('write failed');
          return sql.includes('select document')
            ? { rows: current ? [{ document: current }] : [] }
            : { rows: [], rowCount: 1 };
        },
      });
      committed = true;
      return result;
    },
  };
  return { store: new DeviceIdentityStore(db), statements, committed: () => committed };
}
const pendingAssignment = {
  state: 'disabled',
  associationVersion: 1,
  sessionEpoch: 1,
  connectorDeviceId: 'device-1',
  connectorAgentId: 'agent-1',
  installationRef: 'install-1',
  cameraRefs: ['camera-1'],
  scopeRefs: ['scope-1'],
  requestedCapabilityVersions: { fixture_capability: '1' },
  kinds: ['observation_analysis'],
};
test('assignment compare/save, normalized audit and existing projection intent commit together', async () => {
  const f = assignmentStoreFixture();
  const saved: any = await f.store.saveServiceClientAssignment(
    'tenant-a',
    'ai-1',
    { displayName: 'Renamed' },
    0,
    pendingAssignment,
    'admin-1',
    false,
  );
  assert.equal(f.committed(), true);
  assert.equal(saved.aiWorkerAssignment.grant, undefined);
  assert.match(f.statements[0].sql, /for update/);
  assert.deepEqual(f.statements[0].values, ['tenant-a', 'ai-1']);
  const audit = f.statements.find((s) =>
    s.sql.includes('insert into device_identity_ai_assignment_audit'),
  )!;
  assert.deepEqual(audit.values.slice(0, 5), ['tenant-a', 'ai-1', 1, 'admin-1', 'disabled']);
  assert.equal(JSON.parse(String(audit.values[6])).connectorDeviceId, 'device-1');
  assert.equal(
    f.statements.filter((s) =>
      s.sql.includes('insert into device_identity_runtime_projection_outbox'),
    ).length,
    1,
  );
});
for (const failure of [
  'device_identity_ai_assignment_audit',
  'device_identity_runtime_projection_outbox',
]) {
  test(`assignment cannot commit if ${failure} write fails`, async () => {
    const f = assignmentStoreFixture(undefined, failure);
    await assert.rejects(
      f.store.saveServiceClientAssignment(
        'tenant-a',
        'ai-1',
        {},
        0,
        pendingAssignment,
        'admin-1',
        false,
      ),
    );
    assert.equal(f.committed(), false);
  });
}
test('stale assignment version refuses all writes after locking current row', async () => {
  const f = assignmentStoreFixture({ aiWorkerAssignment: { associationVersion: 2 } });
  await assert.rejects(
    f.store.saveServiceClientAssignment(
      'tenant-a',
      'ai-1',
      {},
      0,
      pendingAssignment,
      'admin-1',
      false,
    ),
    (e: any) => e.getStatus() === 409,
  );
  assert.equal(f.statements.length, 1);
  assert.equal(f.committed(), false);
});
test('new registration with assignment uses one insert transaction and retains no client secret in audit', async () => {
  const f = assignmentStoreFixture(null);
  await f.store.saveServiceClientAssignment(
    'tenant-a',
    'ai-1',
    { displayName: 'AI', privateKey: 'not permitted by owner' },
    0,
    pendingAssignment,
    'admin-1',
    true,
  );
  assert.equal(
    f.statements.filter((s) => s.sql.includes('insert into device_identity_service_clients'))
      .length,
    1,
  );
  const audit = f.statements.find((s) =>
    s.sql.includes('insert into device_identity_ai_assignment_audit'),
  )!;
  assert.doesNotMatch(JSON.stringify(audit.values), /privateKey|not permitted|displayName/);
});
test('certificate issuance durably requests ACL projection in the same transaction', async () => {
  const f = assignmentStoreFixture();
  await f.store.insertCertificate({
    tenantId: 'tenant-a',
    kind: 'service_client',
    subjectId: 'ai-1',
    serial: 'serial-1',
    document: {},
  });
  assert.equal(f.committed(), true);
  assert.ok(
    f.statements.some((s) => s.sql.includes('device_identity_service_client_certificates')),
  );
  assert.ok(f.statements.some((s) => s.values.includes('device_identity.certificate_issued.v1')));
});

test('purpose and status changes atomically merge into current document and schedule grant invalidation', async () => {
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  let transactions = 0;
  const db: any = {
    query: async () => ({
      rows: [
        {
          document: {
            tenantId: 'tenant-a',
            clientId: 'ai-1',
            aiWorkerAssignment: { state: 'active' },
            adminStatus: 'active',
            requestedPurposes: ['topology_sync'],
            topologySyncAssociationVersion: 3,
          },
        },
      ],
    }),
    transaction: async (work: any) => {
      transactions++;
      return work({
        query: async (sql: string, values: unknown[]) => {
          calls.push({ sql, values });
          const document = sql.startsWith('select')
            ? {
                tenantId: 'tenant-a',
                clientId: 'ai-1',
                adminStatus: 'active',
                requestedPurposes: ['topology_sync'],
                topologySyncAssociationVersion: 3,
              }
            : {
                tenantId: 'tenant-a',
                clientId: 'ai-1',
                adminStatus: 'bootstrap_blocked',
                topologySyncAssociationVersion: 4,
              };
          return {
            rows: [{ document }],
          };
        },
      });
    },
  };
  await new DeviceIdentityStore(db).updateServiceClient('tenant-a', 'ai-1', {
    adminStatus: 'bootstrap_blocked',
  });
  assert.equal(transactions, 1);
  const update = calls.find((call) => call.sql.includes('document = document ||'));
  assert.ok(update);
  assert.equal(JSON.parse(String(update.values[2])).aiWorkerAssignment, undefined);
  assert.equal(JSON.parse(String(update.values[2])).topologySyncAssociationVersion, 4);
  assert.ok(
    calls.some((call) => call.values.includes('device_identity.service_client_access_changed.v1')),
  );
});

test('unrelated service-client edits preserve the topology sync association version', async () => {
  const updatePatches: Record<string, unknown>[] = [];
  const current = {
    tenantId: 'tenant-a',
    clientId: 'sync-1',
    displayName: 'Before',
    adminStatus: 'active',
    requestedPurposes: ['topology_sync'],
    topologySyncAssociationVersion: 9,
  };
  const db: any = {
    query: async () => ({ rows: [{ document: current }] }),
    transaction: async (work: any) =>
      work({
        query: async (sql: string, values: unknown[]) => {
          if (sql.startsWith('select')) return { rows: [{ document: current }] };
          if (sql.includes('runtime_projection_outbox')) return { rows: [] };
          updatePatches.push(JSON.parse(String(values[2])));
          return { rows: [{ document: { ...current, ...updatePatches[0] } }] };
        },
      }),
  };

  await new DeviceIdentityStore(db).updateServiceClient('tenant-a', 'sync-1', {
    displayName: 'After',
    requestedPurposes: ['topology_sync'],
  });

  assert.equal(updatePatches[0].topologySyncAssociationVersion, 9);
});

test('topology sync capability changes advance the owner version under the row lock', async () => {
  const updatePatches: Record<string, unknown>[] = [];
  const current = {
    tenantId: 'tenant-a',
    clientId: 'sync-1',
    adminStatus: 'active',
    requestedPurposes: ['ai_rule_measurements_ingest'],
    topologySyncAssociationVersion: 9,
  };
  const db: any = {
    query: async () => ({ rows: [{ document: current }] }),
    transaction: async (work: any) =>
      work({
        query: async (sql: string, values: unknown[]) => {
          if (sql.startsWith('select')) return { rows: [{ document: current }] };
          if (sql.includes('runtime_projection_outbox')) return { rows: [] };
          updatePatches.push(JSON.parse(String(values[2])));
          return { rows: [{ document: { ...current, ...updatePatches[0] } }] };
        },
      }),
  };

  await new DeviceIdentityStore(db).updateServiceClient('tenant-a', 'sync-1', {
    requestedPurposes: ['ai_rule_measurements_ingest', 'topology_sync'],
  });

  assert.equal(updatePatches[0].topologySyncAssociationVersion, 10);
});

test('assignment updates that also change sync access advance the same owner version', async () => {
  const current = {
    tenantId: 'tenant-a',
    clientId: 'ai-1',
    adminStatus: 'active',
    requestedPurposes: ['ai_jobs'],
    topologySyncAssociationVersion: 2,
  };
  const f = assignmentStoreFixture(current);
  await f.store.saveServiceClientAssignment(
    'tenant-a',
    'ai-1',
    { requestedPurposes: ['ai_jobs', 'topology_sync'] },
    0,
    pendingAssignment,
    'admin-1',
    false,
  );
  const update = f.statements.find((s) =>
    s.sql.includes('update device_identity_service_clients'),
  )!;
  const saved = JSON.parse(String(update.values[2]));
  assert.equal(saved.topologySyncAssociationVersion, 3);
});
test('failed grant invalidation cannot acknowledge a purpose change', async () => {
  let committed = false;
  const db: any = {
    query: async () => ({ rows: [{ document: { tenantId: 'tenant-a', clientId: 'ai-1' } }] }),
    transaction: async (work: any) => {
      await work({
        query: async (sql: string) => {
          if (sql.includes('runtime_projection_outbox')) throw new Error('outbox failed');
          return { rows: [{ document: {} }] };
        },
      });
      committed = true;
    },
  };
  await assert.rejects(
    new DeviceIdentityStore(db).updateServiceClient('tenant-a', 'ai-1', { requestedPurposes: [] }),
  );
  assert.equal(committed, false);
});

test('periodic expiry queues only enabled-assignment tenant pages with a bounded limit and cursor', async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const store = new DeviceIdentityStore({
    query: async (sql: string, values: unknown[]) => {
      statements.push({ sql, values });
      return sql.includes('select distinct tenant_id')
        ? {
            rows: Array.from({ length: 201 }, (_, i) => ({
              tenant_id: `tenant-${String(i + 201).padStart(3, '0')}`,
            })),
          }
        : { rows: [] };
    },
  } as never);
  const page = await store.enqueueAiAssignmentRuntimeProjectionPage('tenant-200', 999999);
  assert.deepEqual(statements[0].values, ['tenant-200', 201]);
  assert.match(
    statements[0].sql,
    /document->'aiWorkerAssignment'->'grant'->'association'->>'enabled' = 'true'/,
  );
  assert.match(statements[0].sql, /tenant_id > \$1/);
  assert.equal(statements.length, 201);
  assert.equal(page.hasMore, true);
  assert.equal(page.lastTenantId, 'tenant-400');
  assert.equal(
    statements.some((s) => s.values[0] === 'tenant-401'),
    false,
  );
});
test('periodic expiry with no enabled assignments writes no tenant projection', async () => {
  const calls: string[] = [];
  const store = new DeviceIdentityStore({
    query: async (sql: string) => {
      calls.push(sql);
      return { rows: [] };
    },
  } as never);
  assert.deepEqual(await store.enqueueAiAssignmentRuntimeProjectionPage(null), {
    hasMore: false,
    lastTenantId: null,
  });
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0], /device_identity_devices/);
});
