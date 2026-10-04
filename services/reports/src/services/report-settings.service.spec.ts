import { ReportSettingsService, normalizeReportRecipientEmails } from './report-settings.service';

function createModelMock(existingDoc?: Record<string, unknown>) {
  const execFindOne = jest.fn(async () => existingDoc ?? null);
  let stored: Record<string, any> = structuredClone(existingDoc ?? {});
  const execUpdate = jest.fn(async () => stored);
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
    findOneAndUpdate: jest.fn((_filter: unknown, update: Record<string, any>) => {
      for (const [path, value] of Object.entries({
        ...(!Object.keys(stored).length ? update.$setOnInsert : {}), ...update.$set,
      })) {
        const parts = path.split("."); let target = stored;
        for (const part of parts.slice(0, -1)) target = target[part] ??= {};
        target[parts.at(-1)!] = structuredClone(value);
      }
      if (update.$pull) stored.delivery.email.recipientSites =
        (stored.delivery.email.recipientSites ?? []).filter((row: {email: string}) =>
          update.$pull["delivery.email.recipientSites"].email.$nin.includes(row.email));
      return { lean: () => ({exec: execUpdate}) };
    }),
  };

  return { model, execFindOne, execUpdate, execExists };
}

describe('ReportSettingsService', () => {
  it('emails-only saves preserve only unchanged assignments and never assign new addresses', async () => {
    const { model } = createModelMock({ emails: ['ops@example.com', 'removed@example.com'], delivery: { email: {
      recipientSites: [{ email: 'ops@example.com', siteIds: ['site-a'] },
        { email: 'removed@example.com', siteIds: ['site-b'] }],
    } } });
    const service = new ReportSettingsService(model as any);
    const saved = await service.setSettings('tenant-1', { emails: ['ops@example.com', 'new@example.com'] });
    expect(saved.delivery.email.recipientSites).toEqual([{ email: 'ops@example.com', siteIds: ['site-a'] }]);
    expect(model.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty('delivery.email.recipientSites');
    expect(model.findOneAndUpdate.mock.calls[0][1].$pull).toEqual({
      'delivery.email.recipientSites': { email: { $nin: ['ops@example.com', 'new@example.com'] } },
    });
  });

  it('explicit assignments normalize and replace, including an explicit empty revocation', async () => {
    const { model } = createModelMock();
    const service = new ReportSettingsService(model as any);
    const saved = await service.setSettings('tenant-1', { emails: ['ops@example.com'], delivery: { email: {
      recipientSites: [{ email: ' Ops@Example.com ', siteIds: ['site-b', 'site-a', 'site-b'] }],
    } } });
    expect(saved.delivery.email.recipientSites).toEqual([{ email: 'ops@example.com', siteIds: ['site-a', 'site-b'] }]);
    expect(saved.delivery.email.enabled).toBe(false);
    expect(model.findOneAndUpdate.mock.calls[0][1]).not.toHaveProperty('$pull');
    expect((await service.setSettings('tenant-1', { emails: ['ops@example.com'], delivery: { email: {
      recipientSites: [],
    } } })).delivery.email.recipientSites).toEqual([]);
  });

  it('assignment-only edits preserve disabled and selection flags atomically; explicit flags still apply', async () => {
    const { model } = createModelMock({emails: ['ops@example.com'], delivery: {email: {
      enabled: false, useConfiguredRecipients: false, recipients: ['ops@example.com'], recipientSites: [],
    }}});
    const service = new ReportSettingsService(model as any);
    const input = {emails: ['ops@example.com'], delivery: {email: {
      recipientSites: [{email: 'ops@example.com', siteIds: ['site-a']}],
    }}};
    const saved = await service.setSettings('tenant-1', input);
    expect(saved.delivery.email).toMatchObject({enabled: false, useConfiguredRecipients: false});
    expect(model.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty('delivery.email.enabled');
    expect(model.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty('delivery.email.useConfiguredRecipients');
    expect((await service.setSettings('tenant-1', {...input, delivery: {email: {
      ...input.delivery.email, enabled: true, useConfiguredRecipients: true,
    }}})).delivery.email).toMatchObject({enabled: true, useConfiguredRecipients: true});
  });

  it.each([
    [{ email: 'other@example.com', siteIds: ['site-a'] }],
    [{ email: 'ops@example.com', siteIds: ['all'] }],
    [{ email: 'ops@example.com', siteIds: ['*'] }],
    [{ email: 'ops@example.com', siteIds: ['site-a'] }, { email: 'Ops@Example.com', siteIds: ['site-b'] }],
  ])('refuses malformed or unconfigured assignments before writing: %j', async (...rows) => {
    const { model } = createModelMock();
    const service = new ReportSettingsService(model as any);
    await expect(service.setSettings('tenant-1', { emails: ['ops@example.com'], delivery: { email: {
      recipientSites: rows,
    } } })).rejects.toThrow('Report recipient site assignments');
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });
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
          recipientSites: [],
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
          "delivery.email.enabled": true,
          "delivery.email.recipients": ['ops@example.com', 'alerts@example.com'],
          "delivery.email.useConfiguredRecipients": true,
        },
        $pull: { "delivery.email.recipientSites": { email: { $nin: ['ops@example.com', 'alerts@example.com'] } } },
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
          "delivery.email.enabled": false,
          "delivery.email.recipients": ['ops@example.com'],
          "delivery.email.useConfiguredRecipients": false,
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
        $pull: { "delivery.email.recipientSites": { email: { $nin: ['ops@example.com'] } } },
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
          "delivery.email.enabled": true,
          "delivery.email.recipients": ['ops@example.com'],
          "delivery.email.useConfiguredRecipients": true,
        },
        $pull: { "delivery.email.recipientSites": { email: { $nin: ['ops@example.com'] } } },
      },
      { upsert: true, new: true },
    );
  });
});
