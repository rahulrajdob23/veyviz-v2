/* eslint-disable @typescript-eslint/no-explicit-any -- Test doubles deliberately accept malformed persisted and transport payloads. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { measurementWorkCanonical, type MeasurementWorkTransition } from '@veyviz/contracts/dist/ai-measurement-work-v1';
import { MeasurementWorkLifecycleAuthorityV2Schema } from '@veyviz/contracts/dist/measurement-work-lifecycle-v2';
import {
  certificateExpiryTime,
  DeviceIdentityStore,
  sanitizeRuntimeProjectionFailure,
} from './device-identity.store';

function workFixture(credential?: { client: Record<string, unknown>; connector: Record<string, unknown>; certificate: Record<string, unknown> }) {
  let document: any;
  const commands = new Map<string, any>(), members = new Map<string, string>();
  const statements: string[] = [], parameters: any[][] = [];
  const plans = new Map<string, any>(), planCommands = new Map<string, any>(), failure = { outbox: false };
  const query = async (sql: string, values: any[] = []) => {
    statements.push(sql); parameters.push(values);
    if (sql.startsWith('select document from device_identity_measurement_plan_commands')) return { rows: planCommands.has(values[0]+'/'+values[1]) ? [{document: planCommands.get(values[0]+'/'+values[1])}] : [] };
    if (credential && sql.startsWith('select document from device_identity_service_client_certificates ')) return { rows: [{ document: credential.certificate }] };
    if (credential && sql.startsWith('select document from device_identity_service_clients ')) return { rows: [{ document: credential.client }] };
    if (credential && sql.startsWith('select document from device_identity_devices ')) return { rows: [{ document: credential.connector }] };
    if (sql.startsWith('select document from device_identity_measurement_plan_control')) return { rows: plans.has(values[0]) ? [{document: plans.get(values[0])}] : [] };
    if (sql.startsWith('insert into device_identity_measurement_plan_control')) plans.set(values[0], JSON.parse(values[1]));
    if (sql.startsWith('update device_identity_measurement_plan_control')) plans.set(values[0], JSON.parse(values[1]));
    if (sql.startsWith('insert into device_identity_measurement_plan_commands')) planCommands.set(values[0]+'/'+values[1], JSON.parse(values[3]));
    if (sql.startsWith('select document from device_identity_measurement_work_commands')) return { rows: commands.has(values[1]) ? [{document: commands.get(values[1])}] : [] };
    if (sql.startsWith('select document from device_identity_measurement_work ')) return { rows: document ? [{document}] : [] };
    if (sql.startsWith('select assignment_id')) return { rows: values[2].some((id: string) => members.has(id)) ? [{assignment_id:'existing'}] : [] };
    if (sql.startsWith('insert into device_identity_measurement_work ')) document = JSON.parse(values[3]);
    if (sql.startsWith('insert into device_identity_measurement_work_members')) members.set(values[2], values[3]);
    if (sql.startsWith('insert into device_identity_measurement_work_commands')) commands.set(values[1], JSON.parse(values[2]));
    if (sql.startsWith('update device_identity_measurement_work ')) document = JSON.parse(values[3]);
    if (failure.outbox && sql.includes('insert into device_identity_runtime_projection_outbox')) throw new Error('injected plan outbox failure');
    return { rows: [], rowCount: 1 };
  };
  const db: any = { query, transaction: async (work: any) => {
    const before = structuredClone(document), oldCommands = new Map(commands), oldMembers = new Map(members),
      oldPlans = structuredClone(plans), oldPlanCommands = structuredClone(planCommands);
    try { return await work({ query }); }
    catch (error) {
      document = before;
      for (const [target, snapshot] of [[commands,oldCommands],[members,oldMembers],[plans,oldPlans],[planCommands,oldPlanCommands]] as Array<[Map<any,any>,Map<any,any>]>) {
        target.clear(); snapshot.forEach((v,k)=>target.set(k,v));
      }
      throw error;
    }
  } };
  const request: MeasurementWorkTransition = { tenantId:'tenant-a',registryId:'camera-a',assignmentId:'queue',measurementBindingIds:['queue'],
    commandId:'grant-a',action:'grant',expectedGeneration:0,holder:{publisherId:'worker-a',installationRef:'install-a',sessionEpoch:1,sourceInstanceId:'source-a',expiresAt:new Date(Date.now()+60_000).toISOString()} };
  const authority = {actorId:'admin-a',principalType:'user' as const,permissionId:'topology.service_identity.configure' as const,reason:'approved assignment',allowedRegistryIds:['camera-a'],measurementEntitled:true as const};
  return {store:new DeviceIdentityStore(db),request,authority,commands,members,statements,parameters,plans,planCommands,failure,document:()=>document};
}
function workAck(install: any) { const {expectedGeneration: _expectedGeneration,...data} = install; return {data}; }

test('camera assignment read filters current enabled membership before its bounded limit', async()=>{
  let statement='',parameters:unknown[]=[];
  const store=new DeviceIdentityStore({query:async(sql:string,values:unknown[])=>{statement=sql;parameters=values;return {rows:[]};}} as never);
  await store.listMeasurementWorkForCamera('tenant-a','camera-a',['active-binding']);
  assert.match(statement,/measurement_binding_id=any\(\$3::text\[\]\)/);
  assert.match(statement,/limit 257/);
  assert.ok(statement.indexOf('measurement_binding_id=any')<statement.indexOf('limit 257'));
  assert.deepEqual(parameters,['tenant-a','camera-a',['active-binding']]);
});

test('measurement work retains intent until exact full-bundle writer ACK; replay does not issue another generation', async () => {
  const f = workFixture();
  const receipt: any = await f.store.transitionMeasurementWork(f.request,f.authority);
  assert.equal(f.document().effective,null);
  assert.equal(f.document().pending,true);
  assert.deepEqual(await f.store.transitionMeasurementWork(f.request,f.authority),receipt);
  assert.equal(f.commands.size,1);
  const ack = {data:{authorityEventId:receipt.install.authorityEventId,payloadHash:receipt.install.payloadHash,fence:receipt.install.fence}};
  await assert.rejects(f.store.acknowledgeMeasurementWork(destinationAcks({data:{...ack.data,fence:{...ack.data.fence,measurementBindingIds:['other']}}})),/complete pending intent/);
  assert.equal(f.document().effective,null);
  await f.store.acknowledgeMeasurementWork(destinationAcks(ack));
  assert.equal(f.document().effective.workGeneration,1);
  assert.equal(f.document().effectiveAuthorityEventId,ack.data.authorityEventId);
  assert.equal(f.document().pending,false);
  assert.equal(measurementWorkCanonical(await f.store.transitionMeasurementWork(f.request,f.authority)),measurementWorkCanonical(receipt));
});

test('historical grant zero, stale generation, regrouping and premature expiry fail without losing audit', async () => {
  const f = workFixture(), receipt: any = await f.store.transitionMeasurementWork(f.request,f.authority);
  await f.store.acknowledgeMeasurementWork(destinationAcks(workAck(receipt.install)));
  const original = structuredClone(f.document());
  for (const request of [
    {...f.request,commandId:'again'},
    {...f.request,commandId:'take-stale',action:'takeover',expectedGeneration:2},
    {...f.request,commandId:'regroup',action:'takeover',expectedGeneration:1,measurementBindingIds:['other']},
    {...f.request,commandId:'early-expire',action:'expire',expectedGeneration:1,holder:undefined},
  ]) await assert.rejects(f.store.transitionMeasurementWork(request as MeasurementWorkTransition,f.authority));
  assert.deepEqual(f.document(),original);
  assert.equal(f.commands.size,1);
});

test('takeover/revoke advance retained generation; renew preserves generation with a new exact ACK', async () => {
  const f = workFixture(), grant: any = await f.store.transitionMeasurementWork(f.request,f.authority);
  await f.store.acknowledgeMeasurementWork(destinationAcks(workAck(grant.install)));
  const renewed: any = await f.store.transitionMeasurementWork({...f.request,commandId:'renew',action:'renew',expectedGeneration:1,
    holder:{...f.request.holder!,expiresAt:new Date(Date.now()+90_000).toISOString()}},f.authority);
  assert.equal(renewed.install.fence.workGeneration,1);
  assert.notEqual(renewed.install.authorityEventId,grant.install.authorityEventId);
  assert.equal(f.document().effectiveAuthorityEventId,grant.install.authorityEventId);
  await assert.rejects(f.store.transitionMeasurementWork({...f.request,commandId:'pending-take',action:'takeover',expectedGeneration:1},f.authority),/pending/);
  await f.store.acknowledgeMeasurementWork(destinationAcks(workAck(renewed.install)));
  const {measurementEntitled: _entitled,...actor} = f.authority;
  const revoked: any = await f.store.transitionMeasurementWork({...f.request,commandId:'revoke',action:'revoke',expectedGeneration:1,holder:undefined},
    MeasurementWorkLifecycleAuthorityV2Schema.parse({...actor,version:2,action:'revoke'}));
  assert.equal(revoked.install.fence.workGeneration,2);
  await f.store.acknowledgeMeasurementWork(destinationAcks(workAck(revoked.install)));
  await assert.rejects(f.store.transitionMeasurementWork({...f.request,commandId:'reset'},f.authority),/Historical/);
  const replacement: any = await f.store.transitionMeasurementWork({...f.request,commandId:'replacement',action:'takeover',expectedGeneration:2},f.authority);
  assert.equal(replacement.install.fence.workGeneration,3);
});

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
    false,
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

test('the same valid service-client token can be recovered while active but cannot be consumed after a block', async () => {
  let adminStatus = 'active';
  let used = false;
  let consumes = 0;
  const input = { kind: 'service_client' as const, subjectId: 'client-a', tokenHash: 'fixture-hash' };
  const query = async (sql: string, args: unknown[]) => {
    if (sql.startsWith('select tenant_id from device_identity_bootstrap_tokens')) {
      assert.deepEqual(args, ['service_client', 'client-a', 'fixture-hash', null]);
      assert.match(sql, /used_at is null and expires_at > statement_timestamp\(\)/);
      return { rows: used ? [] : [{ tenant_id: 'tenant-a' }] };
    }
    if (sql.startsWith('select document from device_identity_service_clients')) {
      assert.deepEqual(args, ['tenant-a', 'client-a']);
      assert.match(sql, /for update$/);
      return { rows: [{ document: { adminStatus } }] };
    }
    assert.match(sql, /update device_identity_bootstrap_tokens/);
    if (sql.includes('set used_at = null')) {
      assert.deepEqual(args, ['tenant-a', 'service_client', 'client-a', 'fixture-hash']);
      used = false;
      return { rows: [] };
    }
    assert.deepEqual(args, ['service_client', 'client-a', 'fixture-hash', 'tenant-a']);
    assert.match(sql, /used_at is null and expires_at > statement_timestamp\(\)/);
    used = true;
    consumes++;
    return { rows: [{ tenant_id: 'tenant-a' }] };
  };
  const store = new DeviceIdentityStore({ query, transaction: (work: any) => work({ query }) } as never);
  assert.equal(await store.consumeBootstrapTokenBySubject(input), 'tenant-a');
  assert.equal(await store.consumeBootstrapTokenBySubject(input), null);
  await store.restoreBootstrapToken({ ...input, tenantId: 'tenant-a' });
  adminStatus = 'bootstrap_blocked';
  await assert.rejects(store.consumeBootstrapTokenBySubject(input), /bootstrap issuance is blocked/);
  assert.equal(used, false);
  assert.equal(consumes, 1);
});

test('a block committed while bootstrap signs rolls back certificate insertion before projection', async () => {
  let adminStatus = 'active';
  let committed = false;
  let saved = false;
  let reachingRegistry!: () => void;
  const registryReached = new Promise<void>((resolve) => { reachingRegistry = resolve; });
  let unblockRegistry!: () => void;
  const registryUnlocked = new Promise<void>((resolve) => { unblockRegistry = resolve; });
  const store = new DeviceIdentityStore({ transaction: async (work: any) => {
    let inserted = false;
    await work({ query: async (sql: string, args: unknown[]) => {
      if (sql.startsWith('insert into device_identity_service_client_certificates')) {
        inserted = true;
        return { rows: [] };
      }
      assert.match(sql, /where tenant_id = \$1 and client_id = \$2 for update$/);
      assert.deepEqual(args, ['tenant-a', 'client-a']);
      assert.equal(inserted, true);
      reachingRegistry();
      await registryUnlocked;
      return { rows: [{ document: { adminStatus } }] };
    } });
    saved = inserted;
    committed = true;
  } } as never);
  const issue = store.insertCertificate({ tenantId: 'tenant-a', kind: 'service_client', subjectId: 'client-a',
    serial: 'fixture-serial', document: {} });
  const blocked = assert.rejects(issue, /bootstrap issuance is blocked/);
  await Promise.race([registryReached, issue.then(() => assert.fail('issuance committed before the registry read'))]);
  adminStatus = 'bootstrap_blocked';
  unblockRegistry();
  await blocked;
  assert.equal(saved, false);
  assert.equal(committed, false);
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

function planInstall(generation=1,state:'enabled'|'disabled'='enabled',tenantId='tenant-a') {
  const payload={version:1,authorityEventId:'plan-'+tenantId+'-'+generation,expectedGeneration:generation-1,
    fence:{tenantId,planGeneration:generation,state,sourceOperationId:'operation-'+generation,actorId:'admin',
      decision:{version:1,tenantId,planId:'synthetic-ai-plan',planRevision:1,entitlementRevision:1,
        status:state==='enabled'?'eligible':'ineligible',reason:state==='enabled'?'plan_includes_ai':'plan_excludes_ai'}}};
  return {...payload,payloadHash:createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex')};
}
function planStamp(install:any) { return {version:1,planGeneration:install.fence.planGeneration,authorityEventId:install.authorityEventId,payloadHash:install.payloadHash}; }
function activePlanAuthority(f:ReturnType<typeof workFixture>,install:ReturnType<typeof planInstall>,action:'grant'|'renew'|'takeover'='grant') {
  return MeasurementWorkLifecycleAuthorityV2Schema.parse({...f.authority,version:2,action,planDecision:install.fence.decision});
}
async function enablePlan(f:ReturnType<typeof workFixture>,generation=1) {
  const install=planInstall(generation);await f.store.acceptMeasurementPlanControl(install,async()=>install);
  await f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(install)));return install;
}

test('commercial intent requires exact trusted current Tenancy callback outside all PG locks',async()=>{
  const f=workFixture(),install=planInstall();
  await assert.rejects(f.store.acceptMeasurementPlanControl(install,undefined as never),/Tenancy/);
  await assert.rejects(f.store.acceptMeasurementPlanControl({...install,payloadHash:'0'.repeat(64)},async()=>install),/hash/);
  await assert.rejects(f.store.acceptMeasurementPlanControl(install,async()=>planInstall(2)),/current Tenancy/);
  await assert.rejects(f.store.acceptMeasurementPlanControl(install,async()=>{throw new Error('private owner connection');}),error=>{
    assert.match(String(error),/Tenancy/);assert.doesNotMatch(String(error),/private owner/);return true;
  });
  assert.equal(f.statements.length,0);
  const receipt=await f.store.acceptMeasurementPlanControl(install,async(tenantId,eventId)=>{
    assert.equal(f.statements.length,0);assert.equal(tenantId,'tenant-a');assert.equal(eventId,install.authorityEventId);return install;
  });
  assert.equal(receipt.result,'pending_writer_ack');
  assert.equal(f.plans.get('tenant-a').effective,null);
  assert.equal(f.plans.get('tenant-a').admissionBlocked,true);
  assert.deepEqual(await f.store.acceptMeasurementPlanControl(install,async()=>install),receipt);
  assert.equal(f.planCommands.size,1);
});

test('commercial intent, immutable command and existing outbox roll back together',async()=>{
  const f=workFixture(),install=planInstall();f.failure.outbox=true;
  await assert.rejects(f.store.acceptMeasurementPlanControl(install,async()=>install),/injected plan outbox failure/);
  assert.equal(f.plans.size,0);assert.equal(f.planCommands.size,0);
  f.failure.outbox=false;
  await f.store.acceptMeasurementPlanControl(install,async()=>install);
  assert.equal(f.plans.size,1);assert.equal(f.planCommands.size,1);
});

test('exact enabled tenant ACK still requires the full V2 bundle stamp/hash/ACK',async()=>{
  const f=workFixture(),install=planInstall();
  await f.store.acceptMeasurementPlanControl(install,async()=>install);
  await assert.rejects(f.store.acknowledgeMeasurementPlanControl(destinationAcks({data:{...workAck(install).data,payloadHash:'0'.repeat(64)}})),/complete pending commercial/);
  await assert.rejects(f.store.currentMeasurementCommercialAuthority('tenant-a'),/held/);
  await f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(install)));
  assert.deepEqual(await f.store.currentMeasurementCommercialAuthority('tenant-a'),planStamp(install));
  assert.equal(f.document(),undefined);
  await assert.rejects(f.store.transitionMeasurementWork(f.request,f.authority));
  const receipt:any=await f.store.transitionMeasurementWork(f.request,activePlanAuthority(f,install),undefined,planStamp(install));
  assert.equal(receipt.install.version,2);assert.equal(f.document().effective,null);
  const {payloadHash,...payload}=receipt.install;
  assert.equal(payloadHash,createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex'));
  await assert.rejects(f.store.acknowledgeMeasurementWork(destinationAcks({data:{...workAck(receipt.install).data,commercialAuthority:{...planStamp(install),payloadHash:'0'.repeat(64)}}})),/complete pending intent/);
  await f.store.acknowledgeMeasurementWork(destinationAcks(workAck(receipt.install)));
  assert.equal(f.document().effective.workGeneration,1);
});

test('disable parks original pending bundle debt and refuses late active ACK without guessing writer state',async()=>{
  const f=workFixture(),enabled=await enablePlan(f);
  const work:any=await f.store.transitionMeasurementWork(f.request,activePlanAuthority(f,enabled),undefined,planStamp(enabled));
  const before=structuredClone(f.document()),off=planInstall(2,'disabled');
  await f.store.acceptMeasurementPlanControl(off,async()=>off);
  await assert.rejects(f.store.assertMeasurementWorkInstallAdmissible(work.install),/held/);
  await assert.rejects(f.store.acknowledgeMeasurementWork(destinationAcks(workAck(work.install))),/held/);
  assert.deepEqual(f.document(),before);
  await f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(off)));
  await assert.rejects(f.store.transitionMeasurementWork({...f.request,commandId:'later'},f.authority,undefined,planStamp(enabled)),/held/);
  assert.deepEqual(f.document(),before);
  assert.equal(f.commands.size,1);
});

test('withdrawal during pending enable preserves the in-flight envelope and permanently holds admission until exact closure ACK',async()=>{
  const f=workFixture(),enabled=planInstall(),off=planInstall(2,'disabled');
  await f.store.acceptMeasurementPlanControl(enabled,async()=>enabled);
  const parked=await f.store.acceptMeasurementPlanControl(off,async()=>off);
  assert.equal(parked.result,'parked_pending_control_ack');
  assert.deepEqual(f.plans.get('tenant-a').install,enabled);
  assert.deepEqual(f.plans.get('tenant-a').parkedWithdrawal,off);
  await assert.rejects(f.store.currentMeasurementCommercialAuthority('tenant-a'),/held/);
  await f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(enabled)));
  assert.deepEqual(f.plans.get('tenant-a').install,off);
  assert.equal(f.plans.get('tenant-a').pending,true);
  assert.equal(f.plans.get('tenant-a').admissionBlocked,true);
  await assert.rejects(f.store.transitionMeasurementWork(f.request,f.authority,undefined,planStamp(enabled)),/held/);
  await assert.rejects(f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(enabled))),/complete pending commercial/);
  await f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(off)));
  assert.equal(f.plans.get('tenant-a').effective.state,'disabled');
  assert.equal(f.planCommands.size,2);
});

test('re-enable retains commercial generations and requires takeover rather than renewal of a former bundle stamp',async()=>{
  const f=workFixture(),enabled=await enablePlan(f);
  const work:any=await f.store.transitionMeasurementWork(f.request,activePlanAuthority(f,enabled),undefined,planStamp(enabled));
  await f.store.acknowledgeMeasurementWork(destinationAcks(workAck(work.install)));
  const off=planInstall(2,'disabled');await f.store.acceptMeasurementPlanControl(off,async()=>off);await f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(off)));
  const again=await enablePlan(f,3);
  await assert.rejects(f.store.acknowledgeMeasurementWork(destinationAcks(workAck(work.install))),/current commercial authority/);
  await assert.rejects(f.store.transitionMeasurementWork({...f.request,commandId:'renew-after-reenable',action:'renew',expectedGeneration:1,
    holder:{...f.request.holder!,expiresAt:new Date(Date.now()+120_000).toISOString()}},activePlanAuthority(f,again,'renew'),undefined,planStamp(again)),/new bundle work generation/);
  const taken:any=await f.store.transitionMeasurementWork({...f.request,commandId:'take-after-reenable',action:'takeover',expectedGeneration:1},activePlanAuthority(f,again,'takeover'),undefined,planStamp(again));
  assert.equal(taken.install.fence.workGeneration,2);
  await f.store.acknowledgeMeasurementWork(destinationAcks(workAck(taken.install)));
  assert.equal(f.document().effective.workGeneration,2);
});

test('tenant plan locks always precede camera locks and commercial authority never crosses tenants',async()=>{
  const f=workFixture(),enabled=await enablePlan(f);
  f.statements.length=0;f.parameters.length=0;
  await f.store.transitionMeasurementWork(f.request,activePlanAuthority(f,enabled),undefined,planStamp(enabled));
  const locks=f.statements.map((sql,i)=>({sql,values:f.parameters[i]})).filter(row=>row.sql.includes('pg_advisory_xact_lock'));
  assert.deepEqual(locks.map(x=>x.values[0]),[measurementWorkCanonical(['measurement-plan','tenant-a']),measurementWorkCanonical(['tenant-a','camera-a'])]);
  const other=planInstall(1,'enabled','tenant-b');
  await f.store.acceptMeasurementPlanControl(other,async()=>other);await f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(other)));
  assert.notDeepEqual(await f.store.currentMeasurementCommercialAuthority('tenant-a'),await f.store.currentMeasurementCommercialAuthority('tenant-b'));
  await assert.rejects(f.store.acceptMeasurementPlanControl(planInstall(2,'disabled','tenant-a'),async()=>planInstall(2,'disabled','tenant-b')),/current Tenancy/);
});

test('non-counting automatic work cannot inherit the counting commissioning exception', async () => {
  const credential = { client: { clientId: 'worker-a' }, connector: { deviceId: 'box-a' },
    certificate: { validTo: new Date(Date.now() + 180_000).toISOString() } };
  const f = workFixture(credential);
  const authority = { version: 1 as const, principalType: 'device_identity_reconciler' as const, publisherId: 'worker-a',
    action: 'grant' as const, calibrationVersion: 2, projectionSeq: 3, requiresCommissioningScope: true as const };
  await assert.rejects(f.store.transitionMeasurementWork(f.request, authority, credential), /has not been installed/);
  assert.equal(f.commands.size, 0);
  const initial = planInstall();
  const decision = { ...initial.fence.decision, reason: 'commissioning_grant', commissioning: {
    tenantId: 'tenant-a', grantId: 'temporary-grant', issuerRef: 'admin', clientId: 'worker-a', mode: 'synthetic',
    issuedAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: credential.certificate.validTo,
    expectedPlanId: initial.fence.decision.planId, expectedPlanRevision: initial.fence.decision.planRevision,
    expectedEntitlementRevision: initial.fence.decision.entitlementRevision,
    scopes: [{ registryId: 'camera-a', measurementBindingIds: ['approved-queue'] }],
  } };
  const { payloadHash: _previous, ...initialPayload } = initial;
  const payload = { ...initialPayload, fence: { ...initial.fence, decision } };
  const install = { ...payload, payloadHash: createHash('sha256').update(measurementWorkCanonical(payload)).digest('hex') };
  await f.store.acceptMeasurementPlanControl(install, async () => install);
  await f.store.acknowledgeMeasurementPlanControl(destinationAcks(workAck(install)));

  await assert.rejects(f.store.transitionMeasurementWork(f.request, authority, credential, planStamp(install)), /commissioning scope denied/);
  assert.equal(f.commands.size, 0);
  const receipt = await f.store.transitionMeasurementWork({ ...f.request, measurementBindingIds: ['approved-queue'] },
    authority, credential, planStamp(install));
  assert.ok(receipt.install && typeof receipt.install === 'object');
  assert.equal('admission' in receipt.install, false);
});

test('incomplete or foreign persisted commercial state cannot become an active stamp',async()=>{
  const f=workFixture();await enablePlan(f);const before=structuredClone(f.plans.get('tenant-a'));
  for(const patch of [{pending:undefined},{admissionBlocked:undefined},{effectiveAuthorityEventId:'foreign-event'},
    {effectivePayloadHash:'0'.repeat(64)},{effective:{...before.effective,tenantId:'tenant-b'}},
    {desired:{...before.desired,planGeneration:2}}]){
    f.plans.set('tenant-a',{...before,...patch});
    await assert.rejects(f.store.currentMeasurementCommercialAuthority('tenant-a'),/held/);
  }
});

function destinationAcks<T>(ack:T){return {analytics:ack,alerts:structuredClone(ack)};}
