import { ReportSettingsService, normalizeReportRecipientEmails } from './report-settings.service';

function createModelMock(existingDoc?: Record<string, unknown>) {
  const execFindOne = jest.fn(async () => existingDoc ?? null);
  const execUpdate = jest.fn(async () => existingDoc ?? null);
  const execExists = jest.fn(async () => (existingDoc ? { _id: 'report-settings' } : null));

  const model = {
    exists: jest.fn(() => ({
      exec: execExists,
    })),
    findOne: jest.fn(() => ({
      lean: jest.fn(() => ({
        exec: execFindOne,
      })),
    })),
    findOneAndUpdate: jest.fn(() => ({
      lean: jest.fn(() => ({
        exec: execUpdate,
      })),
    })),
  };

  return { model, execFindOne, execUpdate, execExists };
}

describe('ReportSettingsService', () => {
  it('normalizes recipient emails deterministically', () => {
    expect(
      normalizeReportRecipientEmails([
        ' Ops@example.com ',
        'ops@example.com',
        'alerts@example.com',
        'not-an-email',
        42,
      ]),
    ).toEqual(['ops@example.com', 'alerts@example.com']);
  });

  it('returns expanded settings when reading stored data', async () => {
    const { model } = createModelMock({
      emails: ['Ops@example.com'],
      delivery: {
        email: {
          enabled: false,
          recipients: ['Ops@example.com', 'alerts@example.com'],
          useConfiguredRecipients: false,
        },
      },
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
    });

    const service = new ReportSettingsService(model as any);
    const settings = await service.getSettings('tenant-1');

    expect(settings).toEqual({
      emails: ['ops@example.com', 'alerts@example.com'],
      delivery: {
        email: {
          enabled: false,
          recipients: ['ops@example.com', 'alerts@example.com'],
          useConfiguredRecipients: false,
        },
      },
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
    });
  });

  it('reports whether a tenant has stored settings', async () => {
    const { model: configuredModel } = createModelMock({
      emails: ['ops@example.com'],
    });
    const configuredService = new ReportSettingsService(configuredModel as any);
    await expect(configuredService.hasSettings('tenant-1')).resolves.toBe(true);

    const { model: emptyModel } = createModelMock();
    const emptyService = new ReportSettingsService(emptyModel as any);
    await expect(emptyService.hasSettings('tenant-1')).resolves.toBe(false);
  });

  it('keeps legacy emails-only updates backward compatible', async () => {
    const { model } = createModelMock();
    const service = new ReportSettingsService(model as any);

    await service.setSettings('tenant-1', {
      emails: ['Ops@example.com', 'alerts@example.com'],
    });

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-1' },
      {
        $set: {
          emails: ['ops@example.com', 'alerts@example.com'],
          delivery: {
            email: {
              enabled: true,
              recipients: ['ops@example.com', 'alerts@example.com'],
              useConfiguredRecipients: true,
            },
          },
        },
      },
      { upsert: true, new: true },
    );
  });

  it('stores the expanded optional settings payload', async () => {
    const { model } = createModelMock();
    const service = new ReportSettingsService(model as any);

    await service.setSettings('tenant-1', {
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

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-1' },
      {
        $set: {
          emails: ['ops@example.com'],
          delivery: {
            email: {
              enabled: false,
              recipients: ['ops@example.com'],
              useConfiguredRecipients: false,
            },
          },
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
        },
      },
      { upsert: true, new: true },
    );
  });

  it('drops template metadata that exceeds the configured bounds', async () => {
    const { model } = createModelMock();
    const service = new ReportSettingsService(model as any);
    const templateMetadata = Object.fromEntries(
      Array.from({ length: 21 }, (_, index) => [`key${index}`, `value-${index}`]),
    );

    await service.setSettings('tenant-1', {
      emails: ['ops@example.com'],
      templateMetadata,
    });

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-1' },
      {
        $set: {
          emails: ['ops@example.com'],
          delivery: {
            email: {
              enabled: true,
              recipients: ['ops@example.com'],
              useConfiguredRecipients: true,
            },
          },
        },
      },
      { upsert: true, new: true },
    );
  });
});
