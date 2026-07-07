import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { ReportRecipientsSchema, ReportsController } from './reports.controller';
import { PERMISSIONS_KEY } from '../../auth/permissions.decorator';
import { ROLES_KEY } from '../../auth/roles.decorator';

describe('ReportRecipientsSchema', () => {
  it('keeps legacy emails-only payloads backward compatible', () => {
    expect(ReportRecipientsSchema.parse({ emails: ['Ops@Example.com', 'ops@example.com'] })).toEqual(
      {
        emails: ['ops@example.com'],
        delivery: {
          email: {
            enabled: true,
            recipients: ['ops@example.com'],
            useConfiguredRecipients: true,
          },
        },
      },
    );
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
      Array.from({ length: 21 }, (_, index) => [`key${index}`, `value-${index}`]),
    );

    expect(() => ReportRecipientsSchema.parse({ templateMetadata })).toThrow(
      'templateMetadata cannot contain more than 20 keys',
    );
  });
});

describe('ReportsController', () => {
  const reports = {
    run: jest.fn(async () => ({ ok: true })),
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
  const controller = new ReportsController(reports as any, reportSettings as any);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('keeps report operations behind human report roles plus route permissions', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ReportsController)).toEqual([
      'admin',
      'viewer',
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, ReportsController.prototype.setRecipients)).toEqual([
      'admin',
    ]);

    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.runNow)).toEqual([
      'report.jobs.execute',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.summary)).toEqual([
      'report.summary.read',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.upload)).toEqual([
      'report.uploads.write',
    ]);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.templateDataPreview),
    ).toEqual(['report.template_data.read']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.templateData)).toEqual([
      'report.template_data.read',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.templateHtml)).toEqual([
      'report.template_data.read',
    ]);
    expect(
      Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.templateHtmlPreview),
    ).toEqual(['report.template_data.read']);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.getRecipients)).toEqual([
      'report.recipients.read',
    ]);
    expect(Reflect.getMetadata(PERMISSIONS_KEY, ReportsController.prototype.setRecipients)).toEqual([
      'report.recipients.configure',
    ]);
  });

  it('allows explicit recipients when they are already configured for the tenant', async () => {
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

    await expect(controller.runNow(body as any, 'tenant-1')).resolves.toEqual({ ok: true });
    expect(reportSettings.getSettings).toHaveBeenCalledWith('tenant-1');
    expect(reports.run).toHaveBeenCalledWith('tenant-1', body);
  });

  it('rejects explicit recipients that are not already configured for the tenant', async () => {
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

    await expect(controller.upload(body as any, 'tenant-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(reportSettings.getSettings).toHaveBeenCalledWith('tenant-1');
    expect(reports.upload).not.toHaveBeenCalled();
  });

  it('proxies template preview requests through the canonical template-data path', async () => {
    await expect(
      controller.templateDataPreview({ windowMs: 3600000, site: 'north' } as any, 'tenant-1'),
    ).resolves.toEqual({ data: true });
    expect(reports.templateData).toHaveBeenCalledWith(3600000, 'north', 'tenant-1');
  });

  it('proxies enterprise HTML preview requests through the canonical template-html path', async () => {
    await expect(
      controller.templateHtmlPreview({ windowMs: 3600000, site: 'north' } as any, 'tenant-1'),
    ).resolves.toEqual({ html: '<html></html>' });
    expect(reports.templateHtml).toHaveBeenCalledWith(3600000, 'north', 'tenant-1');
  });
});
