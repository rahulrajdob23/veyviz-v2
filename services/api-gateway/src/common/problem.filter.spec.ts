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
});
