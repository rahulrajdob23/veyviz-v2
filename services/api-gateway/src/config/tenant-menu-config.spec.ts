import {
  resolveTenantForensicsConfig,
  resolveTenantOperationsLedgerConfig,
  resolveTenantWatchlistManagementConfig,
} from './tenant-menu-config';

describe('tenant-menu-config', () => {
  it('defaults forensics features to enabled when no config is set', () => {
    expect(resolveTenantForensicsConfig({}, 'tenant-a')).toEqual({
      topLevelEnabled: true,
      searchEnabled: true,
      watchlistManagementEnabled: true,
    });
  });

  it('respects default and tenant-specific forensics overrides', () => {
    const env = {
      VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
        default: {
          topLevel: { forensics: false },
          forensicsFeatures: { search: false, watchlistManagement: true },
        },
        tenantA: {
          topLevel: { forensics: true },
          forensicsFeatures: { search: true },
        },
      }),
    };

    expect(resolveTenantForensicsConfig(env, 'tenantA')).toEqual({
      topLevelEnabled: true,
      searchEnabled: true,
      watchlistManagementEnabled: true,
    });
    expect(resolveTenantForensicsConfig(env, 'tenantB')).toEqual({
      topLevelEnabled: false,
      searchEnabled: false,
      watchlistManagementEnabled: true,
    });
  });

  it('resolves Operations Ledger visibility from the same tenant menu config', () => {
    const env = {
      VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
        default: {
          topLevel: { operationsLedger: false },
        },
        tenantA: {
          topLevel: { operationsLedger: true },
        },
      }),
    };

    expect(resolveTenantOperationsLedgerConfig(env, 'tenantA')).toEqual({
      topLevelEnabled: true,
    });
    expect(resolveTenantOperationsLedgerConfig(env, 'tenantB')).toEqual({
      topLevelEnabled: false,
    });
  });

  it('resolves Watchlist management from Watchlist visibility instead of Forensics visibility', () => {
    const env = {
      VV_TENANT_MENU_CONFIG_JSON: JSON.stringify({
        tenantA: {
          topLevel: { watchlist: true, forensics: false },
        },
      }),
    };

    expect(resolveTenantWatchlistManagementConfig(env, 'tenantA')).toEqual({
      topLevelEnabled: true,
      managementEnabled: true,
    });
  });
});
