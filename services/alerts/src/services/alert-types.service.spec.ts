import { selectAlertTypeForScope } from '@veyviz/shared/dist/domain/alert-type-scope';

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
