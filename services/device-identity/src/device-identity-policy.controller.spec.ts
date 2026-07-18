import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { DeviceIdentityPolicyController } from './device-identity-policy.controller';

const originalToken = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;

afterEach(() => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = originalToken;
  delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
});

test('rejects an unauthenticated policy caller before local authority execution', async () => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'current-token';
  let called = false;
  const controller = new DeviceIdentityPolicyController({
    issueBootstrapToken: async () => {
      called = true;
      return { data: {} };
    },
  } as never);

  await assert.rejects(
    controller.issueBootstrapToken({
      internalToken: 'wrong-token',
      tenantId: 'tenant-a',
      body: { deviceId: 'device-a' },
    }),
    (error: unknown) => {
      assert.ok(error instanceof RpcException);
      assert.deepEqual(error.getError(), {
        statusCode: 401,
        message: 'invalid internal service token',
      });
      return true;
    },
  );
  assert.equal(called, false);
});

test('preserves safe local policy errors across the internal RPC boundary', async () => {
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'current-token';
  const controller = new DeviceIdentityPolicyController({
    getActiveCertificate: async () => {
      throw new BadRequestException('deviceId is required');
    },
  } as never);

  await assert.rejects(
    controller.getActiveCertificate({
      internalToken: 'current-token',
      tenantId: 'tenant-a',
    }),
    (error: unknown) => {
      assert.ok(error instanceof RpcException);
      assert.deepEqual(error.getError(), {
        statusCode: 400,
        message: 'deviceId is required',
      });
      return true;
    },
  );
});
