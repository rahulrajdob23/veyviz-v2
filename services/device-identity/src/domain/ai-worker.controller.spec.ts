import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ForbiddenException } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { AiWorkerController } from './ai-worker.controller';

test('all worker commands require the owner token and remove it before schema validation', async () => {
  const previous = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
  const previousFile = process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = 'v41-identity-focused-test-only';
  delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
  try {
    const calls: unknown[] = [];
    const action = async (input: unknown) => {
      calls.push(input);
      return { data: { authorized: true } };
    };
    const controller = new AiWorkerController({
      resolve: action,
      authorizeRequest: action,
      authorizeNotice: action,
      runtimeSnapshot: action,
    } as never);
    for (const method of [
      'resolve',
      'authorizeRequest',
      'authorizeNotice',
      'runtimeSnapshot',
    ] as const) {
      await assert.rejects(
        controller[method]({ tenantId: 'tenant-a' }),
        (error: unknown) =>
          error instanceof RpcException &&
          (error.getError() as { statusCode: number }).statusCode === 401,
      );
      assert.equal(calls.length, 0);
      assert.deepEqual(
        await controller[method]({
          tenantId: 'tenant-a',
          internalToken: 'v41-identity-focused-test-only',
        }),
        { data: { authorized: true } },
      );
      assert.deepEqual(calls.pop(), { tenantId: 'tenant-a' });
    }
    const denied = new AiWorkerController({
      resolve: async () => {
        throw new ForbiddenException('assignment denied');
      },
    } as never);
    await assert.rejects(
      denied.resolve({ internalToken: 'v41-identity-focused-test-only' }),
      (error: unknown) =>
        error instanceof RpcException &&
        (error.getError() as { statusCode: number }).statusCode === 403,
    );
    const unavailable = new AiWorkerController({
      resolve: async () => {
        throw new Error('private database connection details');
      },
    } as never);
    await assert.rejects(
      unavailable.resolve({ internalToken: 'v41-identity-focused-test-only' }),
      (error: unknown) => {
        assert.ok(error instanceof RpcException);
        assert.deepEqual(error.getError(), {
          statusCode: 503,
          message: 'AI worker authority unavailable',
        });
        return true;
      },
    );
  } finally {
    if (previous === undefined) delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN;
    else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN = previous;
    if (previousFile === undefined) delete process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.DEVICE_IDENTITY_INTERNAL_SERVICE_TOKEN_FILE = previousFile;
  }
});
