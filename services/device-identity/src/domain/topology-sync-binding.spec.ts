import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeviceIdentityAuthorityService } from './device-identity-authority.service';
import type { JsonRecord } from '../persistence/device-identity.store';

function fixture() {
  let row: JsonRecord = { tenantId: 'tenant-a', clientId: 'sync-a', adminStatus: 'active',
    requestedPurposes: ['topology_sync'], topologySyncAssociationVersion: 12 };
  const device: JsonRecord = { tenantId: 'tenant-a', deviceId: 'device-a', status: 'active', mqttIdentityEnabled: true,
    cameras: [{ cameraId: 'camera-a', agentId: 'agent-a', siteId: 'site-a' }] };
  const cert: JsonRecord = { tenantId: 'tenant-a', clientId: 'sync-a',
    validFrom: new Date(Date.now() - 60000).toISOString(), validTo: new Date(Date.now() + 60000).toISOString() };
  const deviceCert: JsonRecord = { ...cert, clientId: undefined, deviceId: 'device-a' };
  const writes: unknown[][] = [];
  const store = {
    requireServiceClient: async () => row,
    getDevice: async () => device,
    getActiveCertificate: async (_tenant: string, kind: string) => kind === 'device' ? deviceCert : cert,
    listCertificates: async () => [],
    saveTopologySyncBinding: async (...args: unknown[]) => {
      writes.push(args);
      row = { ...row, ...(args[2] as JsonRecord), topologySyncBinding: args[4], topologySyncAssociationVersion: Number(args[3]) + 1 };
    },
  };
  const topologyReads: unknown[][] = [];
  const topology = { validateMappings: async (...args: unknown[]) => {
    topologyReads.push(args); return { valid: true };
  } };
  const service = new DeviceIdentityAuthorityService(store as never, {} as never, topology as never,
    { isWatchlistSyncEnabled: async () => false } as never, {} as never);
  const change = { action: 'enable', expectedAssociationVersion: 12,
    connectorDeviceId: 'device-a', connectorAgentId: 'agent-a', cameraRefs: ['camera-a'] };
  return { service, device, cert, deviceCert, change, writes, topologyReads };
}

function association(data: JsonRecord) {
  const value = data.topologySyncAssociation;
  assert.ok(value && typeof value === 'object');
  return value as JsonRecord;
}

test('maintained topology binding uses current owner mapping without capability enrollment and returns the HTTPS epoch', async () => {
  const f = fixture();
  const result = await f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: f.change }, 'admin-a');
  assert.deepEqual(result.data.topologySyncAssociation, { tenantId: 'tenant-a', serviceClientId: 'sync-a',
    connectorAgentId: 'agent-a', associationVersion: 13, enabled: true });
  assert.equal(f.writes.length, 1);
  assert.deepEqual(f.topologyReads[0], ['tenant-a', ['agent-a'], [{ cameraId: 'camera-a', agentId: 'agent-a', siteId: 'site-a' }]]);
  f.deviceCert.revokedAt = new Date().toISOString();
  assert.equal((await f.service.serviceClientGet('tenant-a', 'sync-a')).data.topologySyncAssociation.enabled, false);
  await assert.rejects(f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: f.change }, 'admin-a'), /changed/);
  const unlinked = await f.service.serviceClientUpdate('tenant-a', 'sync-a', {
    topologySyncBinding: { action: 'unlink', expectedAssociationVersion: 13 },
  }, 'admin-a');
  assert.equal(association(unlinked.data).associationVersion, 14);
  assert.equal((unlinked.data as JsonRecord).topologySyncBinding, null);
});

test('binding write rejects wrong tenant/device/agent/camera, unavailable certificates, raw grant and combined assignment writes', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.device.tenantId = 'other'; },
    (f: ReturnType<typeof fixture>) => { f.change.connectorDeviceId = 'unknown'; },
    (f: ReturnType<typeof fixture>) => { f.change.connectorAgentId = 'wrong'; },
    (f: ReturnType<typeof fixture>) => { f.change.cameraRefs = ['unknown']; },
    (f: ReturnType<typeof fixture>) => { f.cert.revokedAt = new Date().toISOString(); },
    (f: ReturnType<typeof fixture>) => { f.deviceCert.validTo = new Date(Date.now() - 1000).toISOString(); },
  ]) {
    const f = fixture(); mutate(f);
    await assert.rejects(f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: f.change }, 'admin-a'), /unavailable/);
    assert.equal(f.writes.length, 0);
  }
  const f = fixture();
  await assert.rejects(f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: { ...f.change, grant: {} } }, 'admin-a'), /invalid/);
  await assert.rejects(f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: f.change, aiWorkerAssignment: {} }, 'admin-a'), /separately/);
  assert.equal(f.writes.length, 0);
});

test('transport switching retains MQTT binding and advances the epoch without admitting MQTT in webhook mode', async () => {
  const f = fixture();
  await f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: f.change }, 'admin-a');
  const webhook = await f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: {
    action: 'select-transport', transport: 'webhook', expectedAssociationVersion: 13,
  } }, 'admin-a');
  assert.equal(webhook.data.topologySyncTransport, 'webhook');
  assert.equal(association(webhook.data).enabled, false);
  assert.deepEqual((webhook.data as JsonRecord).topologySyncBinding, { connectorDeviceId: 'device-a', connectorAgentId: 'agent-a', cameraRefs: ['camera-a'] });
  const mqtt = await f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: {
    action: 'select-transport', transport: 'mqtt', expectedAssociationVersion: 14,
  } }, 'admin-a');
  assert.equal(mqtt.data.topologySyncTransport, 'mqtt');
  assert.equal(association(mqtt.data).enabled, true);
  assert.deepEqual((mqtt.data as JsonRecord).topologySyncBinding, (webhook.data as JsonRecord).topologySyncBinding);
  await assert.rejects(f.service.serviceClientUpdate('tenant-a', 'sync-a', { topologySyncBinding: {
    action: 'select-transport', transport: 'webhook', expectedAssociationVersion: 14,
  } }, 'admin-a'), /changed/);
});
