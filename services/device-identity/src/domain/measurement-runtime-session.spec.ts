import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { MeasurementRuntimeWorkBody } from '@veyviz/contracts/dist/measurement-runtime-session-v1';
import { MeasurementRuntimeSession } from './measurement-runtime-session';

function fixture() {
  const client: any = { tenantId: 't', clientId: 'c', adminStatus: 'active', requestedPurposes: ['ai_rule_measurements_ingest'],
    topologySyncBinding: { connectorDeviceId: 'd', connectorAgentId: 'a', cameraRefs: ['camera'] } };
  const connector: any = { tenantId: 't', deviceId: 'd', status: 'active', cameras: [{ cameraId: 'camera', agentId: 'a' }] };
  const cert: any = { tenantId: 't', clientId: 'c', fingerprint: 'fingerprint', validFrom: new Date(Date.now()-60000).toISOString(), validTo: new Date(Date.now()+60000).toISOString() };
  const writes: unknown[] = [];
  const store = { getServiceClient: async () => client, getDevice: async () => connector, getActiveCertificate: async () => cert,
    saveMeasurementRuntimeSession: async (input: unknown) => { writes.push(input); return { installationRef: 'installation', sessionEpoch: 1, sourceInstanceId: 'source', state: 'active' }; } };
  const service = new MeasurementRuntimeSession(store as never, { validateMappings: async () => ({ valid: true }) } as never);
  const body = { contractVersion: 'measurement-runtime-session.v1', requestId: '8de6b5fa-b172-4c6a-a489-e6315f38e4d0', sourceInstanceId: 'source', expectedSessionEpoch: 0 };
  return { client, connector, cert, service, body, writes: () => writes.length, inputs: writes };
}

test('measurement-only client can commission from its bound connector', async () => {
  const f = fixture();
  assert.equal((await f.service.create('t', 'c', 'fingerprint', f.body)).data.sessionEpoch, 1);
  assert.equal(f.writes(), 1);
});

test('work resume uses the current owner epoch and checks the discovered camera before saving', async () => {
  const f = fixture();
  const request: MeasurementRuntimeWorkBody = { contractVersion: 'measurement-runtime-work.v1', registryId: 'registry',
    requestId: f.body.requestId, sourceInstanceId: f.body.sourceInstanceId };
  await assert.rejects(f.service.resumeForWork('t', 'c', 'fingerprint', request,
    { cameraRef: 'other', connectorAgentId: 'a' }));
  await assert.rejects(f.service.resumeForWork('t', 'c', 'other-fingerprint', request,
    { cameraRef: 'camera', connectorAgentId: 'a' }));
  assert.equal(f.writes(), 0);
  await f.service.resumeForWork('t', 'c', 'fingerprint', request, { cameraRef: 'camera', connectorAgentId: 'a' });
  assert.equal(f.writes(), 1);
  assert.equal((f.inputs[0] as Record<string, unknown>).registryId, request.registryId);
  assert.equal(Object.prototype.hasOwnProperty.call(f.inputs[0], 'expectedSessionEpoch'), false);
});

test('session refuses wrong scope, mapping, fingerprint and expired or revoked certificate', async () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => { f.client.requestedPurposes = ['ai_jobs']; },
    (f: ReturnType<typeof fixture>) => { f.connector.cameras[0].cameraId = 'other'; },
    (f: ReturnType<typeof fixture>) => { f.cert.fingerprint = 'other'; },
    (f: ReturnType<typeof fixture>) => { f.cert.validTo = new Date(Date.now()-1).toISOString(); },
    (f: ReturnType<typeof fixture>) => { f.cert.revokedAt = new Date().toISOString(); },
  ]) {
    const f = fixture(); change(f);
    await assert.rejects(f.service.create('t', 'c', 'fingerprint', f.body));
    assert.equal(f.writes(), 0);
  }
});
