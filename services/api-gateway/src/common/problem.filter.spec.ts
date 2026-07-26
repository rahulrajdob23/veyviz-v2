import { Logger } from '@nestjs/common';
import { ProblemDetailsFilter } from './problem.filter';
import type { AppI18nService } from '../i18n/app-i18n.service';

describe('ProblemDetailsFilter log sanitization', () => {
  const originalError = Logger.prototype.error;

  afterEach(() => {
    Logger.prototype.error = originalError;
    jest.restoreAllMocks();
  });

  it('escapes control characters before writing error logs', () => {
    const appI18n = {
      localeFromRequest: () => 'en',
      t: () => 'Internal Server Error',
      formatZodIssues: () => [],
      translateMessage: (message: unknown) =>
        typeof message === 'string' ? message : undefined,
      formatValidationErrors: () => [],
    } as unknown as AppI18nService;
    const filter = new ProblemDetailsFilter(appI18n);
    const loggerSpy = jest.fn();
    Logger.prototype.error = loggerSpy;

    const response = {
      status: jest.fn().mockReturnThis(),
      type: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setHeader: jest.fn(),
    };
    const request = {
      method: 'POST',
      url: '/api/test',
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => request,
      }),
    };

    filter.catch(new Error('bad\r\nvalue'), host as never);

    expect(loggerSpy).toHaveBeenCalledWith(
      expect.stringContaining('bad\\\\r\\\\nvalue'),
    );
  });

  it('maps IAM dependency failures to retryable 503 instead of permission denial', () => {
    const appI18n = {
      localeFromRequest: () => 'en',
      t: (key: string) => key,
      formatZodIssues: () => [],
      translateMessage: (message: unknown) =>
        typeof message === 'string' ? message : undefined,
      formatValidationErrors: () => [],
    } as unknown as AppI18nService;
    const filter = new ProblemDetailsFilter(appI18n);
    const response = {
      status: jest.fn().mockReturnThis(),
      type: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setHeader: jest.fn(),
    };
    const host = {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => ({ method: 'GET', url: '/api/live/cameras' }),
      }),
    };
    const error = Object.assign(new Error('IAM unavailable'), {
      code: 'IAM_UNAVAILABLE',
      reason: 'timeout',
    });

    filter.catch(error, host as never);

    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', '1');
    expect(response.status).toHaveBeenCalledWith(503);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 503,
        code: 'IAM_UNAVAILABLE',
        type: 'urn:veyviz:problem:iam-unavailable',
      }),
    );
  });
});

describe('owner-stated reason codes', () => {
  const httpArgumentsHost = (req: { url: string; method?: string }) => {
    const response = {
      status: jest.fn().mockReturnThis(),
      type: jest.fn().mockReturnThis(),
      json: jest.fn(),
      setHeader: jest.fn(),
    };
    return {
      switchToHttp: () => ({
        getResponse: () => response,
        getRequest: () => req,
      }),
      response,
    };
  };

  const appI18n = {
    localeFromRequest: () => 'en',
    t: (key: string) => key,
    formatZodIssues: () => [],
    translateMessage: (message: unknown) =>
      typeof message === 'string' ? message : undefined,
    formatValidationErrors: () => [],
  } as unknown as AppI18nService;

  it('keeps the code an owner service put on an RpcException', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/mobile/v1/preferences/site' });

    filter.catch(
      { statusCode: 404, code: 'MOBILE_SITE_NOT_FOUND' },
      host as never,
    );

    expect(host.response.json).toHaveBeenCalledWith(
      expect.objectContaining({ status: 404, code: 'MOBILE_SITE_NOT_FOUND' }),
    );
  });

  it('omits code when the owner did not state one', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/mobile/v1/recordings' });

    filter.catch(
      { statusCode: 503, message: 'upstream unavailable' },
      host as never,
    );

    const problem = host.response.json.mock.calls[0][0];
    expect(problem.status).toBe(503);
    expect(problem.code).toBeUndefined();
  });

  it('ignores a non-string code so a Mongo numeric code cannot leak into the body', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/mobile/v1/alerts' });

    filter.catch({ statusCode: 500, code: 11000 }, host as never);

    expect(host.response.json.mock.calls[0][0].code).toBeUndefined();
  });

  it('scrubs a transport error code on a 5xx the same way title/detail are already scrubbed', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/mobile/v1/cameras' });

    // Mirrors a raw Node socket error rethrown unwrapped from the internal
    // RPC client (see internal-rpc-client.ts / rpc-http-error.ts) — a real
    // `code` shape, but never an owner-stated reason.
    filter.catch(
      {
        statusCode: 500,
        code: 'ECONNREFUSED',
        message: 'connect ECONNREFUSED',
      },
      host as never,
    );

    const problem = host.response.json.mock.calls[0][0];
    expect(problem.status).toBe(500);
    expect(problem.code).toBeUndefined();
  });
});
