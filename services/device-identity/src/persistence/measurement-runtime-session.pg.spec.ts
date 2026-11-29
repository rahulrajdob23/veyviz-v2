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
    const current = await store.getServiceClient('t', 'c');
    const candidates = await Promise.allSettled([
      store.saveMeasurementRuntimeSession({ ...base, client:current!, requestId:randomUUID(), expectedSessionEpoch:1, sourceInstanceId:'other' }),
      store.saveMeasurementRuntimeSession({ ...base, client:current!, requestId:randomUUID(), expectedSessionEpoch:1, sourceInstanceId:'other' }),
    ]);
    assert.equal(candidates.filter(result => result.status === 'fulfilled').length, 1);
    const next = (candidates.find(result => result.status === 'fulfilled') as PromiseFulfilledResult<any>).value;
    assert.equal(next.sessionEpoch, 2);
    assert.equal(next.installationRef, (concurrent[0] as any).installationRef);
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...base, client:(await store.getServiceClient('t','c'))! }), /epoch/);
    const sameSource = await store.saveMeasurementRuntimeSession({ ...base, client:(await store.getServiceClient('t','c'))!, requestId:randomUUID(), expectedSessionEpoch:2, sourceInstanceId:'other' }) as any;
    assert.equal(sameSource.sessionEpoch, 3);
    await pool.query('update device_identity_service_client_certificates set revoked_at=now() where tenant_id=$1', ['t']);
    await assert.rejects(store.saveMeasurementRuntimeSession({ ...base, client:(await store.getServiceClient('t','c'))!, requestId:randomUUID(), expectedSessionEpoch:3 }), /credential/);
  } finally { await pool?.end(); await admin.query(`drop schema ${schema} cascade`); await admin.end(); }
});
