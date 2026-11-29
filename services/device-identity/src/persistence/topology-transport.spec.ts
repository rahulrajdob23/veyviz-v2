import assert from 'node:assert/strict';
import test from 'node:test';
import { DeviceIdentityStore, type JsonRecord } from './device-identity.store';

function fixture() {
  const binding = { connectorDeviceId: 'box-a', connectorAgentId: 'agent-a', cameraRefs: ['camera-a'] };
  const row: JsonRecord = { tenantId: 'tenant-a', clientId: 'client-a', adminStatus: 'active',
    requestedPurposes: ['topology_sync'], topologySyncTransport: 'webhook', topologySyncAssociationVersion: 12, topologySyncBinding: binding };
  const webhook: JsonRecord = { webhookUrl: 'https://receiver.example/topology', signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
    subscribedEvents: ['topology.camera.upsert'], replayWindowSeconds: 300, enabled: true, updatedAt: '2026-01-01T00:00:00.000Z' };
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  const query = async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    if (sql.startsWith('select document from device_identity_service_clients')) return { rows: [{ document: row }] };
    if (sql.includes('select document from device_identity_integration_subscriptions')) return { rows: [{ document: webhook }] };
    if (sql.includes('jsonb_build_object($3::text, $4::jsonb)')) row[String(values[2])] = JSON.parse(String(values[3]));
    if (sql.includes('document - $4::text')) {
      const field = String(values[3]);
      if ((row[field] as JsonRecord)?.id === values[2]) delete row[field];
    }
    return { rows: [] };
  };
  const store = new DeviceIdentityStore({ query, transaction: async (work: (client: { query: typeof query }) => Promise<unknown>) => work({ query }) } as never);
  return { store, row, webhook, binding, calls };
}

test('an admitted webhook delivery fences transport switching until its own lease is released', async () => {
  const f = fixture();
  const lease = await f.store.acquireTopologyWebhookDelivery('tenant-a', 'client-a', String(f.webhook.updatedAt));
  assert.ok(lease);
  await assert.rejects(f.store.saveTopologySyncBinding('tenant-a', 'client-a', { topologySyncTransport: 'mqtt' }, 12, f.binding), /delivery is in progress/);
  await f.store.releaseTopologyWebhookDelivery('tenant-a', 'client-a', 'other-lease');
  await assert.rejects(f.store.saveTopologySyncBinding('tenant-a', 'client-a', { topologySyncTransport: 'mqtt' }, 12, f.binding), /delivery is in progress/);
  await f.store.releaseTopologyWebhookDelivery('tenant-a', 'client-a', lease.id);
  const saved = await f.store.saveTopologySyncBinding('tenant-a', 'client-a', { topologySyncTransport: 'mqtt' }, 12, f.binding);
  assert.equal(saved.topologySyncTransport, 'mqtt');
  const update = f.calls.find((x) => x.sql.includes("jsonb_build_object('enabled'"));
  assert.ok(update);
  assert.equal(update.values[2], false);
  assert.ok(Date.parse(String(update.values[3])) > Date.parse(String(f.webhook.updatedAt)));
  assert.ok(!update.sql.includes('webhookUrl'));
});

test('modern Watchlist webhook admission fences MQTT switch and keeps its destination draft', async () => {
  const f = fixture();
  f.row.requestedPurposes = ['watchlist_sync'];
  f.row.aiDelivery = { mode: 'webhook', enabled: { topology: false, watchlist: true, forensics: false } };
  f.row.aiDeliveryVersion = 2;
  const change = { mode: 'mqtt' as const, enabled: { topology: false, watchlist: true, forensics: false }, expectedVersion: 2 };
  const lease = await f.store.acquireTopologyWebhookDelivery('tenant-a', 'client-a', String(f.webhook.updatedAt), 'watchlist');
  assert.ok(lease);
  await assert.rejects(f.store.saveAiClientDelivery('tenant-a', 'client-a', change, 'admin-a'), /Watchlist webhook delivery is in progress/);
  await f.store.releaseTopologyWebhookDelivery('tenant-a', 'client-a', lease.id, 'watchlist');
  await assert.rejects(f.store.saveAiClientDelivery('tenant-a', 'client-a', { ...change, expectedVersion: 1 }, 'admin-a'), /changed; reload/);
  await f.store.saveAiClientDelivery('tenant-a', 'client-a', change, 'admin-a');
  assert.ok(f.calls.some(({ values }) => typeof values[2] === 'string' && values[2].includes('"aiDeliveryVersion":3')));
});

test('delivery acquisition denies stale webhook configuration, MQTT mode, and inactive clients', async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.row.topologySyncTransport = 'mqtt'; },
    (f: ReturnType<typeof fixture>) => { f.row.adminStatus = 'suspended'; },
    (f: ReturnType<typeof fixture>) => { f.row.requestedPurposes = []; },
    (f: ReturnType<typeof fixture>) => { f.webhook.updatedAt = '2026-02-01T00:00:00.000Z'; },
  ]) {
    const f = fixture(); mutate(f);
    assert.equal(await f.store.acquireTopologyWebhookDelivery('tenant-a', 'client-a', '2026-01-01T00:00:00.000Z'), null);
    assert.equal(f.calls.some((x) => x.sql.startsWith('update')), false);
  }
});

test('switchback retains the MQTT binding and advances webhook configuration without changing its settings', async () => {
  const f = fixture(); f.row.topologySyncTransport = 'mqtt';
  const saved = await f.store.saveTopologySyncBinding('tenant-a', 'client-a', { topologySyncTransport: 'webhook' }, 12, f.binding);
  assert.deepEqual(saved.topologySyncBinding, f.binding);
  const update = f.calls.find((x) => x.sql.includes("jsonb_build_object('enabled'"));
  assert.ok(update); assert.equal(update.values[2], true);
  assert.ok(!update.sql.includes('signingSecretRef') && !update.sql.includes('webhookUrl'));
  f.row.adminStatus = 'suspended';
  await assert.rejects(f.store.saveTopologySyncBinding('tenant-a', 'client-a', { topologySyncTransport: 'webhook' }, 12, f.binding), /active topology sync client/);
});
