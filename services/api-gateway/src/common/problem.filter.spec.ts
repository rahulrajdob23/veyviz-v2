import {
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ProblemDetailsFilter } from './problem.filter';
import { MediaRangeNotSatisfiableException } from '../services/storage.service';
import { tenantSuspendedException } from '../auth/tenant-state';
import type { AppI18nService } from '../i18n/app-i18n.service';

describe('trusted local media range response headers', () => {
  function caught(error: unknown) {
    const i18n = { localeFromRequest: () => 'en', t: (key: string) => key,
      translateMessage: (value: unknown) => typeof value === 'string' ? value : undefined,
      formatValidationErrors: () => [] } as unknown as AppI18nService;
    const response = { status: jest.fn().mockReturnThis(), type: jest.fn().mockReturnThis(),
      json: jest.fn(), setHeader: jest.fn() };
    new ProblemDetailsFilter(i18n).catch(error, { switchToHttp: () => ({
      getResponse: () => response, getRequest: () => ({ method: 'GET', url: '/api/media/recordings/owned/clip' }),
    }) } as never);
    return response;
  }

  it('preserves bounded owner conflict state on the actual HTTP problem response', () => {
    const response = caught(new HttpException({ code: 'TRIAGE_VERSION_CONFLICT',
      message: 'Incident changed', currentVersion: 2, currentStatus: 'resolved', secret: 'hidden' }, 409));
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ status: 409,
      code: 'TRIAGE_VERSION_CONFLICT', currentVersion: 2, currentStatus: 'resolved' }));
    expect(response.json.mock.calls[0][0]).not.toHaveProperty('secret');
  });

  it.each([0, 12, Number.MAX_SAFE_INTEGER])('preserves local416 and bounded known size%s', (size) => {
    const response = caught(new MediaRangeNotSatisfiableException(size));
    expect(response.status).toHaveBeenCalledWith(416);
    expect(response.setHeader).toHaveBeenCalledWith('Content-Range', `bytes */${size}`);
    expect(response.setHeader).toHaveBeenCalledWith('Accept-Ranges', 'bytes');
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({ status: 416 }));
  });

  it.each([
    new HttpException({ statusCode: 416, message: 'refused', contentRange: 'bytes */12' }, 416),
    { statusCode: 416, message: 'refused', contentRange: 'bytes */12' },
    new HttpException({ message: 'bad', contentRange: 'bytes */12\r\nX-Injected: value' }, 400),
    new MediaRangeNotSatisfiableException(Number.POSITIVE_INFINITY),
    new MediaRangeNotSatisfiableException(Number.MAX_SAFE_INTEGER + 1),
  ])('does not propagate arbitrary/unsafe error metadata as response headers', (error) => {
    const response = caught(error);
    expect(response.setHeader.mock.calls.some(([name]) => name === 'Content-Range' || name === 'Accept-Ranges')).toBe(false);
    expect(response.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });
});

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

  it('answers 503 when the owner service is not deployed at all', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({
      url: '/api/operations-ledger/events',
      method: 'GET',
    });

    // Nest's TCP client rejects with the raw socket error when the Service has
    // no Endpoints, i.e. the operator disabled the service in Helm values.
    filter.catch(
      Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:7013'), {
        code: 'ECONNREFUSED',
        syscall: 'connect',
      }),
      host as never,
    );

    expect(host.response.setHeader).toHaveBeenCalledWith('Retry-After', '1');
    expect(host.response.status).toHaveBeenCalledWith(503);
    const problem = host.response.json.mock.calls[0][0];
    expect(problem.status).toBe(503);
    expect(problem.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(problem)).not.toContain('10.0.0.1');
  });

  it('answers 503 when an owner service relays that its own downstream is absent', () => {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({
      url: '/api/lpr/visit-sessions/v1/decision',
      method: 'POST',
    });

    // Shape produced by Nest's BaseRpcExceptionFilter for an unrecognised
    // error: the `code` is dropped and `status` is the literal 'error'.
    filter.catch(
      { status: 'error', message: 'connect ECONNREFUSED 10.0.0.2:7013' },
      host as never,
    );

    expect(host.response.status).toHaveBeenCalledWith(503);
    const problem = host.response.json.mock.calls[0][0];
    expect(problem.status).toBe(503);
    expect(JSON.stringify(problem)).not.toContain('10.0.0.2');
  });
});

