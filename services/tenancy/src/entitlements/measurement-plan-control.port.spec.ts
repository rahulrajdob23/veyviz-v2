import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClientProxyFactory } from '@nestjs/microservices';
import { of, throwError } from 'rxjs';
import { MeasurementPlanControlInstallSchema } from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { RpcMeasurementPlanControlPort } from './measurement-plan-control.port';

test('plan transport uses only its dedicated key and binds exact acceptance/current/recovery replies', async () => {
  const keys = ['MEASUREMENT_PLAN_CONTROL_TOKEN', 'MEASUREMENT_PLAN_CONTROL_TOKEN_FILE',
    'DEVICE_IDENTITY_SERVICE_TLS_ENABLED', 'DEVICE_IDENTITY_SERVICE_HOST', 'DEVICE_IDENTITY_SERVICE_PORT'] as const;
  const prior = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const original = ClientProxyFactory.create;
  delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN; delete process.env.MEASUREMENT_PLAN_CONTROL_TOKEN_FILE;
  process.env.DEVICE_IDENTITY_SERVICE_TLS_ENABLED = 'false';
  process.env.DEVICE_IDENTITY_SERVICE_HOST = 'device-identity-service'; process.env.DEVICE_IDENTITY_SERVICE_PORT = '7012';
  const install = MeasurementPlanControlInstallSchema.parse({ version: 1, authorityEventId: 'event-a', payloadHash: 'a'.repeat(64), expectedGeneration: 0,
    fence: { tenantId: 'tenant-a', planGeneration: 1, state: 'enabled' as const, sourceOperationId: 'operation-a', actorId: 'operator-a',
      decision: { version: 1 as const, tenantId: 'tenant-a', status: 'eligible' as const, reason: 'plan_includes_ai' as const,
        planId: 'premium', planRevision: 1, entitlementRevision: 1 } } });
  const receipt = { install, result: 'pending_writer_ack', recordedAt: '2026-11-03T00:00:00.000Z' };
  const { expectedGeneration: _expected, ...ack } = install;
  let reply: unknown = receipt, disconnect = false, creates = 0;
  const calls: unknown[][] = [];
  (ClientProxyFactory as unknown as { create: (options: unknown) => unknown }).create = () => {
    creates++;
    return { send: (...args: unknown[]) => {
      calls.push(args);
      if (disconnect) { disconnect = false; return throwError(() => new Error('ECONNRESET')); }
      return of(reply);
    }, close: async () => undefined };
  };
  const port = new RpcMeasurementPlanControlPort();
  try {
    await assert.rejects(port.accept(install), /MEASUREMENT_PLAN_CONTROL_TOKEN is required/);
    assert.equal(calls.length, 0); assert.equal(creates, 0);
    process.env.MEASUREMENT_PLAN_CONTROL_TOKEN = 'plan-control-fixture';
    assert.deepEqual(await port.accept(install), receipt);
    assert.deepEqual(calls[0], [{ cmd: 'device_identity.ai-plan.control.accept.v1' },
      { ...install, internalToken: 'plan-control-fixture' }]);
    reply = { ...receipt, install: { ...install, authorityEventId: 'foreign-event' } };
    await assert.rejects(port.accept(install), /scope mismatch/);
    reply = { data: receipt };
    assert.deepEqual(await port.receipt(install), { data: receipt });
    assert.deepEqual(calls.at(-1)?.[0], { cmd: 'device_identity.ai-plan.control.read-acceptance.v1' });
    reply = { data: null }; assert.deepEqual(await port.receipt(install), { data: null });
    assert.deepEqual(await port.current({ tenantId: 'tenant-a' }), { data: null });
    reply = { data: ack }; assert.deepEqual(await port.current({ tenantId: 'tenant-a' }), { data: ack });
    await assert.rejects(port.current({ tenantId: 'tenant-b' }), /scope mismatch/);
    assert.equal(creates, 1, 'scope rejection must not cause a network retry');
    reply = { data: null }; disconnect = true;
    const before = calls.length;
    assert.deepEqual(await port.current({ tenantId: 'tenant-a' }), { data: null });
    assert.equal(calls.length, before + 2); assert.equal(creates, 2);
  } finally {
    await port.onModuleDestroy(); ClientProxyFactory.create = original;
    for (const key of keys) { if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key]; }
  }
});
