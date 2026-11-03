import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { NotFoundException } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { DeviceIdentityController } from './device-identity.controller';

const originalToken = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;

beforeEach(() => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
});

afterEach(() => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = originalToken;
});

test('rejects a missing internal token before invoking authority', async () => {
  let called = false;
  const controller = new DeviceIdentityController(
    {
      deviceList: async () => {
        called = true;
        return { data: [] };
      },
    } as never,
    {} as never,
  );
  await assert.rejects(
    controller.list({ tenantId: 'tenant-a' }),
    (error: unknown) =>
      error instanceof RpcException &&
      JSON.stringify(error.getError()).includes('invalid internal service token'),
  );
  assert.equal(called, false);
});

test('preserves HTTP status and safe message across the TCP owner boundary', async () => {
  const controller = new DeviceIdentityController(
    {
      deviceActiveCertificate: async () => {
        throw new NotFoundException('active certificate not found');
      },
    } as never,
    {} as never,
  );

  await assert.rejects(
    controller.activeDeviceCertificate({
      tenantId: 'tenant-a',
      id: 'device-a',
      internalToken: 'test-internal-token',
    }),
    (error: unknown) => {
      if (!(error instanceof RpcException)) return false;
      assert.deepEqual(error.getError(), {
        statusCode: 404,
        message: 'active certificate not found',
      });
      return true;
    },
  );
});

test('passes only the authenticated tenant into device authority', async () => {
  const calls: string[] = [];
  const controller = new DeviceIdentityController(
    {
      deviceList: async (tenantId: string) => {
        calls.push(tenantId);
        return { data: [] };
      },
    } as never,
    {} as never,
  );
  await controller.list({
    tenantId: 'tenant-a',
    internalToken: 'test-internal-token',
  });
  assert.deepEqual(calls, ['tenant-a']);
});

test('keeps service-client bootstrap command names aligned with the public API', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const lifecycle = {
    issueBootstrapToken: async (
      tenantId: string,
      body: Record<string, unknown>,
      actorId: string,
    ) => {
      calls.push({ tenantId, body, actorId });
      return { data: { clientId: body.clientId } };
    },
  };
  const controller = new DeviceIdentityController({} as never, lifecycle as never);
  const result = await controller.issueServiceClientBootstrapToken({
    tenantId: 'tenant-a',
    internalToken: 'test-internal-token',
    actorId: 'admin-a',
    body: { clientId: 'processor-a' },
  });
  assert.deepEqual(result, { data: { clientId: 'processor-a' } });
  assert.deepEqual(calls, [
    {
      tenantId: 'tenant-a',
      body: { clientId: 'processor-a' },
      actorId: 'admin-a',
    },
  ]);
});

test('routes integration subscription commands through the Device Identity owner', async () => {
  const calls: unknown[][] = [];
  const lifecycle = {
    getIntegrationSubscription: async (...args: unknown[]) => {
      calls.push(['get', ...args]);
      return { data: null };
    },
    upsertIntegrationSubscription: async (...args: unknown[]) => {
      calls.push(['upsert', ...args]);
      return { data: { clientId: 'processor-a', domain: 'forensics', enabled: false } };
    },
  };
  const controller = new DeviceIdentityController({} as never, lifecycle as never);

  await controller.integrationSubscriptionGet({
    tenantId: 'tenant-a',
    clientId: 'processor-a',
    domain: 'forensics',
    internalToken: 'test-internal-token',
  });
  await controller.integrationSubscriptionUpsert({
    tenantId: 'tenant-a',
    clientId: 'processor-a',
    domain: 'forensics',
    body: { enabled: false },
    internalToken: 'test-internal-token',
  });

  assert.deepEqual(calls, [
    ['get', 'tenant-a', 'processor-a', 'forensics'],
    ['upsert', 'tenant-a', 'processor-a', 'forensics', { enabled: false }],
  ]);
});

test('rejects a purge command with no internal token, same guard as every other command', async () => {
  const controller = new DeviceIdentityController(
    {} as never,
    {} as never,
    {
      purgeTenant: async () => ({ ok: true as const, deleted: {} }),
    } as never,
  );
  await assert.rejects(
    controller.purgeTenant({ tenantId: 'tenant-a' }),
    (error: unknown) =>
      error instanceof RpcException &&
      JSON.stringify(error.getError()).includes('invalid internal service token'),
  );
});

test('routes device-identity.tenant.purge to the purge service for the authenticated tenant', async () => {
  const calls: string[] = [];
  const controller = new DeviceIdentityController(
    {} as never,
    {} as never,
    {
      purgeTenant: async (tenantId: string) => {
        calls.push(tenantId);
        return { ok: true as const, deleted: { deviceCertificates: 0 } };
      },
    } as never,
  );

  const result = await controller.purgeTenant({
    tenantId: 'tenant-a',
    internalToken: 'test-internal-token',
  });

  assert.deepEqual(calls, ['tenant-a']);
  assert.deepEqual(result, { ok: true, deleted: { deviceCertificates: 0 } });
});

test('refuses rather than throws when the purge provider is unregistered', async () => {
  const controller = new DeviceIdentityController({} as never, {} as never);

  const result = await controller.purgeTenant({
    tenantId: 'tenant-a',
    internalToken: 'test-internal-token',
  });

  assert.deepEqual(result, { ok: false, reason: 'device_identity_purge_service_not_wired' });
});

test('forwards the device deletion actor to the authority', async () => {
  const calls: unknown[][] = [];
  const controller = new DeviceIdentityController(
    {
      deviceDelete: async (...args: unknown[]) => {
        calls.push(args);
        return { data: { deviceId: 'device-a' } };
      },
    } as never,
    {} as never,
  );

  await controller.delete({
    tenantId: 'tenant-a',
    id: 'device-a',
    actorId: 'admin-a',
    internalToken: 'test-internal-token',
  });

  assert.deepEqual(calls, [['tenant-a', 'device-a', 'admin-a']]);
});


test('passes work authority only across the authenticated service-client owner call', async () => {
  const calls: unknown[][] = [];
  const controller = new DeviceIdentityController({ serviceClientUpdate: async (...args: unknown[]) => { calls.push(args); return { data: 'ok' }; } } as never, {} as never);
  const authority = { actorId: 'human-a', principalType: 'user', allowedRegistryIds: ['camera-a'] };
  const payload = { tenantId: 'tenant-a', clientId: 'client-a', actorId: 'human-a', body: { measurementWorkAssignment: {} }, measurementWorkAuthority: authority };
  await assert.rejects(controller.serviceClientUpdate(payload));
  assert.equal(calls.length, 0);
  await controller.serviceClientUpdate({ ...payload, internalToken: 'test-internal-token' });
  assert.deepEqual(calls[0], ['tenant-a', 'client-a', payload.body, 'human-a', authority]);
});
