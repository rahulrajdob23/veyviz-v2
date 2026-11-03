import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClientProxyFactory } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { MeasurementPlanIntentClient } from './measurement-plan-intent.client';

test('current intent client binds tenant/event, rejects malformed owner proof and retries transport once', async () => {
  const keys = ['INTERNAL_SERVICE_TOKEN', 'INTERNAL_SERVICE_TOKEN_FILE', 'TENANCY_SERVICE_TLS_ENABLED',
    'TENANCY_SERVICE_HOST', 'TENANCY_SERVICE_PORT'] as const;
  const prior = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalCreate = ClientProxyFactory.create;
  process.env.INTERNAL_SERVICE_TOKEN = 'intent-client-fixture'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  process.env.TENANCY_SERVICE_TLS_ENABLED = 'false';
  process.env.TENANCY_SERVICE_HOST = 'tenancy-service'; process.env.TENANCY_SERVICE_PORT = '7015';
  const install = { version: 1, authorityEventId: 'plan-event', payloadHash: 'a'.repeat(64), expectedGeneration: 0,
    fence: { tenantId: 'tenant-a', planGeneration: 1, state: 'enabled', sourceOperationId: 'operation-a', actorId: 'admin-a',
      decision: { version: 1, tenantId: 'tenant-a', status: 'eligible', reason: 'plan_includes_ai', planId: 'premium',
        planRevision: 1, entitlementRevision: 1 } } };
  let response: unknown = { data: install }, disconnect = false, creates = 0, closes = 0;
  const calls: unknown[][] = [];
  (ClientProxyFactory as unknown as { create: (options: unknown) => unknown }).create = () => {
    creates++;
    return { send: (...args: unknown[]) => {
      calls.push(args);
      if (disconnect) { disconnect = false; return throwError(() => new Error('ECONNRESET')); }
      return of(response);
    }, close: async () => { closes++; } };
  };
  let client: MeasurementPlanIntentClient | undefined;
  try {
    client = new MeasurementPlanIntentClient();
    await assert.rejects(client.readIntent('tenant-a', ' ')); assert.equal(calls.length, 0);
    delete process.env.INTERNAL_SERVICE_TOKEN;
    await assert.rejects(client.readIntent('tenant-a', 'plan-event')); assert.equal(calls.length, 0);
    process.env.INTERNAL_SERVICE_TOKEN = 'intent-client-fixture';
    assert.deepEqual(await client.readIntent('tenant-a', 'plan-event'), install);
    assert.deepEqual(calls[0], [{ cmd: 'tenancy.measurement-ai-plan.read-intent.v1' },
      { tenantId: 'tenant-a', authorityEventId: 'plan-event', internalToken: 'intent-client-fixture' }]);
    for (const invalid of [{ data: { ...install, authorityEventId: 'other-event' } },
      { data: { ...install, fence: { ...install.fence, tenantId: 'tenant-b', decision: { ...install.fence.decision, tenantId: 'tenant-b' } } } },
      { data: { ...install, injected: true } }, { data: null }]) {
      response = invalid;
      await assert.rejects(client.readIntent('tenant-a', 'plan-event'));
      assert.equal(creates, 1, 'invalid owner proof must not cause a transport retry');
    }
    response = { data: install }; disconnect = true;
    const before = calls.length;
    assert.deepEqual(await client.readIntent('tenant-a', 'plan-event'), install);
    assert.equal(calls.length, before + 2); assert.equal(creates, 2); assert.equal(closes, 1);
  } finally {
    await client?.onModuleDestroy();
    ClientProxyFactory.create = originalCreate;
    for (const key of keys) { if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key]; }
  }
});
