import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IntegrationSubscriptionStore } from './integration-subscription.store';

test('reads an integration subscription with tenant, client, and domain scope', async () => {
  const calls: unknown[][] = [];
  const db = {
    query: async (...args: unknown[]) => {
      calls.push(args);
      return { rows: [{ document: { clientId: 'client-a', domain: 'watchlist' } }] };
    },
  };
  const store = new IntegrationSubscriptionStore(db as never);

  const result = await store.get('tenant-a', 'client-a', 'watchlist');

  assert.deepEqual(result, { clientId: 'client-a', domain: 'watchlist' });
  assert.match(String(calls[0]?.[0]), /tenant_id = \$1 and client_id = \$2 and domain = \$3/);
  assert.deepEqual(calls[0]?.[1], ['tenant-a', 'client-a', 'watchlist']);
});

test('atomically upserts the public document and queryable enabled state', async () => {
  const calls: unknown[][] = [];
  const document = {
    clientId: 'client-a',
    domain: 'topology',
    enabled: true,
    subscribedEvents: ['topology.camera.upsert'],
  };
  const db = {
    transaction: async (work: (client: unknown) => Promise<unknown>) => work({ query: async (...args: unknown[]) => {
      if (String(args[0]).startsWith('select document from device_identity_service_clients'))
        return { rows: [{ document: { topologySyncTransport: 'webhook' } }] };
      return db.query(...args);
    } }),
    query: async (...args: unknown[]) => {
      calls.push(args);
      return { rows: [{ document }] };
    },
  };
  const store = new IntegrationSubscriptionStore(db as never);

  assert.deepEqual(
    await store.upsert('tenant-a', 'client-a', 'topology', true, document),
    document,
  );
  assert.match(String(calls[0]?.[0]), /on conflict \(tenant_id, client_id, domain\) do update/);
  assert.deepEqual(calls[0]?.[1], [
    'tenant-a',
    'client-a',
    'topology',
    true,
    JSON.stringify(document),
  ]);
});

test('lists enabled subscriptions across tenants for the dispatcher', async () => {
  const calls: unknown[][] = [];
  const db = {
    query: async (...args: unknown[]) => {
      calls.push(args);
      return {
        rows: [
          { tenant_id: 'tenant-a', document: { clientId: 'client-a', domain: 'watchlist' } },
          { tenant_id: 'tenant-b', document: { clientId: 'client-b', domain: 'topology' } },
        ],
      };
    },
  };
  const store = new IntegrationSubscriptionStore(db as never);

  assert.deepEqual(await store.listEnabled(['watchlist', 'topology']), [
    { tenantId: 'tenant-a', document: { clientId: 'client-a', domain: 'watchlist' } },
    { tenantId: 'tenant-b', document: { clientId: 'client-b', domain: 'topology' } },
  ]);
  assert.match(String(calls[0]?.[0]), /where enabled = true and domain = any\(\$1\)/);
  assert.deepEqual(calls[0]?.[1], [['watchlist', 'topology']]);
  assert.match(String(calls[0]?.[0]), /topologySyncTransport/);
});

test('topology webhook enable serializes on the client and cannot activate beside MQTT', async () => {
  const calls: string[] = [];
  const db = { transaction: async (work: (client: unknown) => Promise<unknown>) => work({
    query: async (sql: string) => { calls.push(sql); return { rows: [{ document: { topologySyncTransport: 'mqtt' } }] }; },
  }) };
  const store = new IntegrationSubscriptionStore(db as never);
  await assert.rejects(store.upsert('tenant-a', 'client-a', 'topology', true,
    { enabled: true, webhookUrl: 'https://receiver.example/topology' }), /select Webhook/);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /tenant_id = \$1 and client_id = \$2 for update/);
});

test('delivery-state merge preserves enabled and every config field', async () => {
  const stored = {
    clientId: 'client-a',
    domain: 'watchlist',
    enabled: true,
    webhookUrl: 'https://receiver.example/watchlist',
    signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
    lastError: 'previous failure',
  };
  const calls: unknown[][] = [];
  const db = {
    query: async (...args: unknown[]) => {
      calls.push(args);
      const params = args[1] as unknown[];
      return { rows: [{ document: { ...stored, ...JSON.parse(String(params[3])) } }] };
    },
  };
  const store = new IntegrationSubscriptionStore(db as never);

  const saved = await store.updateDeliveryState('tenant-a', 'client-a', 'watchlist', {
    lastAckedCursor: '1700000000000-0',
    lastError: null,
  });

  assert.deepEqual(saved, {
    ...stored,
    lastAckedCursor: '1700000000000-0',
    lastError: null,
  });
  assert.equal(calls.length, 1);
  assert.match(String(calls[0][0]), /set document = document \|\| \$4::jsonb/);
  assert.deepEqual(JSON.parse(String((calls[0][1] as unknown[])[3])), { lastAckedCursor: '1700000000000-0', lastError: null });
});

test('delivery-state merge writes nothing when the subscription does not exist', async () => {
  let queries = 0;
  const db = {
    query: async () => {
      queries += 1;
      return { rows: [] };
    },
  };
  const store = new IntegrationSubscriptionStore(db as never);

  assert.equal(
    await store.updateDeliveryState('tenant-a', 'client-a', 'watchlist', { lastError: 'boom' }),
    null,
  );
  assert.equal(queries, 1);
});

test('reads one active subscription inside tenant and domain scope', async () => {
  const calls: unknown[][] = [];
  const db = {
    query: async (...args: unknown[]) => {
      calls.push(args);
      return { rows: [{ document: { clientId: 'processor-a', enabled: true } }] };
    },
  };
  const store = new IntegrationSubscriptionStore(db as never);

  assert.deepEqual(await store.getActive('tenant-a', 'forensics'), {
    clientId: 'processor-a',
    enabled: true,
  });
  assert.match(String(calls[0]?.[0]), /tenant_id = \$1 and domain = \$2 and enabled = true/);
  assert.deepEqual(calls[0]?.[1], ['tenant-a', 'forensics']);
});
