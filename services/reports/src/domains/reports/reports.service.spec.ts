import { ReportsDomainService } from './reports.service';
import type { ReportSettingsService } from '../../services/report-settings.service';
import type { ReportsService } from '../../services/reports.service';
import type { DeliveryOutboxService } from '../../services/delivery-outbox.service';

function createService(reportSettings: object, reports: object, deliveryOutbox: object = {}) {
  return new ReportsDomainService(
    reportSettings as unknown as ReportSettingsService,
    reports as unknown as ReportsService,
    deliveryOutbox as unknown as DeliveryOutboxService,
  );
}

describe('ReportsDomainService', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    jest.restoreAllMocks();
  });

  it('returns Arabic display text from localized template data', async () => {
    const reportSettings = {
      getEmails: jest.fn(),
      setEmails: jest.fn(),
    };
    const reports = {
      aggregate: jest.fn(async () => ({ alerts: [], occupancy: [], uptime: [] })),
      buildTemplateData: jest.fn(async () => ({
        summary: {
          status: 'لقطة تشغيلية',
          text: 'هذا ملخص عربي مولّد لتقرير التشغيل.',
        },
      })),
    };
    const service = createService(reportSettings, reports);

    const result = await service.summary({
      internalToken: 'test-token',
      tenantId: 'tenant-1',
      locale: 'ar',
      site: 'site-a',
      windowMs: 60_000,
    });

    expect(result.display.locale).toBe('ar');
    expect(result.display.direction).toBe('rtl');
    expect(result.display.text).toBe('هذا ملخص عربي مولّد لتقرير التشغيل.');
    expect(result).not.toHaveProperty('summary');
    expect(reports.aggregate).not.toHaveBeenCalled();
    expect(reports.buildTemplateData).toHaveBeenCalledWith(
      60_000,
      'site-a',
      'tenant-1',
      expect.objectContaining({ locale: 'ar' }),
      expect.objectContaining({
        tenantId: 'tenant-1',
        site: 'site-a',
        locale: 'ar',
      }),
    );
  });

  it('returns enterprise HTML from the canonical template-html seam', async () => {
    const reportSettings = {
      getEmails: jest.fn(),
      setEmails: jest.fn(),
    };
    const reports = {
      buildTemplateHtml: jest.fn(async () => '<!doctype html><html><body>ok</body></html>'),
    };
    const service = createService(reportSettings, reports);

    const result = await service.templateHtml({
      internalToken: 'test-token',
      tenantId: 'tenant-1',
      locale: 'en',
      site: 'site-a',
      windowMs: 60_000,
    });

    expect(result).toEqual({ html: '<!doctype html><html><body>ok</body></html>' });
    expect(reports.buildTemplateHtml).toHaveBeenCalledWith(
      60_000,
      'site-a',
      'tenant-1',
      expect.objectContaining({ locale: 'en' }),
      expect.objectContaining({
        tenantId: 'tenant-1',
        site: 'site-a',
        locale: 'en',
      }),
    );
  });

  it('uses stored report recipients when run is requested without explicit recipients', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => ['oarlanzeraz@gmail.com']),
      setEmails: jest.fn(),
    };
    const reports = {
      run: jest.fn(async () => ({ ok: true })),
    };
    const service = createService(reportSettings, reports);

    await service.run({
      internalToken: 'test-token',
      tenantId: 'tenant-1',
      email: true,
      site: 'site-a',
      windowMs: 60_000,
      context: {
        source: 'mobile-dashboard',
        trigger: 'explicit-user-action',
        reason: 'operator-requested',
        requestedBy: 'admin@example.com',
      },
    });

    expect(reportSettings.getEmails).toHaveBeenCalledWith('tenant-1');
    expect(reports.run).toHaveBeenCalledWith(
      60_000,
      'site-a',
      true,
      'tenant-1',
      ['oarlanzeraz@gmail.com'],
      expect.objectContaining({
        email: true,
        tenantId: 'tenant-1',
      }),
      expect.objectContaining({
        tenantId: 'tenant-1',
        site: 'site-a',
        source: 'mobile-dashboard',
        trigger: 'explicit-user-action',
        reason: 'operator-requested',
        requestedBy: 'admin@example.com',
      }),
      expect.objectContaining({
        tenantId: 'tenant-1',
        source: 'authenticated-tenant-context',
      }),
    );
  });

  it('rejects email delivery when tenant settings have no configured recipients', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => []),
      setEmails: jest.fn(),
    };
    const reports = {
      run: jest.fn(async () => ({ ok: true })),
    };
    const service = createService(reportSettings, reports);

    await expect(
      service.run({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        email: true,
        site: 'site-a',
        windowMs: 60_000,
      }),
    ).rejects.toThrow('Report email delivery requires at least one configured recipient');

    expect(reports.run).not.toHaveBeenCalled();
  });

  it('rejects an explicit email request that opts out of configured recipients', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => ['ops@example.com']),
      setEmails: jest.fn(),
    };
    const reports = {
      run: jest.fn(async () => ({ ok: true })),
    };
    const service = createService(reportSettings, reports);

    await expect(
      service.run({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        email: true,
        site: 'site-a',
        windowMs: 60_000,
        delivery: {
          email: {
            enabled: true,
            useConfiguredRecipients: false,
          },
        },
      }),
    ).rejects.toThrow('Report email delivery requires at least one configured recipient');

    expect(reportSettings.getEmails).not.toHaveBeenCalled();
    expect(reports.run).not.toHaveBeenCalled();
  });

  it('accepts expanded report settings without breaking emails-only callers', async () => {
    const reportSettings = {
      getEmails: jest.fn(),
      setSettings: jest.fn(
        async (_tenantId: string, settings: Record<string, unknown>) => settings,
      ),
    };
    const reports = {
      aggregate: jest.fn(async () => ({ alerts: [], occupancy: [], uptime: [] })),
      buildTemplateData: jest.fn(),
      run: jest.fn(),
    };
    const service = createService(reportSettings, reports);

    const result = await service.reportSettingsSet({
      internalToken: 'test-token',
      tenantId: 'tenant-1',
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
          enabled: true,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: false,
        },
      },
    });

    expect(reportSettings.setSettings).toHaveBeenCalledWith(
      'tenant-1',
      expect.objectContaining({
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
            enabled: true,
            recipients: ['ops@example.com'],
            useConfiguredRecipients: false,
          },
        },
      }),
    );
    expect(result).toMatchObject({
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
          enabled: true,
          recipients: ['ops@example.com'],
          useConfiguredRecipients: false,
        },
      },
    });
  });

  it('rejects ad hoc recipients that are not preconfigured for the tenant', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => ['ops@example.com']),
      setEmails: jest.fn(),
    };
    const reports = {
      run: jest.fn(async () => ({ ok: true })),
    };
    const service = createService(reportSettings, reports);

    await expect(
      service.run({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        email: true,
        recipients: ['external@example.com'],
        site: 'site-a',
        windowMs: 60_000,
      }),
    ).rejects.toThrow('Ad hoc report recipients must already be configured for this tenant');
    expect(reports.run).not.toHaveBeenCalled();
  });

  it('rejects uploaded attachments that are not valid PDFs before storage or email delivery', async () => {
    const reportSettings = {
      getEmails: jest.fn(async () => ['ops@example.com']),
      setEmails: jest.fn(),
    };
    const reports = {
      storePdf: jest.fn(async () => 'https://files/report.pdf'),
      sendAttachmentOnlyEmail: jest.fn(async () => undefined),
    };
    const service = createService(reportSettings, reports);

    await expect(
      service.upload({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        email: true,
        pdfBase64: Buffer.from('not-a-pdf').toString('base64'),
        filename: 'report.pdf',
        site: 'site-a',
      }),
    ).rejects.toThrow('Uploaded report must be a valid PDF document');
    expect(reports.storePdf).not.toHaveBeenCalled();
    expect(reports.sendAttachmentOnlyEmail).not.toHaveBeenCalled();
  });

  it('lists report delivery proof only inside the authenticated tenant', async () => {
    const deliveryOutbox = {
      listForTenant: jest.fn(async () => [{ id: 'delivery-1' }]),
    };
    const service = createService({}, {}, deliveryOutbox);

    await expect(
      service.listNotificationDeliveries({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        sourceDomain: 'reports',
        sourceId: 'report-run-1',
        channel: 'email',
        provider: 'smtp',
        status: 'sent',
      }),
    ).resolves.toEqual({ data: [{ id: 'delivery-1' }] });
    expect(deliveryOutbox.listForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      sourceDomain: 'reports',
      sourceId: 'report-run-1',
      deliveryJobId: undefined,
      channel: 'email',
      provider: 'smtp',
      status: 'sent',
    });
  });

  it('requeues retryable report deliveries inside the authenticated tenant', async () => {
    const deliveryOutbox = {
      retryForTenant: jest.fn(async () => ({ modifiedCount: 1 })),
    };
    const service = createService({}, {}, deliveryOutbox);

    await expect(
      service.retryNotificationDeliveries({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        sourceDomain: 'reports',
        sourceId: 'report-run-1',
        deliveryJobId: 'job-1',
      }),
    ).resolves.toEqual({ modifiedCount: 1 });
    expect(deliveryOutbox.retryForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      sourceDomain: 'reports',
      sourceId: 'report-run-1',
      deliveryJobId: 'job-1',
      retryAfter: expect.any(Date),
    });
  });

  it('resends report deliveries through the same tenant-scoped requeue path', async () => {
    const deliveryOutbox = {
      retryForTenant: jest.fn(async () => ({ modifiedCount: 1 })),
    };
    const service = createService({}, {}, deliveryOutbox);

    await expect(
      service.resendNotificationDeliveries({
        internalToken: 'test-token',
        tenantId: 'tenant-1',
        sourceDomain: 'reports',
        sourceId: 'report-run-1',
        deliveryJobId: 'job-1',
      }),
    ).resolves.toEqual({ modifiedCount: 1 });
    expect(deliveryOutbox.retryForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      sourceDomain: 'reports',
      sourceId: 'report-run-1',
      deliveryJobId: 'job-1',
      retryAfter: expect.any(Date),
    });
  });
  it('derives a stable tenant-scoped report run id from the request idempotency key', () => {
    const service = createService({}, {});
    const build = (
      service as unknown as {
        buildExecutionContext: (input: {
          tenantId: string;
          windowMs: number;
          site: string;
          idempotencyKey?: string;
        }) => { reportRunId: string };
      }
    ).buildExecutionContext.bind(service);
    const first = build({
      tenantId: 'tenant-1',
      windowMs: 60_000,
      site: 'all',
      idempotencyKey: 'send-report-42',
    });
    const replay = build({
      tenantId: 'tenant-1',
      windowMs: 60_000,
      site: 'all',
      idempotencyKey: 'send-report-42',
    });
    const otherTenant = build({
      tenantId: 'tenant-2',
      windowMs: 60_000,
      site: 'all',
      idempotencyKey: 'send-report-42',
    });

    expect(replay.reportRunId).toBe(first.reportRunId);
    expect(otherTenant.reportRunId).not.toBe(first.reportRunId);
    expect(first.reportRunId).toMatch(/^RPT-tenant1-IDEM-[a-f0-9]{24}$/);
  });
});
