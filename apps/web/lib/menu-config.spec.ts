import {
  areForensicsFeaturesEnabled,
  getEnabledForensicsFeatures,
  getEnabledInventoryTabs,
  getFirstEnabledTopLevelRoute,
  getFirstAllowedTopLevelRoute,
  isPayOnlyAccess,
  parseInventoryTabHash,
  resolveInventoryTab,
  TOP_LEVEL_MENU_MATCHERS,
  TOP_LEVEL_MENU_ROUTE_ORDER,
  TOP_LEVEL_MENU_ROUTES,
} from '@/lib/menu-config';

jest.mock('server-only', () => ({}), { virtual: true });

import { resolveTenantMenuConfig } from '@/lib/menu-config.server';

describe('tenant menu config', () => {
  // EVERY TOP-LEVEL ID MUST HAVE A ROUTE, A MATCHER, AND A SLOT IN THE STRICT CONFIG SCHEMA.
  //
  // `devices` had none of the three. The page existed at `/devices` and was reachable only by typing
  // the URL, so the one screen that enrols the connector -- the step that makes a camera exist at
  // all -- was invisible to every customer. Derived from `TOP_LEVEL_MENU_ROUTE_ORDER` rather than
  // listed, so an id added without its route or matcher reddens here instead of shipping as a menu
  // entry that renders nothing or a page nobody can find.
  //
  // The schema half is asserted through `resolveTenantMenuConfig` rather than by reading the zod
  // object, because `.strict()` REJECTS THE WHOLE DOCUMENT on an unknown key: an id missing from the
  // schema is not a missing override, it is an operator's entire menu configuration silently thrown
  // away. That is what made the previous hand-written copy of this list dangerous rather than merely
  // duplicated.
  it.each(TOP_LEVEL_MENU_ROUTE_ORDER)('%s has a route, a matcher and a config slot', (menuId) => {
    expect(TOP_LEVEL_MENU_ROUTES[menuId]).toBeTruthy();
    expect(TOP_LEVEL_MENU_MATCHERS[menuId]).toBeTruthy();
    expect(
      resolveTenantMenuConfig(
        {
          VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({ acme: { topLevel: { [menuId]: false } } }),
        },
        'acme',
      ).topLevel[menuId],
    ).toBe(false);
  });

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
    expect(getFirstAllowedTopLevelRoute(config, {
      permissions: ['alerts.response_policies.read'], scopedPermissions: [],
    })).toBe('/alerts');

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

  describe('pay-only (lapsed subscription) access', () => {
    const BILLING = 'billing.subscription.read';

    it('recognises the grant BILL-001 leaves a lapsed customer', () => {
      expect(isPayOnlyAccess({ permissions: [BILLING], scopedPermissions: [] })).toBe(true);
      expect(isPayOnlyAccess({ permissions: [], scopedPermissions: [BILLING] })).toBe(true);
    });

    it('does not treat an empty or absent grant as lapsed', () => {
      // A tenant whose deployment profile disables every menu, a principal whose summary failed
      // to load, and a broken grant all land here. Sending them to "pay to restore" would tell
      // them a subscription lapsed when none did.
      expect(isPayOnlyAccess({ permissions: [], scopedPermissions: [] })).toBe(false);
      expect(isPayOnlyAccess(null)).toBe(false);
      expect(isPayOnlyAccess(undefined)).toBe(false);
      expect(
        isPayOnlyAccess({ permissions: ['legal.acceptance.read'], scopedPermissions: [] }),
      ).toBe(false);
    });

    it('is refused by any single product screen the principal can still open', () => {
      // Derived from TOP_LEVEL_MENU_MATCHERS rather than a restatement of it, so a screen added
      // to that table is covered here without anyone remembering to update this test.
      for (const menuId of TOP_LEVEL_MENU_ROUTE_ORDER) {
        const permission = TOP_LEVEL_MENU_MATCHERS[menuId]?.any?.[0];
        expect(`${menuId}:${typeof permission}`).toBe(`${menuId}:string`);
        expect(
          `${menuId}:${isPayOnlyAccess({
            permissions: [BILLING, permission as string],
            scopedPermissions: [],
          })}`,
        ).toBe(`${menuId}:false`);
      }
    });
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
