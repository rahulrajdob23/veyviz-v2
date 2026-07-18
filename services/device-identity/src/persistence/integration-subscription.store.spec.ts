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
