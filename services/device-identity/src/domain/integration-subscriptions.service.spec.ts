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
    signingSecret: 'plaintext-input-must-be-replaced',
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
