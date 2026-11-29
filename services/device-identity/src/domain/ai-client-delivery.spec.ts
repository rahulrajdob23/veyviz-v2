import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiClientDeliveryTopic } from '@veyviz/contracts';
import { readAiClientMqttGrant } from './ai-client-delivery';

const peer = { tenantId: 'tenant-a', serviceClientId: 'ai-a', certificateFingerprint: 'a'.repeat(64) };
const now = Date.parse('2026-11-29T04:00:00Z');

function fixture() {
  const enabled = { topology: false, watchlist: true, forensics: false };
  const settings = { mode: 'mqtt', enabled };
  const client = {
    tenantId: peer.tenantId, clientId: peer.serviceClientId, adminStatus: 'active',
    requestedPurposes: ['watchlist_sync', 'topology_sync', 'ai_jobs'],
    aiDelivery: settings, aiDeliveryVersion: 4,
    topologySyncBinding: { connectorDeviceId: 'connector-a', connectorAgentId: 'agent-a', cameraRefs: ['camera-a'] },
  };
  const certificate = { tenantId: peer.tenantId, clientId: peer.serviceClientId, fingerprint: peer.certificateFingerprint,
    validFrom: '2026-11-28T00:00:00Z', validTo: '2026-11-30T00:00:00Z', revokedAt: undefined as string | undefined };
  const device = { tenantId: peer.tenantId, status: 'active', cameras: [{ cameraId: 'camera-a', agentId: 'agent-a' }] };
  const owners = {
    getServiceClient: async () => client,
    getActiveCertificate: async () => certificate,
    getDevice: async () => device,
  };
  const topology = { validateMappings: async (_tenant: string, agents: string[], cameras: Record<string, unknown>[],
    _unused: unknown, canonical: boolean) => {
    assert.deepEqual(agents, ['agent-a']);
    assert.deepEqual(cameras, [{ cameraId: 'camera-a', agentId: 'agent-a' }]);
    assert.equal(canonical, true);
    return { valid: true, canonicalCameraIds: ['registry-a'] };
  } };
  return { enabled, client, certificate, device,
    read: (identity: unknown = peer) => readAiClientMqttGrant(identity, owners, topology, async () => ['camera-a'], now) };
}

test('Watchlist and Forensics are independently routable with Topology off', async () => {
  const { enabled, read } = fixture();
  const first = await read();
  assert.deepEqual(first.routes.map(aiClientDeliveryTopic), ['tenants/tenant-a/ai-clients/ai-a/watchlist/directory/4']);
  enabled.watchlist = false;
  enabled.forensics = true;
  const next = await read();
  assert.equal(next.mqttClientId, first.mqttClientId);
  assert.deepEqual(next.routes.map(aiClientDeliveryTopic), ['tenants/tenant-a/ai-clients/ai-a/forensics/camera-a/4']);
});

test('publishes only a current mapped camera without requiring the connector certificate', async () => {
  const { enabled, device, read } = fixture();
  device.cameras.push({ cameraId: 'camera-a', agentId: 'agent-b' });
  enabled.watchlist = false;
  enabled.topology = true;
  assert.deepEqual((await read()).routes.map(aiClientDeliveryTopic), ['tenants/tenant-a/ai-clients/ai-a/topology/registry-a/4']);
  device.cameras[0].agentId = 'agent-b';
  await assert.rejects(read(), /Current AI MQTT grant required/);
});

test('rejects wrong tenant, disabled purpose, stale certificate, and live revocation on readback', async () => {
  const { certificate, client, read } = fixture();
  await assert.rejects(read({ ...peer, tenantId: 'tenant-b' }), /Current AI MQTT grant required/);
  await assert.rejects(read({ ...peer, certificateFingerprint: 'b'.repeat(64) }), /Current AI MQTT grant required/);
  await read();
  certificate.revokedAt = '2026-11-29T04:00:00Z';
  await assert.rejects(read(), /Current AI MQTT grant required/);
  certificate.revokedAt = undefined;
  client.requestedPurposes = [];
  await assert.rejects(read(), /Current AI MQTT grant required/);
});
