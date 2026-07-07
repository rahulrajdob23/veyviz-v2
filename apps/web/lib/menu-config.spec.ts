import {
  areForensicsFeaturesEnabled,
  getEnabledForensicsFeatures,
  getEnabledInventoryTabs,
  getFirstEnabledTopLevelRoute,
  getFirstAllowedTopLevelRoute,
  parseInventoryTabHash,
  resolveInventoryTab,
} from '@/lib/menu-config';

jest.mock('server-only', () => ({}), { virtual: true });

import { resolveTenantMenuConfig } from '@/lib/menu-config.server';

describe('tenant menu config', () => {
  it('merges built-in defaults, default overrides, and tenant overrides', () => {
    const config = resolveTenantMenuConfig(
      {
        VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
          default: {
            topLevel: {
              analytics: false,
              lnpr: false,
            },
            inventoryTabs: {
              analyticsData: false,
            },
            forensicsFeatures: {
              search: false,
            },
          },
          tenantA: {
            topLevel: {
              recordings: false,
              forensics: false,
            },
            inventoryTabs: {
              agents: false,
            },
            forensicsFeatures: {
              watchlistManagement: false,
            },
          },
        }),
      },
      'tenantA',
    );

    expect(config.tenant).toBe('tenantA');
    expect(config.topLevel.dashboard).toBe(true);
    expect(config.topLevel.analytics).toBe(false);
    expect(config.topLevel.lnpr).toBe(false);
    expect(config.topLevel.recordings).toBe(false);
    expect(config.topLevel.forensics).toBe(false);
    expect(config.inventoryTabs.sites).toBe(true);
    expect(config.inventoryTabs.agents).toBe(false);
    expect(config.inventoryTabs.analyticsData).toBe(false);
    expect(config.forensicsFeatures.search).toBe(false);
    expect(config.forensicsFeatures.watchlistManagement).toBe(false);
  });

  it('falls back to the default block for unknown tenants', () => {
    const config = resolveTenantMenuConfig(
      {
        VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
          default: {
            topLevel: {
              live: false,
            },
          },
        }),
      },
      'tenantB',
    );

    expect(config.topLevel.live).toBe(false);
    expect(config.topLevel.dashboard).toBe(true);
  });

  it('can hide Operations Ledger for tenants without the module', () => {
    const config = resolveTenantMenuConfig(
      {
        VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
          tenantA: {
            topLevel: {
              operationsLedger: false,
            },
          },
        }),
      },
      'tenantA',
    );

    expect(config.topLevel.operationsLedger).toBe(false);
  });

  it('enables forensics and its feature flags by default', () => {
    const config = resolveTenantMenuConfig({}, 'tenantA');

    expect(config.topLevel.forensics).toBe(true);
    expect(config.forensicsFeatures.search).toBe(true);
    expect(config.forensicsFeatures.watchlistManagement).toBe(true);
    expect(getEnabledForensicsFeatures(config)).toEqual(['search', 'watchlistManagement']);
    expect(areForensicsFeaturesEnabled(config)).toBe(true);
  });

  it('throws on invalid menu config ids', () => {
    expect(() =>
      resolveTenantMenuConfig(
        {
          VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
            default: {
              topLevel: {
                unknownRoute: false,
              },
            },
          }),
        },
        'tenantA',
      ),
    ).toThrow(/VV_TENANT_MENU_CONFIG_JSON is invalid/);
  });

  it('picks the first route allowed by config and permissions', () => {
    const config = resolveTenantMenuConfig(
      {
        VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
          default: {
            topLevel: {
              dashboard: false,
              lnpr: false,
            },
          },
        }),
      },
      'tenantA',
    );

    expect(
      getFirstAllowedTopLevelRoute(config, {
        permissions: ['alerts.alerts.read'],
        scopedPermissions: [],
      }),
    ).toBe('/alerts');

    expect(getFirstEnabledTopLevelRoute(config)).toBe('/alerts');

    const lnprConfig = resolveTenantMenuConfig(
      {
        VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
          default: {
            topLevel: {
              dashboard: false,
              alerts: false,
              watchlist: false,
              analytics: false,
              live: false,
              lnpr: true,
            },
          },
        }),
      },
      'tenantA',
    );

    expect(getFirstEnabledTopLevelRoute(lnprConfig)).toBe('/lnpr');
  });

  it('filters inventory tabs with the analytics-data permission requirement', () => {
    const config = resolveTenantMenuConfig({}, 'tenantA');

    expect(
      getEnabledInventoryTabs(config, {
        permissions: [],
        scopedPermissions: [],
      }),
    ).toEqual(['sites', 'agents', 'zones', 'cameras']);

    expect(
      getEnabledInventoryTabs(config, {
        permissions: ['analytics.perimeters.read'],
        scopedPermissions: [],
      }),
    ).toEqual(['sites', 'agents', 'zones', 'cameras', 'analyticsData']);
  });

  it('normalizes legacy analytics hashes and falls back to the first enabled tab', () => {
    expect(parseInventoryTabHash('#analytics')).toBe('analyticsData');
    expect(parseInventoryTabHash('#zones')).toBe('zones');
    expect(parseInventoryTabHash('#unknown')).toBeNull();

    expect(resolveInventoryTab('zones', ['sites', 'zones'])).toBe('zones');
    expect(resolveInventoryTab('zones', ['sites', 'cameras'])).toBe('sites');
    expect(resolveInventoryTab(null, [])).toBeNull();
  });
});
