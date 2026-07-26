import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { RequestTracingInterceptor } from './request-tracing.interceptor';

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
});
