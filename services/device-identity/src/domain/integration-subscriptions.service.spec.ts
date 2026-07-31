import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { IntegrationSubscriptionsService } from './integration-subscriptions.service';

const originalEnv = process.env;

beforeEach(() => {
  process.env = {
    ...originalEnv,
    INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS: 'https://receiver.example',
    WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS: 'https://receiver.example/watchlist',
    TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS: 'https://receiver.example/topology',
    FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: 'https://processor.example',
  };
});

afterEach(() => {
  process.env = originalEnv;
});

test('returns a tenant-scoped persisted subscription with the legacy public shape', async () => {
  const calls: unknown[][] = [];
  const store = {
    get: async (...args: unknown[]) => {
      calls.push(args);
      return {
        tenantId: 'must-not-leak',
        clientId: 'client-a',
        domain: 'forensics',
        enabled: true,
        webhookUrl: 'https://processor.example/jobs',
        signingSecretRef: 'env:PROCESSOR_SECRET',
        subscribedEvents: ['forensics.search.requested'],
        replayWindowSeconds: 300,
        updatedAt: new Date('2026-07-11T00:00:00Z'),
      };
    },
  };
  const service = new IntegrationSubscriptionsService(store as never);

  const result = await service.get('tenant-a', 'client-a', 'forensics');

  assert.deepEqual(calls, [['tenant-a', 'client-a', 'forensics']]);
  assert.equal(result.data?.processorEndpointUrl, 'https://processor.example/jobs');
  assert.equal(result.data?.updatedAt, '2026-07-11T00:00:00.000Z');
  assert.equal('tenantId' in (result.data ?? {}), false);
});

test('returns the active tenant-scoped processor subscription', async () => {
  const calls: unknown[][] = [];
  const store = {
    getActive: async (...args: unknown[]) => {
      calls.push(args);
      return {
        clientId: 'processor-a',
        domain: 'forensics',
        enabled: true,
        webhookUrl: 'https://processor.example/jobs',
      };
    },
  };
  const service = new IntegrationSubscriptionsService(store as never);

  const result = await service.getActive('tenant-a', 'forensics');

  assert.deepEqual(calls, [['tenant-a', 'forensics']]);
  assert.equal(result.data?.clientId, 'processor-a');
});

test('preserves topology policy defaults while persisting in Device Identity', async () => {
  const calls: unknown[][] = [];
  const store = {
    get: async () => null,
    getActiveForOtherClient: async () => null,
    upsert: async (...args: unknown[]) => {
      calls.push(args);
      return args[4];
    },
  };
  const service = new IntegrationSubscriptionsService(store as never);

  const result = await service.upsert('tenant-a', 'client-a', 'topology', {
    webhookUrl: 'https://receiver.example/topology/events',
    subscribedEvents: ['topology.camera.upsert', 'topology.camera.upsert'],
    replayWindowSeconds: 1,
  });

  assert.equal(result.data.enabled, true);
  assert.equal(result.data.signingSecretRef, 'env:DISPATCHER_SIGNING_SECRET');
  assert.deepEqual(result.data.subscribedEvents, ['topology.camera.upsert']);
  assert.equal(result.data.replayWindowSeconds, 30);
  assert.deepEqual(calls[0]?.slice(0, 4), ['tenant-a', 'client-a', 'topology', true]);
});

test('rejects cross-domain events and unsafe webhook destinations before persistence', async () => {
  let writes = 0;
  const store = {
    get: async () => null,
    getActiveForOtherClient: async () => null,
    upsert: async () => void (writes += 1),
  };
  const service = new IntegrationSubscriptionsService(store as never);

  await assert.rejects(
    service.upsert('tenant-a', 'client-a', 'watchlist', {
      webhookUrl: 'https://receiver.example/watchlist',
      subscribedEvents: ['topology.camera.upsert'],
    }),
    (error: unknown) =>
      error instanceof BadRequestException && /watchlist events/i.test(error.message),
  );
  await assert.rejects(
    service.upsert('tenant-a', 'client-a', 'watchlist', {
      webhookUrl: 'https://attacker.example/watchlist',
    }),
    (error: unknown) =>
      error instanceof BadRequestException && /configured allowlist/i.test(error.message),
  );
  assert.equal(writes, 0);
});

test('rejects per-client signing refs for watchlist and topology sync before persistence', async () => {
  let writes = 0;
  const store = {
    get: async () => null,
    getActiveForOtherClient: async () => null,
    upsert: async () => void (writes += 1),
  };
  const service = new IntegrationSubscriptionsService(store as never);

  for (const domain of ['watchlist', 'topology'] as const) {
    await assert.rejects(
      service.upsert('tenant-a', 'client-a', domain, {
        webhookUrl: `https://receiver.example/${domain}`,
        signingSecretRef: 'env:TENANT_OWN_SECRET',
      }),
      (error: unknown) =>
        error instanceof BadRequestException &&
        /per-client signing secrets are not supported/i.test(error.message),
    );
    await assert.rejects(
      service.upsert('tenant-a', 'client-a', domain, {
        webhookUrl: `https://receiver.example/${domain}`,
        signingSecret: 'plaintext-secret',
      }),
      (error: unknown) =>
        error instanceof BadRequestException &&
        /per-client signing secrets are not supported/i.test(error.message),
    );
  }
  assert.equal(writes, 0);

  const accepted = await new IntegrationSubscriptionsService({
    get: async () => null,
    getActiveForOtherClient: async () => null,
    upsert: async (...args: unknown[]) => args[4],
  } as never).upsert('tenant-a', 'client-a', 'watchlist', {
    webhookUrl: 'https://receiver.example/watchlist',
    signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
  });
  assert.equal(accepted.data.signingSecretRef, 'env:DISPATCHER_SIGNING_SECRET');
});

