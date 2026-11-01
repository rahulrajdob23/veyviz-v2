import 'reflect-metadata';
import { reportGenerationQueueSchema } from '@veyviz/contracts/dist/report-generation-scope';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import {
  ReportRecipientsSchema,
  RunReportSchema,
  ReportPreviewSchema,
  ReportTemplateDataSchema,
  ReportsController,
} from './reports.controller';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { reportArtifactHistoryQuerySchema } from '@veyviz/contracts/dist/report-artifact-access';

describe('REPORT-WEBGPU-001 template-data request boundary', () => {
  const request = { windowMs: 60_000, site: 'site-a', timezone: 'UTC', idempotencyKey: 'browser-report-001',
    browserSummary: { phase: 'commit' as const, reportRunId: 'prepared-run', factIds: ['C-001', 'C-002'] } };
  it('forwards only the additive POST browser request under the existing permission', async () => {
    const reports = { templateData: jest.fn().mockResolvedValue({}) };
    const controller = new ReportsController(reports as never, {} as never);
    const principal = { sub: 'viewer-a' }; const httpRequest = { user: principal, ip: '127.0.0.1' } as never;
    await controller.templateData(ReportTemplateDataSchema.parse(request), 'tenant-a', httpRequest);
    expect(reports.templateData).toHaveBeenCalledWith(60_000, 'site-a', 'tenant-a', 'browser-report-001', 'UTC', request.browserSummary, principal, '127.0.0.1');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.templateData)).toEqual(['report.template_data.read']);
    expect(ReportPreviewSchema.safeParse(request).success).toBe(false);
  });
  it.each([
    { ...request, idempotencyKey: undefined },
    { ...request, browserSummary: { phase: 'commit', factIds: ['C-001', 'C-002'] } },
    { ...request, browserSummary: { ...request.browserSummary, text: 'Invented facts' } },
    { ...request, browserSummary: { ...request.browserSummary, metrics: { count: 99 } } },
    { ...request, browserSummary: { phase: 'prepare', factIds: ['C-001'] } },
    { ...request, browserSummary: { ...request.browserSummary, reportRunId: '../foreign' } },
  ])('rejects unbound selection/prose/metrics at the HTTP boundary (%j)', input => {
    expect(ReportTemplateDataSchema.safeParse(input).success).toBe(false);
  });
});

describe('original report artifact routes', () => {
  it('requires summary permission for all three access doors and forwards current principal/IP', async () => {
    for (const method of ['artifactHistory', 'artifactDownload', 'artifactRefresh'] as const) {
      expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype[method])).toEqual(['report.summary.read']);
    }
    const user = {sub: 'viewer-a'};
    const request = {user, ip: '127.0.0.1'} as never;
    const metadata = {reportId: 'run-a', filename: 'original.pdf', contentType: 'application/pdf',
      version: 'a'.repeat(64), sizeBytes: 12, generatedAt: '2026-10-02T00:00:00.000Z'};
    const reports = {artifactHistory: jest.fn().mockResolvedValue({data: [metadata]}),
      artifactRead: jest.fn().mockResolvedValue(metadata)};
    const controller = new ReportsController(reports as never, {} as never);
    await controller.artifactHistory('tenant-a', request, {});
    expect(reports.artifactHistory).toHaveBeenCalledWith('tenant-a', user, '127.0.0.1', undefined);
    await controller.artifactHistory('tenant-a', request, {site: 'site-a'});
    expect(reports.artifactHistory).toHaveBeenLastCalledWith('tenant-a', user, '127.0.0.1', 'site-a');
    const refreshed = await controller.artifactRefresh('run-a', 'tenant-a', request, {}, {});
    expect(reports.artifactRead).toHaveBeenCalledWith('tenant-a', 'run-a', false, user, '127.0.0.1');
    expect(refreshed.href).toBe('/web-api/reports/run-a/artifact');
    reports.artifactRead.mockResolvedValue({...metadata, bytes: Buffer.from('%PDF-original')} as never);
    const pdf = await controller.artifactDownload('run-a', 'tenant-a', request, {});
    expect(pdf.getStream()).toBeDefined();
    expect(reports.artifactRead).toHaveBeenLastCalledWith('tenant-a', 'run-a', true, user, '127.0.0.1');
  });
});

it('accepts only a bounded logical site history selector', () => {
  expect(reportArtifactHistoryQuerySchema.parse({site: 'site-a'})).toEqual({site: 'site-a'});
  expect(reportArtifactHistoryQuerySchema.parse({site: 'all'})).toEqual({site: 'all'});
  for (const query of [{site: 'site/path'}, {site: ''}, {allowedCameraIds: ['registry-a']}, {site: 'x'.repeat(257)}]) {
    expect(() => reportArtifactHistoryQuerySchema.parse(query)).toThrow();
  }
});

