import { selectAlertTypeForScope } from '@veyviz/shared/dist/domain/alert-type-scope';
import { AlertTypeDefinitionSchema } from '@veyviz/shared/dist/domain/alert-type';

import { AlertTypesService } from './alert-types.service';

type Row = {
  key: string;
  label: string;
  category: 'operational' | 'suspicious';
  scope?: Record<string, string[]>;
};

const row = (label: string, scope?: Record<string, string[]>): Row => ({
  key: 'intrusion',
  label,
  category: 'operational',
  scope,
});

function serviceWith(rows: Row[]) {
  const model = {
    find: jest.fn().mockReturnValue({
      lean: jest.fn().mockResolvedValue(rows),
    }),
  };
  return { service: new AlertTypesService(model as never), model };
}

describe('selectAlertTypeForScope', () => {
  it('treats an empty or absent list as a wildcard', () => {
    const rows = [row('unscoped', { siteIds: [] })];
    expect(
      selectAlertTypeForScope(rows, { siteId: 'site-anything' })?.label,
    ).toBe('unscoped');
    expect(selectAlertTypeForScope([row('no scope key')], {})?.label).toBe(
      'no scope key',
    );
  });

  it('rejects a non-empty list when the context has no value to test', () => {
    const rows = [row('camera scoped', { cameraIds: ['cam-1'] })];
    expect(selectAlertTypeForScope(rows, { siteId: 'site-a' })).toBeNull();
  });

  it('prefers a camera-scoped row over a site-scoped row', () => {
    const rows = [
      row('site row', { siteIds: ['site-a'] }),
      row('camera row', { cameraIds: ['cam-1'] }),
    ];
    expect(
      selectAlertTypeForScope(rows, { siteId: 'site-a', cameraId: 'cam-1' })
        ?.label,
    ).toBe('camera row');
  });

  it('falls back to an unscoped row when no scoped row matches', () => {
    const rows = [
      row('other site', { siteIds: ['site-b'] }),
      row('tenant default'),
    ];
    expect(selectAlertTypeForScope(rows, { siteId: 'site-a' })?.label).toBe(
      'tenant default',
    );
  });

  it('returns null when no row matches', () => {
    const rows = [row('other site', { siteIds: ['site-b'] })];
    expect(selectAlertTypeForScope(rows, { siteId: 'site-a' })).toBeNull();
  });

  it('resolves equal specificity deterministically, first row wins', () => {
    const rows = [
      row('first site row', { siteIds: ['site-a'] }),
      row('second site row', { siteIds: ['site-a'] }),
    ];
    expect(selectAlertTypeForScope(rows, { siteId: 'site-a' })?.label).toBe(
      'first site row',
    );
    expect(
      selectAlertTypeForScope([...rows].reverse(), { siteId: 'site-a' })?.label,
    ).toBe('second site row');
  });
});

describe('AlertTypesService.resolve', () => {
  it('returns the per-site row, not whichever row came back first', async () => {
    const { service, model } = serviceWith([
      row('tenant default'),
      row('site A override', { siteIds: ['site-a'] }),
    ]);

    const resolved = await service.resolve('tenant-a', 'intrusion', {
      siteId: 'site-a',
    });

    expect(resolved?.label).toBe('site A override');
    expect(model.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      key: 'intrusion',
      enabled: { $ne: false },
    });
  });

  it('returns null when nothing is configured for the context', async () => {
    const { service } = serviceWith([
      row('site B only', { siteIds: ['site-b'] }),
    ]);

    await expect(
      service.resolve('tenant-a', 'intrusion', { siteId: 'site-a' }),
    ).resolves.toBeNull();
  });
});

describe('AlertTypesService public definitions', () => {
  function serviceWithDefinitions(rows: Record<string, unknown>[]) {
    const lean = jest.fn().mockResolvedValue(rows);
    const sort = jest.fn().mockReturnValue({ lean });
    const model = { find: jest.fn().mockReturnValue({ sort }) };
    return new AlertTypesService(model as never);
  }

  it('returns a schema-valid legacy watchlist row with absent optional values', async () => {
    const stored = {
      key: 'watchlist_match', label: 'Watchlist match', category: 'suspicious',
      defaultSeverity: 'high', isDefault: true, enabled: true,
      thresholds: null, scope: null, schedule: null, alertTags: null,
      alertTypeKey: null, description: null, notifications: null,
    };
    const original = JSON.parse(JSON.stringify(stored));
    const service = serviceWithDefinitions([stored]);
    const [result] = await service.list('gated-community');

    expect(AlertTypeDefinitionSchema.parse(result)).toMatchObject({
      key: 'watchlist_match', defaultSeverity: 'high', enabled: true,
    });
    for (const key of ['thresholds', 'scope', 'schedule', 'alertTags', 'alertTypeKey', 'description', 'notifications']) {
      expect(result[key as keyof typeof result]).toBeUndefined();
      expect(JSON.parse(JSON.stringify(result))).not.toHaveProperty(key);
    }
    expect(stored).toEqual(original);
  });

  it('removes only the exact retired dwell tuple and uses existing score/default severity behavior', async () => {
    const stored = {
      key: 'ai_rule_dwell_threshold', label: 'Dwell threshold exceeded', category: 'operational',
      defaultSeverity: 'medium', thresholds: { low: 0, medium: 60, high: 300 },
    };
    const service = serviceWithDefinitions([stored]);
    const [result] = await service.list('gated-community');

    expect(AlertTypeDefinitionSchema.safeParse(result).success).toBe(true);
    expect(result.thresholds).toBeUndefined();
    expect(result.defaultSeverity).toBe('medium');
    expect(result.notifications).toBeUndefined();
    expect(service.resolveSeverity(result.thresholds, undefined, { score: 0.9 }, result.defaultSeverity)).toBe('high');
    expect(service.resolveSeverity(result.thresholds, undefined, { score: 0.6 }, result.defaultSeverity)).toBe('medium');
    expect(service.resolveSeverity(result.thresholds, undefined, { dwellSeconds: 300 }, result.defaultSeverity)).toBe('medium');
    expect(service.resolveSeverity(result.thresholds, 'critical', { dwellSeconds: 300 }, result.defaultSeverity)).toBe('critical');
    expect(stored.thresholds).toEqual({ low: 0, medium: 60, high: 300 });
  });

  it('preserves custom settings, empty opt-in policy and unrelated thresholds', async () => {
    const custom = {
      key: 'ai_rule_dwell_threshold', label: 'Custom dwell', category: 'operational',
      description: '', defaultSeverity: 'low', isDefault: false, enabled: false,
      thresholds: { low: 0, medium: 40, high: 90 },
      scope: { siteIds: ['site-1'], cameraIds: ['kgf-studio-cam-04'] },
      schedule: { timezone: 'Asia/Kolkata', windows: [{ days: [1, 2], start: '09:00', end: '17:00' }] },
      alertTags: [], notifications: { email: ['operator@example.com'], notifyOnSeverities: [] },
    };
    const other = { ...custom, key: 'custom_duration', thresholds: { low: 0, medium: 60, high: 300 } };
    const service = serviceWithDefinitions([custom, other]);
    const [result, unrelated] = await service.list('gated-community');

    expect(AlertTypeDefinitionSchema.parse(result)).toEqual(custom);
    expect(result.notifications).toEqual(custom.notifications);
    expect(unrelated.thresholds).toEqual(other.thresholds);
  });
});
