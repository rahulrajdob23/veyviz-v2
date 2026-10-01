import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  ForensicsReportSummaryInternalController,
  ForensicsReportSummaryRequestSchema,
} from './forensics-report-summary.internal.controller';

describe('ForensicsReportSummaryInternalController', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const input = {
    tenantId: 'tenant-a',
    siteRef: 'site-a',
    cameraRefs: ['camera-a'],
    from: '2026-09-11T08:00:00.000Z',
    to: '2026-09-12T08:00:00.000Z',
  };

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'reports-internal-token';
  });

  afterAll(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  function activateGuard(headers: Record<string, string>, user?: unknown) {
    const request = { headers, user };
    return new InternalServiceGuard().canActivate({
      switchToHttp: () => ({ getRequest: () => request }),
    } as never);
  }

  it('exposes only the fixed POST route behind the internal-service guard', () => {
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        ForensicsReportSummaryInternalController,
      ),
    ).toBe('/api/internal/reports/forensics');
    expect(
      Reflect.getMetadata(
        PATH_METADATA,
        ForensicsReportSummaryInternalController.prototype.siteSummary,
      ),
    ).toBe('site-summary');
    expect(
      Reflect.getMetadata(
        METHOD_METADATA,
        ForensicsReportSummaryInternalController.prototype.siteSummary,
      ),
    ).toBe(1); // RequestMethod.POST
    expect(
      Reflect.getMetadata(
        GUARDS_METADATA,
        ForensicsReportSummaryInternalController.prototype.siteSummary,
      ),
    ).toContain(InternalServiceGuard);
  });

  it.each([
    [
      'browser session',
      { authorization: 'Bearer browser-session' },
      { sub: 'viewer' },
    ],
    [
      'admin session',
      { authorization: 'Bearer admin-session' },
      { sub: 'admin', roles: ['admin'] },
    ],
    ['no credentials', {}, undefined],
    ['wrong internal token', { 'x-internal-token': 'wrong' }, undefined],
  ])(
    'denies %s without the fixed internal token',
    async (_label, headers, user) => {
      await expect(
        Promise.resolve().then(() =>
          activateGuard(headers as Record<string, string>, user),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it('allows the Reports service token and rejects caller commands, claims, and tokens in the body', async () => {
    expect(
      activateGuard({ 'x-internal-token': 'reports-internal-token' }),
    ).toBe(true);

    const pipe = new ZodValidationPipe(ForensicsReportSummaryRequestSchema);
    expect(pipe.transform(input, { type: 'body' } as never)).toEqual(input);
    for (const extra of [
      { command: 'forensics.searches.start' },
      { claims: { tenantId: 'tenant-b' } },
      { internalToken: 'caller-selected-jwt' },
    ]) {
      expect(() =>
        pipe.transform({ ...input, ...extra }, { type: 'body' } as never),
      ).toThrow();
    }
  });

  it('delegates only the validated scope and returns the aggregate unchanged', async () => {
    const aggregate = { searches: { total: 2 }, resultCount: 1 };
    const service = {
      reportSiteSummary: jest.fn().mockResolvedValue(aggregate),
    };
    const controller = new ForensicsReportSummaryInternalController(
      service as never,
    );

    await expect(controller.siteSummary(input)).resolves.toBe(aggregate);
    expect(service.reportSiteSummary).toHaveBeenCalledTimes(1);
    expect(service.reportSiteSummary).toHaveBeenCalledWith(input);
  });
});