describe('ReportRecipientsSchema', () => {
  it('accepts bounded preview identity and rejects unsupported scope or identity fields', () => {
    expect(ReportPreviewSchema.parse({ windowMs: '60000', site: 'site-a', idempotencyKey: 'preview-123' })).toEqual({
      windowMs: 60_000, site: 'site-a', idempotencyKey: 'preview-123',
    });
    for (const key of ['short', 'a'.repeat(201)]) {
      expect(() => ReportPreviewSchema.parse({ idempotencyKey: key })).toThrow();
    }
    expect(() => ReportPreviewSchema.parse({ reportRunId: 'arbitrary-run' })).toThrow();
    expect(() => ReportPreviewSchema.parse({ windowMs: 0 })).toThrow();
    expect(() => ReportPreviewSchema.parse({ site: 's'.repeat(121) })).toThrow();
  });
  it('accepts a bounded report retry key while rejecting unknown fields', () => {
    expect(
      RunReportSchema.parse({
        idempotencyKey: 'report-retry-123',
        email: false,
      }).idempotencyKey,
    ).toBe('report-retry-123');
    expect(() => RunReportSchema.parse({ idempotencyKey: 'short' })).toThrow();
    expect(() => RunReportSchema.parse({ unknown: true })).toThrow();
    expect(RunReportSchema.parse({ site: 'site-a' }).site).toBe('site-a');
  });
  it('keeps legacy emails-only payloads backward compatible', () => {
    expect(
      ReportRecipientsSchema.parse({
        emails: ['Ops@Example.com', 'ops@example.com'],
      }),
    ).toEqual({
      emails: ['ops@example.com'],
      delivery: {
        email: {
          enabled: true,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: true,
        },
      },
    });
  });

  it('preserves normalized explicit site assignments without supplying defaults on legacy writes', () => {
    const input = { emails: ['Ops@Example.com'], delivery: { email: {
      recipientSites: [{ email: 'Ops@Example.com', siteIds: ['site-b', 'site-a', 'site-a'] }],
    } } };
    expect(ReportRecipientsSchema.parse(input).delivery?.email?.recipientSites).toEqual([
      { email: 'ops@example.com', siteIds: ['site-a', 'site-b'] },
    ]);
    expect(ReportRecipientsSchema.parse(input).delivery?.email).not.toHaveProperty('enabled');
    expect(ReportRecipientsSchema.parse(input).delivery?.email).not.toHaveProperty('useConfiguredRecipients');
    expect(ReportRecipientsSchema.parse({...input, delivery: {email: {
      ...input.delivery.email, enabled: false, useConfiguredRecipients: false,
    }}}).delivery?.email).toMatchObject({enabled: false, useConfiguredRecipients: false});
    expect(ReportRecipientsSchema.parse({ emails: ['ops@example.com'] }).delivery?.email)
      .not.toHaveProperty('recipientSites');
    for (const siteIds of [['all'], ['*'], ['site/path']]) {
      expect(() => ReportRecipientsSchema.parse({ ...input, delivery: { email: {
        recipientSites: [{ email: 'ops@example.com', siteIds }],
      } } })).toThrow();
    }
    expect(() => ReportRecipientsSchema.parse({ ...input, delivery: { email: {
      recipientSites: [{ email: 'ops@example.com', siteIds: [] }, { email: 'OPS@example.com', siteIds: [] }],
    } } })).toThrow();
  });

  it('accepts expanded settings fields without dropping delivery metadata', () => {
    expect(
      ReportRecipientsSchema.parse({
        emails: ['ops@example.com'],
        locale: ' en-US ',
        timezone: ' Asia/Calcutta ',
        schedule: {
          enabled: true,
          cron: ' 0 8 * * 1 ',
          timezone: ' Asia/Calcutta ',
        },
        templateMetadata: {
          title: 'Weekly summary',
        },
        delivery: {
          email: {
            enabled: false,
            recipients: ['ops@example.com'],
            useConfiguredRecipients: false,
          },
        },
      }),
    ).toEqual({
      emails: ['ops@example.com'],
      locale: 'en-US',
      timezone: 'Asia/Calcutta',
      schedule: {
        enabled: true,
        cron: '0 8 * * 1',
        timezone: 'Asia/Calcutta',
      },
      templateMetadata: {
        title: 'Weekly summary',
      },
      delivery: {
        email: {
          enabled: false,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: false,
        },
      },
    });
  });

  it('rejects oversized template metadata payloads', () => {
    const templateMetadata = Object.fromEntries(
      Array.from({ length: 21 }, (_, index) => [
        `key${index}`,
        `value-${index}`,
      ]),
    );

    expect(() => ReportRecipientsSchema.parse({ templateMetadata })).toThrow(
      'templateMetadata cannot contain more than 20 keys',
    );
  });
});

