import { ArgumentsHost, NotFoundException } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { z } from 'zod';
import { PATTERN_METADATA } from '@nestjs/microservices/constants';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
import { ResponsePolicyOwnerController } from './response-policy.owner.controller';
import { ResponsePolicyOwner } from './response-policy.owner';

describe('response policy owner RPC errors', () => {
  async function rpcFailure(error: unknown) {
    const owner = { read: jest.fn().mockRejectedValue(error) } as unknown as ResponsePolicyOwner;
    const controller = new ResponsePolicyOwnerController(owner);
    let mapped: unknown;
    try { await controller.read({} as never); } catch (caught) { mapped = caught; }
    expect(mapped).toBeDefined();
    return firstValueFrom(new HttpRpcExceptionFilter().catch(mapped, {} as ArgumentsHost));
  }

  it.each([
    ['response_policy_denied', 403], ['preview_scope_denied', 403],
    ['response_policy_revision_conflict', 409], ['response_policy_command_conflict', 409],
    ['response_policy_immutable_conflict', 409], ['response_policy_unavailable', 503],
    ['response_policy_transaction_unconfirmed', 503], ['preview_source_limit', 400],
  ])('preserves %s as status %i through the actual owner filter', async (reason, status) => {
    await expect(rpcFailure(new Error(String(reason)))).rejects.toMatchObject({ status, statusCode: status });
  });

  it('maps schema errors and preserves existing HTTP exceptions', async () => {
    const result = z.string().safeParse(1);
    if (result.success) throw new Error('invalid fixture');
    await expect(rpcFailure(result.error)).rejects.toMatchObject({ status: 400 });
    await expect(rpcFailure(new NotFoundException('not found'))).rejects.toMatchObject({ status: 404 });
  });

  it('keeps unknown errors generic at the real RPC filter', async () => {
    await expect(rpcFailure(new Error('private unexpected detail'))).rejects.toMatchObject({
      status: 'error', message: 'Internal server error',
    });
  });

  it('registers the camera choices command and preserves unavailable owner errors', async () => {
    const owner = { cameras: jest.fn().mockRejectedValue(new Error('response_policy_unavailable')) } as unknown as ResponsePolicyOwner;
    const controller = new ResponsePolicyOwnerController(owner);
    expect(Reflect.getMetadata(PATTERN_METADATA, controller.cameras)).toEqual([{ cmd: 'alerts.response-policy.cameras.v1' }]);
    let mapped: unknown;
    try { await controller.cameras({} as never); } catch (error) { mapped = error; }
    await expect(firstValueFrom(new HttpRpcExceptionFilter().catch(mapped, {} as ArgumentsHost)))
      .rejects.toMatchObject({ status: 503 });
  });
});
