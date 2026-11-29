import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { Pool } from 'pg';
import { DeviceIdentityStore } from './device-identity.store';

const uri = process.env.DEVICE_IDENTITY_D1_PG_TEST_URI;
test('measurement session serializes concurrent CAS and fences replay and certificate revocation', { skip: !uri, timeout: 60000 }, async () => {
  const url = new URL(uri!);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  assert.match(url.pathname, /^\/veyviz_d1_test_[a-f0-9]{32}$/);
  const schema = `d1_session_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: uri });
  let pool: Pool | undefined;
  try {
    await admin.query(`create schema ${schema}`);
    pool = new Pool({ connectionString: uri, options: `-c search_path=${schema}`, max: 4 });
    await pool.query(readFileSync(resolve(process.cwd(), 'migrations/001_device_identity_authority.sql'), 'utf8'));
    await pool.query(readFileSync(resolve(process.cwd(), 'migrations/003_measurement_work_assignments.sql'), 'utf8'));
    const db = { query: (sql: string, values: unknown[]) => pool!.query(sql, values), transaction: async (work: any) => {
      const c = await pool!.connect(); try { await c.query('begin'); const value = await work(c); await c.query('commit'); return value; }
      catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
    } };
    const store = new DeviceIdentityStore(db as never);
    const client = { tenantId: 't', clientId: 'c', adminStatus: 'active', requestedPurposes: ['ai_rule_measurements_ingest'], topologySyncAssociationVersion: 1,
      topologySyncBinding: { connectorDeviceId: 'd', connectorAgentId: 'a', cameraRefs: ['cam'] } };
    const connector = { tenantId: 't', deviceId: 'd', status: 'active', cameras: [{ cameraId: 'cam', agentId: 'a' }] };
    const certificate = { tenantId: 't', clientId: 'c', fingerprint: 'fp', validFrom: new Date(Date.now()-60000).toISOString(), validTo: new Date(Date.now()+60000).toISOString() };
    await pool.query('insert into device_identity_devices (tenant_id,device_id,document) values ($1,$2,$3)', ['t','d',connector]);
    await pool.query('insert into device_identity_service_clients (tenant_id,client_id,document) values ($1,$2,$3)', ['t','c',client]);
    await pool.query('insert into device_identity_service_client_certificates (tenant_id,client_id,serial,document) values ($1,$2,$3,$4)', ['t','c','serial',certificate]);
    const base = { tenantId:'t', clientId:'c', certificateFingerprint:'fp', sourceInstanceId:'source', expectedSessionEpoch:0, requestId:randomUUID(), client, connector, certificate };
    const concurrent = await Promise.all([store.saveMeasurementRuntimeSession(base), store.saveMeasurementRuntimeSession(base)]);
    assert.deepEqual(concurrent[0], concurrent[1]);
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...base, sourceInstanceId:'other' }), /reused/);
    await pool.query(`update device_identity_service_clients set document=jsonb_set(document,'{measurementRuntimeSession}',
      (document->'measurementRuntimeSession') - 'requestReceipts'::text) where tenant_id='t' and client_id='c'`);
    const auto = { ...base, expectedSessionEpoch: undefined, registryId: 'registry' };
    assert.deepEqual(await store.saveMeasurementRuntimeSession(auto), concurrent[0], 'legacy initial request still resumes');
    const [reconnectA, reconnectB] = [randomUUID(), randomUUID()].map(requestId => ({ ...auto, requestId }));
    assert.deepEqual(await Promise.all([store.saveMeasurementRuntimeSession(reconnectA), store.saveMeasurementRuntimeSession(reconnectB),
      store.saveMeasurementRuntimeSession(reconnectA)]), [concurrent[0], concurrent[0], concurrent[0]]);
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...reconnectA, registryId: 'other' }), /reused/);
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...reconnectA, sourceInstanceId: 'other' }), /reused/);
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...auto, sourceInstanceId: 'other', requestId: randomUUID() }), /epoch/);
    const current = await store.getServiceClient('t', 'c');
    const candidates = await Promise.allSettled([
      store.saveMeasurementRuntimeSession({ ...base, client:current!, requestId:randomUUID(), expectedSessionEpoch:1, sourceInstanceId:'other' }),
      store.saveMeasurementRuntimeSession({ ...base, client:current!, requestId:randomUUID(), expectedSessionEpoch:1, sourceInstanceId:'other' }),
    ]);
    assert.equal(candidates.filter(result => result.status === 'fulfilled').length, 1);
    const next = (candidates.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<any>).value;
    assert.equal(next.sessionEpoch, 2);
    assert.equal(next.installationRef, (concurrent[0] as any).installationRef);
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...base, client:(await store.getServiceClient('t','c'))!, requestId:randomUUID() }), /epoch/);
    const sameSource = await store.saveMeasurementRuntimeSession({ ...base, client:(await store.getServiceClient('t','c'))!, requestId:randomUUID(), expectedSessionEpoch:2, sourceInstanceId:'other' }) as any;
    assert.equal(sameSource.sessionEpoch, 3);
    const expiresAt = Date.now() + 5000;
    const rotated = { ...certificate, fingerprint: 'rotated', validTo: new Date(expiresAt).toISOString() };
    const certificateOwner = { tenantId:'t', kind:'service_client' as const, subjectId:'c' };
    await store.revokeActiveAndInsertCertificate({ ...certificateOwner, serial:'serial-rotated', document:rotated, actorId:'admin', reason:'rotated' });
    const rotate = { ...auto, client:(await store.getServiceClient('t','c'))!, certificate:rotated,
      certificateFingerprint:rotated.fingerprint, sourceInstanceId:'other', requestId:randomUUID() };
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...auto, client:rotate.client, sourceInstanceId:'other', requestId:randomUUID() }), /credential/);
    const rotatedReplies = await Promise.all([store.saveMeasurementRuntimeSession(rotate),
      store.saveMeasurementRuntimeSession({ ...rotate, requestId:randomUUID() })]);
    assert.deepEqual(rotatedReplies, [{ ...sameSource, sessionEpoch: 4 }, { ...sameSource, sessionEpoch: 4 }]);
    assert.equal(((await store.getServiceClient('t','c'))!.measurementRuntimeSession as Record<string,unknown>).recoveryFromEpoch, 3);

    await new Promise(resolve => setTimeout(resolve, Math.max(0, expiresAt - Date.now() + 15)));
    const reissued = { ...certificate, fingerprint: 'reissued', validTo: new Date(Date.now()+60_000).toISOString() };
    await store.insertCertificate({ ...certificateOwner, serial:'serial-reissued', document:reissued });
    const reissue = { ...rotate, certificate:reissued, certificateFingerprint:reissued.fingerprint,
      client:(await store.getServiceClient('t','c'))!, requestId:randomUUID() };
    assert.deepEqual(await store.saveMeasurementRuntimeSession(reissue), { ...sameSource, sessionEpoch: 5 });
    assert.equal(((await store.getServiceClient('t','c'))!.measurementRuntimeSession as Record<string,unknown>).recoveryFromEpoch, 3);
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...reissue, requestId:rotate.requestId }), /reused/);

    await store.revokeActiveCertificate({ ...certificateOwner, actorId:'admin', reason:'revoked' });
    const afterRevoke = { ...reissued, fingerprint:'new-after-revoke' };
    await store.insertCertificate({ ...certificateOwner, serial:'serial-after-revoke', document:afterRevoke });
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...reissue, requestId:randomUUID(),
      client:(await store.getServiceClient('t','c'))!, certificate:afterRevoke, certificateFingerprint:afterRevoke.fingerprint }), /epoch/);
  } finally { await pool?.end(); await admin.query(`drop schema ${schema} cascade`); await admin.end(); }
});