describe('ReportsController', () => {
  it('keeps summary strict when preview accepts a key, and forwards POST preview keys', async () => {
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, ReportsController, 'summary');
    const body = Object.values(args).find((arg: any) => arg.index === 0) as any;
    expect(() => body.pipes[0].transform({ windowMs: 60_000, idempotencyKey: 'preview-123' }, { type: 'body' })).toThrow();
    const input = { windowMs: 60_000, site: 'site-a', idempotencyKey: 'preview-123' };
    const principal = { sub: 'viewer-a' }; const request = { user: principal, ip: '127.0.0.1' } as never;
    await controller.templateData(input, 'tenant-1', request);
    await controller.templateHtml(input, 'tenant-1', request);
    expect(reports.templateData).toHaveBeenCalledWith(60_000, 'site-a', 'tenant-1', 'preview-123', undefined, undefined, principal, '127.0.0.1');
    expect(reports.templateHtml).toHaveBeenCalledWith(60_000, 'site-a', 'tenant-1', 'preview-123', undefined, principal, '127.0.0.1');
  });
  const reports = {
    run: jest.fn(async () => ({ ok: true })),
    listDeliveries: jest.fn(async () => ({ data: [] })),
    retryDeliveries: jest.fn(async () => ({ modifiedCount: 1 })),
    templateData: jest.fn(async () => ({ data: true })),
    templateHtml: jest.fn(async () => ({ html: '<html></html>' })),
    upload: jest.fn(async () => ({ ok: true })),
  };
  const reportSettings = {
    getSettings: jest.fn(async () => ({
      emails: ['ops@example.com'],
      delivery: {
        email: {
          enabled: true,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: true,
        },
      },
    })),
  };
  const controller = new ReportsController(
    reports as any,
    reportSettings as any,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('keeps report operations behind human report roles plus route permissions', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ReportsController)).toEqual([
      'admin',
      'viewer',
    ]);
    expect(
      Reflect.getMetadata(ROLES_KEY, ReportsController.prototype.setRecipients),
    ).toEqual(['admin']);

    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.runNow),
    ).toEqual(['report.jobs.execute']);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.summary),
    ).toEqual(['report.summary.read']);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.upload),
    ).toEqual(['report.uploads.write']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ReportsController.prototype.templateDataPreview,
      ),
    ).toEqual(['report.template_data.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ReportsController.prototype.templateData,
      ),
    ).toEqual(['report.template_data.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ReportsController.prototype.templateHtml,
      ),
    ).toEqual(['report.template_data.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ReportsController.prototype.templateHtmlPreview,
      ),
    ).toEqual(['report.template_data.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ReportsController.prototype.getRecipients,
      ),
    ).toEqual(['report.recipients.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ReportsController.prototype.setRecipients,
      ),
    ).toEqual(['report.recipients.configure']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ReportsController.prototype.deliveries,
      ),
    ).toEqual(['report.summary.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        ReportsController.prototype.retryDeliveries,
      ),
    ).toEqual(['report.jobs.execute']);
  });

  it('forwards explicit recipients without owning recipient policy', async () => {
    const body = {
      email: true,
      recipients: ['ops@example.com'],
      delivery: {
        email: {
          enabled: true,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: true,
        },
      },
    };

    await expect(
      controller.runNow(body as any, 'tenant-1', {
        user: { sub: 'requester-1' },
      } as any),
    ).resolves.toEqual({ ok: true });
    expect(reportSettings.getSettings).not.toHaveBeenCalled();
    expect(reports.run).toHaveBeenCalledWith('tenant-1', {
      ...body,
      context: { requestedBy: 'requester-1' },
    }, { sub: 'requester-1' }, undefined);
  });

  it('forwards upload recipients to reports-service for policy enforcement', async () => {
    const body = {
      pdfBase64: 'ZmFrZS1wZGYtYmluYXJ5',
      delivery: {
        email: {
          enabled: true,
          recipients: ['external@example.com'],
          useConfiguredRecipients: false,
        },
      },
    };

    await expect(controller.upload(body as any, 'tenant-1')).resolves.toEqual({
      ok: true,
    });
    expect(reportSettings.getSettings).not.toHaveBeenCalled();
    expect(reports.upload).toHaveBeenCalledWith('tenant-1', body);
  });

  it('proxies template preview requests through the canonical template-data path', async () => {
    await expect(
      controller.templateDataPreview(
        { windowMs: 3600000, site: 'north', idempotencyKey: 'preview-123' } as any,
        'tenant-1',
        { user: { sub: 'viewer-a' }, ip: '127.0.0.1' } as never,
      ),
    ).resolves.toEqual({ data: true });
    expect(reports.templateData).toHaveBeenCalledWith(
      3600000,
      'north',
      'tenant-1',
      'preview-123',
      undefined,
      undefined,
      { sub: 'viewer-a' },
      '127.0.0.1',
    );
  });

  it('proxies enterprise HTML preview requests through the canonical template-html path', async () => {
    await expect(
      controller.templateHtmlPreview(
        { windowMs: 3600000, site: 'north', idempotencyKey: 'preview-123' } as any,
        'tenant-1',
        { user: { sub: 'viewer-a' }, ip: '127.0.0.1' } as never,
      ),
    ).resolves.toEqual({ html: '<html></html>' });
    expect(reports.templateHtml).toHaveBeenCalledWith(
      3600000,
      'north',
      'tenant-1',
      'preview-123',
      undefined,
      { sub: 'viewer-a' },
      '127.0.0.1',
    );
  });

  it('exposes tenant-scoped report delivery proof by report id', async () => {
    await expect(
      controller.deliveries(
        'report-run-1',
        { channel: 'email', provider: 'smtp', status: 'sent' } as any,
        'tenant-1',
      ),
    ).resolves.toEqual({ data: [] });
    expect(reports.listDeliveries).toHaveBeenCalledWith('tenant-1', {
      sourceId: 'report-run-1',
      channel: 'email',
      provider: 'smtp',
      status: 'sent',
    });
  });

  it('retries delivery for the authenticated tenant without regenerating the report', async () => {
    await expect(
      controller.retryDeliveries('report-run-1', 'tenant-1'),
    ).resolves.toEqual({ modifiedCount: 1 });
    expect(reports.retryDeliveries).toHaveBeenCalledWith(
      'tenant-1',
      'report-run-1',
    );
    expect(reports.run).not.toHaveBeenCalled();
  });
});

