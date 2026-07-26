import {
  BadRequestException,
  ServiceUnavailableException,
  type CallHandler,
  type ExecutionContext,
} from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { z } from 'zod';
import {
  RequestTracingInterceptor,
  resolveErrorStatus,
} from './request-tracing.interceptor';

function contextFor(statusCode: number): ExecutionContext {
  const req = { method: 'GET', url: '/api/things', headers: {} };
  const res = { statusCode, setHeader: () => undefined };
  return {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
}

const handlerOf = (value: unknown): CallHandler =>
  ({ handle: () => of(value) }) as CallHandler;

describe('RequestTracingInterceptor', () => {
  let logs: jest.SpyInstance;
  let warns: jest.SpyInstance;
  let errors: jest.SpyInstance;

  beforeEach(() => {
    logs = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    warns = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    errors = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('writes nothing for a healthy fast request', async () => {
    await lastValueFrom(
      new RequestTracingInterceptor().intercept(
        contextFor(200),
        handlerOf('ok'),
      ),
    );
    expect(logs).not.toHaveBeenCalled();
    expect(warns).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('warns on a failing status code that did not throw', async () => {
    await lastValueFrom(
      new RequestTracingInterceptor().intercept(
        contextFor(403),
        handlerOf(null),
      ),
    );
    expect(warns).toHaveBeenCalledTimes(1);
    expect(String(warns.mock.calls[0][0])).toContain('"statusCode":403');
  });

  it('logs a thrown error exactly once', async () => {
    const handler = {
      handle: () =>
        throwError(() => Object.assign(new Error('nope'), { status: 500 })),
    } as CallHandler;

    await expect(
      lastValueFrom(
        new RequestTracingInterceptor().intercept(contextFor(200), handler),
      ),
    ).rejects.toThrow('nope');

    expect(errors).toHaveBeenCalledTimes(1);
    expect(warns).not.toHaveBeenCalled();
    expect(logs).not.toHaveBeenCalled();
  });

  it('warns rather than errors when the thrown failure is not a 5xx', async () => {
    const handler = {
      handle: () =>
        throwError(() => ({ statusCode: 404, message: 'camera not found' })),
    } as CallHandler;

    await expect(
      lastValueFrom(
        new RequestTracingInterceptor().intercept(contextFor(200), handler),
      ),
    ).rejects.toBeDefined();

    expect(errors).not.toHaveBeenCalled();
    expect(warns).toHaveBeenCalledTimes(1);
    expect(String(warns.mock.calls[0][0])).toContain('"statusCode":404');
  });
});

describe('resolveErrorStatus', () => {
  it('reads the status a validation failure will actually be answered with', () => {
    const parsed = z.object({ siteId: z.string().min(1) }).safeParse({
      siteId: '',
    });
    expect(parsed.success).toBe(false);
    expect(resolveErrorStatus((parsed as { error: unknown }).error)).toBe(400);
  });

  it('reads an HttpException status', () => {
    expect(resolveErrorStatus(new BadRequestException('bad'))).toBe(400);
    expect(resolveErrorStatus(new ServiceUnavailableException())).toBe(503);
  });

  it('reads the statusCode an owner service sends back over RPC', () => {
    expect(
      resolveErrorStatus({ status: 400, statusCode: 400, message: 'nope' }),
    ).toBe(400);
    expect(resolveErrorStatus({ error: { statusCode: 409 } })).toBe(409);
  });

  it('reports 503 for an unavailable IAM and 409 for a duplicate key', () => {
    expect(
      resolveErrorStatus(
        Object.assign(new Error('iam down'), { code: 'IAM_UNAVAILABLE' }),
      ),
    ).toBe(503);
    expect(
      resolveErrorStatus(
        Object.assign(new Error('dup'), {
          name: 'MongoServerError',
          code: 11000,
        }),
      ),
    ).toBe(409);
  });

  it('falls back to 500 for anything that states no status', () => {
    expect(resolveErrorStatus(new Error('boom'))).toBe(500);
    expect(resolveErrorStatus('boom')).toBe(500);
    // The generic shape Nest's BaseRpcExceptionFilter emits: no usable status.
    expect(
      resolveErrorStatus({ status: 'error', message: 'Internal server error' }),
    ).toBe(500);
  });
});