/**
 * The `code` on an `HttpException` was DROPPED here, and that is the bug this block exists for.
 *
 * `OidcGuard` throws `ForbiddenException({ code: 'tenant_suspended' })`, the `/signaling` backend
 * recognises a suspension by exactly that code, and this filter's `HttpException` branch built its
 * problem body without one — so the enforcement was minted at one end of the wire and never arrived
 * at the other. The tests on both sides passed because both sides asserted against hand-written
 * bodies containing the code. Nothing asserted the bytes.
 *
 * The artifact below is the joint. This block RENDERS the real filter output and compares it to a
 * committed file; `services/signaling/src/principal-permissions.spec.ts` READS that same file as its
 * response body. Change the shape and the first test fails; regenerate the file to make it pass and
 * the second test is now consuming the new shape. Neither half can drift alone.
 */
describe('the wire shape a suspended customer produces', () => {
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

  function renderSuspensionRefusal() {
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/iam/me', method: 'GET' });
    filter.catch(tenantSuspendedException(), host as never);
    return {
      status: host.response.status.mock.calls[0][0] as number,
      body: host.response.json.mock.calls[0][0] as Record<string, unknown>,
    };
  }

  it('carries the stable code, because the far end branches on it', () => {
    const { status, body } = renderSuspensionRefusal();
    expect(status).toBe(403);
    expect(body.code).toBe('tenant_suspended');
  });

  it('does NOT carry a code on a 5xx, where it could be a driver value rather than a reason', () => {
    // The existing 5xx scrub covers the RPC branch. This is the HttpException branch, which is a
    // different code path and was not covered: a controller that wraps an `ECONNREFUSED` into a 500
    // with the syscall code attached would otherwise publish our infrastructure to the caller.
    const filter = new ProblemDetailsFilter(appI18n);
    const host = httpArgumentsHost({ url: '/api/whatever', method: 'GET' });

    filter.catch(
      new InternalServerErrorException({
        code: 'ECONNREFUSED',
        message: 'upstream 10.0.0.7 refused',
      }),
      host as never,
    );

    const body = host.response.json.mock.calls[0][0];
    expect(body.status).toBe(500);
    expect(body.code).toBeUndefined();
  });

  it.each([500, 501, 502, 503, 599])(
    'scrubs the code on %i, not only on 500',
    (status) => {
      // `status >= 500` narrowed to `status === 500` passes a test that only ever sends 500, and a
      // 502 relaying an upstream driver code would then publish it. The whole band, cheaply.
      const filter = new ProblemDetailsFilter(appI18n);
      const host = httpArgumentsHost({ url: '/api/whatever', method: 'GET' });

      filter.catch(
        new HttpException(
          { code: 'ECONNREFUSED', message: 'upstream' },
          status,
        ),
        host as never,
      );

      expect(host.response.json.mock.calls[0][0].code).toBeUndefined();
    },
  );

  it('matches the artifact signaling parses, byte for byte', () => {
    const { body } = renderSuspensionRefusal();
    const artifactPath = resolve(
      __dirname,
      '../../../signaling/src/testdata/gateway-tenant-suspended-403.json',
    );
    const rendered = `${JSON.stringify(body, null, 2)}\n`;
    // Regenerate with: node -e "..." — or simply copy the received value into the file. The point
    // of the comparison is that it CANNOT be regenerated silently: the signaling test reads the
    // same shape, so a schema change has to be accepted on both sides in one commit. Normalize
    // checkout-specific CRLF conversion so Windows does not report a false artifact mismatch.
    expect(rendered.replace(/\r\n/g, '\n')).toBe(
      readFileSync(artifactPath, 'utf8').replace(/\r\n/g, '\n'),
    );
  });
});
