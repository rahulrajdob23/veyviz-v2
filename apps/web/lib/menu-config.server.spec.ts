import {
  parseTenantMenuConfigMap,
  resolveTenantMenuConfig,
} from '@/lib/menu-config.server';

describe('menu-config.server', () => {
  it('returns an empty config map when the env is blank', () => {
    expect(parseTenantMenuConfigMap({ VV_TENANT_MENU_CONFIG_JSON: '   ' })).toEqual({});
  });

  it('throws for invalid JSON', () => {
    expect(() =>
      parseTenantMenuConfigMap({ VV_TENANT_MENU_CONFIG_JSON: '{"default":' }),
    ).toThrow(/valid JSON/i);
  });

  it('throws for unknown menu ids', () => {
    expect(() =>
      parseTenantMenuConfigMap({
        VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
          default: {
            topLevel: { unknownRoute: false },
            forensicsFeatures: { search: false, watchlistManagement: true },
          },
        }),
      }),
    ).toThrow(/Known ids/i);
  });

  it('parses forensics-specific overrides', () => {
    const map = parseTenantMenuConfigMap({
      VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
        default: {
          topLevel: { forensics: false },
          forensicsFeatures: { search: false, watchlistManagement: true },
        },
      }),
    });

    expect(map.default?.topLevel?.forensics).toBe(false);
    expect(map.default?.forensicsFeatures?.search).toBe(false);
    expect(map.default?.forensicsFeatures?.watchlistManagement).toBe(true);
  });

  it('resolves default and tenant-specific overrides together', () => {
    const config = resolveTenantMenuConfig(
      {
        VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
          default: {
            topLevel: { analytics: false, lnpr: false },
            inventoryTabs: { analyticsData: false },
            forensicsFeatures: { search: false },
          },
          tenantA: {
            topLevel: { recordings: false },
            inventoryTabs: { agents: false },
            forensicsFeatures: { watchlistManagement: false },
          },
        }),
      },
      'tenantA',
    );

    expect(config.topLevel.analytics).toBe(false);
    expect(config.topLevel.lnpr).toBe(false);
    expect(config.topLevel.recordings).toBe(false);
    expect(config.topLevel.alerts).toBe(true);
    expect(config.inventoryTabs.analyticsData).toBe(false);
    expect(config.inventoryTabs.agents).toBe(false);
    expect(config.inventoryTabs.zones).toBe(true);
    expect(config.topLevel.forensics).toBe(true);
    expect(config.forensicsFeatures.search).toBe(false);
    expect(config.forensicsFeatures.watchlistManagement).toBe(false);
  });
});