it('accepts a chosen IANA timezone only for preview and generation; invalid/array values fail before RPC', () => {
  for (const schema of [ReportPreviewSchema, RunReportSchema]) {
    expect(schema.parse({ timezone: ' America/New_York ' })).toMatchObject({ timezone: 'America/New_York' });
    for (const timezone of ['Invalid/Nowhere', '', ['UTC'], 'a'.repeat(121)]) expect(() => schema.parse({ timezone })).toThrow();
  }
});


describe('report generation request routes', () => {
  const input = { idempotencyKey: 'request-001', site: 'site-a', from: '2026-10-01T00:00:00.000Z',
    to: '2026-10-02T00:00:00.000Z', timezone: 'UTC', targetRevision: 4 };
  it('requires distinct permissions and forwards the authenticated subject with each request', async () => {
    const reports = { generationRequest: jest.fn().mockResolvedValue({ reportRunId: 'run-a' }) };
    const controller = new ReportsController(reports as never, {} as never);
    const user = { sub: 'user-a' }; const request = { user, ip: '127.0.0.1' } as never;
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.generationQueue)).toEqual(['report.jobs.execute']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.generationRead)).toEqual(['report.template_data.read']);
    expect(Object.getOwnPropertyNames(ReportsController.prototype).indexOf('generationRead'))
      .toBeLessThan(Object.getOwnPropertyNames(ReportsController.prototype).indexOf('artifactDownload'));
    await expect(controller.generationQueue(reportGenerationQueueSchema.parse(input), 'tenant-a', request)).resolves.toEqual({ reportRunId: 'run-a' });
    expect(reports.generationRequest).toHaveBeenLastCalledWith('tenant-a', { operation: 'queue', input }, user, '127.0.0.1');
    await controller.generationRead('run-a', 'tenant-a', request);
    expect(reports.generationRequest).toHaveBeenLastCalledWith('tenant-a', { operation: 'read', reportRunId: 'run-a' }, user, '127.0.0.1');
  });
  it.each(['tenantId', 'generationScope', 'allowedCameraIds', 'principalId'])('rejects forged body field %s', key => {
    expect(reportGenerationQueueSchema.safeParse({ ...input, [key]: 'forged' }).success).toBe(false);
  });
  it('uses a bounded path-safe run identifier pipe', () => {
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, ReportsController, 'generationRead');
    const pipe = Object.values(args as Record<string, { pipes: Array<{ transform: (value: unknown, metadata: unknown) => unknown }> }>)
      .flatMap(arg => arg.pipes ?? [])[0];
    expect(pipe.transform('run-a', { type: 'param' })).toBe('run-a');
    for (const id of ['', '../other', 'a'.repeat(201)]) expect(() => pipe.transform(id, { type: 'param' })).toThrow();
  });
});
