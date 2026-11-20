import type { AlertTypeEntity } from '../models/alert-type.model';
import { typeSemanticRevision } from '../response-policy/alert-type-catalog-selection';
import { AlertTypesService } from './alert-types.service';

describe('configured customer event catalog owner', () => {
  const configured = (id: string, cameraId: string, key: string): AlertTypeEntity => ({
    id, tenantId: 'tenant-a', key, label: `Configured ${id}`, category: 'operational',
    enabled: true, defaultSeverity: 'high', scope: { cameraIds: [cameraId], siteIds: ['site-a'] },
    policyOwner: `rule-${id}`,
  });

  function owner(rows: AlertTypeEntity[]) {
    const limit = jest.fn(), maxTimeMS = jest.fn();
    const find = jest.fn((query: { tenantId: string; key: string }) => {
      const chain = {
        limit: limit.mockImplementation(() => chain),
        maxTimeMS: maxTimeMS.mockImplementation(() => chain),
        lean: () => ({ exec: async () => rows.filter(row => row.tenantId === query.tenantId && row.key === query.key) }),
      };
      return chain;
    });
    return { service: new AlertTypesService({ find } as never), find, limit, maxTimeMS };
  }

  it('selects two saved camera/type configurations through the same owner and preserves their raw revisions', async () => {
    const first = configured('checkout', 'camera-a', 'open_checkout');
    const second = configured('door', 'camera-b', 'door_open');
    const subject = owner([first, second, { ...first, tenantId: 'foreign', id: 'foreign-rule' }]);
    for (const row of [first, second]) {
      const context = { cameraId: row.scope!.cameraIds![0], siteId: 'site-a' };
      await expect(subject.service.resolveCatalogSelection('tenant-a', row.key, context)).resolves.toMatchObject({
        definition: { id: row.id, tenantId: 'tenant-a', key: row.key, defaultSeverity: 'high' },
        revision: typeSemanticRevision(row), context,
      });
      expect(subject.find).toHaveBeenLastCalledWith({ tenantId: 'tenant-a', key: row.key });
    }
    expect(subject.limit).toHaveBeenCalledWith(1001);
    expect(subject.maxTimeMS).toHaveBeenCalledWith(3000);
    await expect(subject.service.resolveCatalogSelection('tenant-a', first.key, { cameraId: 'camera-b', siteId: 'site-a' })).resolves.toBeNull();
    await expect(subject.service.resolveCatalogSelection('tenant-a', first.key, { cameraId: 'camera-a', siteId: 'foreign-site' })).resolves.toBeNull();
  });

  it('does not fall back to a broader mapping when the configured camera mapping is disabled', async () => {
    const disabled = { ...configured('checkout', 'camera-a', 'custom'), enabled: false };
    const independent = configured('door', 'camera-b', 'custom');
    const fallback = { ...configured('default', 'unused', 'custom'), scope: undefined };
    const { service } = owner([fallback, disabled, independent]);
    await expect(service.resolveCatalogSelection('tenant-a', 'custom', { cameraId: 'camera-a', siteId: 'site-a' })).resolves.toBeNull();
    await expect(service.resolveCatalogSelection('tenant-a', 'custom', { cameraId: 'camera-b', siteId: 'site-a' })).resolves.toMatchObject({ definition: { id: 'door' } });
  });

  it('refuses two equally scoped mappings instead of selecting a rule by query order', async () => {
    const first = configured('first', 'camera-a', 'custom');
    const second = configured('second', 'camera-a', 'custom');
    for (const rows of [[first, second], [second, first]]) {
      await expect(owner(rows).service.resolveCatalogSelection('tenant-a', 'custom', { cameraId: 'camera-a', siteId: 'site-a' })).resolves.toBeNull();
    }
  });
});
