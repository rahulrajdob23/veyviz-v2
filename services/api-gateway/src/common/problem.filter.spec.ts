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
      t: (_key: string) => 'Internal Server Error',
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