test('pins dispatch config to watchlist and topology so a forensics row is never dispatched', async () => {
  const queried: unknown[][] = [];
  const store = {
    listEnabled: async (...args: unknown[]) => {
      queried.push(args);
      return [
        {
          tenantId: 'tenant-a',
          document: {
            clientId: 'client-a',
            domain: 'watchlist',
            enabled: true,
            webhookUrl: 'https://receiver.example/watchlist',
            signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
            subscribedEvents: ['watchlist.person.upsert'],
            replayWindowSeconds: 300,
            updatedAt: new Date('2026-07-29T10:00:00Z'),
            lastError: 'must-not-be-dispatched-config',
          },
        },
        {
          tenantId: 'tenant-b',
          document: {
            clientId: 'processor-a',
            domain: 'forensics',
            enabled: true,
            webhookUrl: 'https://processor.example/jobs',
          },
        },
      ];
    },
  };
  const service = new IntegrationSubscriptionsService(store as never);

  const result = await service.listEnabledForDispatch(['forensics', 'watchlist']);

  assert.deepEqual(queried, [[['watchlist']]]);
  assert.deepEqual(
    result.data.map((row) => row.domain),
    ['watchlist'],
  );
  assert.equal(result.data[0]?.tenantId, 'tenant-a');
  assert.equal(result.data[0]?.updatedAt, '2026-07-29T10:00:00.000Z');
  assert.equal('lastError' in (result.data[0] ?? {}), false);

  const forensicsOnly = await service.listEnabledForDispatch(['forensics']);
  assert.deepEqual(forensicsOnly.data, []);
  assert.equal(queried.length, 1);

  const defaulted = await service.listEnabledForDispatch(undefined);
  assert.deepEqual(queried[1], [['watchlist', 'topology']]);
  assert.deepEqual(
    defaulted.data.map((row) => row.domain),
    ['watchlist'],
  );
});

test('delivery-state write-back never changes enabled, webhookUrl or any other config field', async () => {
  const persisted: Record<string, unknown> = {
    clientId: 'client-a',
    domain: 'watchlist',
    enabled: true,
    webhookUrl: 'https://receiver.example/watchlist',
    signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
    subscribedEvents: ['watchlist.person.upsert'],
    replayWindowSeconds: 300,
    lastError: 'previous failure',
    deadLetteredAt: '2026-07-28T00:00:00.000Z',
    updatedAt: '2026-07-29T09:00:00.000Z',
  };
  const upserts: unknown[][] = [];
  // Mirrors the real store: get -> merge -> upsert with `enabled` taken from the stored row.
  const updateDeliveryState = async (
    tenantId: string,
    clientId: string,
    domain: string,
    patch: Record<string, unknown>,
  ) => {
    const args: unknown[] = [
      tenantId,
      clientId,
      domain,
      persisted.enabled === true,
      { ...persisted, ...patch },
    ];
    upserts.push(args);
    return args[4];
  };
  const service = new IntegrationSubscriptionsService({ updateDeliveryState } as never);

  const result = await service.reportDeliveryState('tenant-a', 'client-a', 'watchlist', {
    lastAckedCursor: '1700000000000-0',
    consecutiveFailures: 0,
    lastError: null,
    deadLetteredAt: null,
    enabled: false,
    webhookUrl: 'https://attacker.example/steal',
    signingSecretRef: 'env:ATTACKER_SECRET',
  });

  const saved = upserts[0]?.[4] as Record<string, unknown>;
  assert.equal(upserts[0]?.[3], true, 'enabled must be carried over, never taken from the report');
  assert.equal(saved.enabled, true);
  assert.equal(saved.webhookUrl, 'https://receiver.example/watchlist');
  assert.equal(saved.signingSecretRef, 'env:DISPATCHER_SIGNING_SECRET');
  assert.equal(saved.lastAckedCursor, '1700000000000-0');
  assert.equal(saved.lastError, null);
  assert.equal(saved.deadLetteredAt, null);
  assert.equal(saved.consecutiveFailures, 0);
  assert.equal(result.data?.enabled, true);
  assert.equal(result.data?.webhookUrl, 'https://receiver.example/watchlist');
});

test('delivery-state write-back refuses domains the dispatcher does not deliver', async () => {
  const service = new IntegrationSubscriptionsService({
    updateDeliveryState: async () => assert.fail('forensics delivery state must not be written'),
  } as never);

  await assert.rejects(
    service.reportDeliveryState('tenant-a', 'client-a', 'forensics', { lastError: 'boom' }),
    (error: unknown) =>
      error instanceof BadRequestException && /watchlist\/topology sync/i.test(error.message),
  );
});

test('enforces one enabled forensics processor per tenant', async () => {
  const store = {
    get: async () => null,
    getActiveForOtherClient: async () => ({ clientId: 'other-client' }),
    upsert: async () => assert.fail('must not persist a second active processor'),
  };
  const service = new IntegrationSubscriptionsService(store as never);

  await assert.rejects(
    service.upsert('tenant-a', 'client-a', 'forensics', {
      processorEndpointUrl: 'https://processor.example/jobs',
      signingSecretRef: 'env:PROCESSOR_SECRET',
    }),
    (error: unknown) =>
      error instanceof BadRequestException && /only one enabled/i.test(error.message),
  );
});
