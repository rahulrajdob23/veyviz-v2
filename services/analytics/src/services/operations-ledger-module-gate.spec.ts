import { RpcException } from '@nestjs/microservices';
import type { OperationsLedgerSettings } from '@veyviz/shared';
import {
  assertOperationsLedgerEnabled,
  isOperationsLedgerEnabledForSite,
} from './operations-ledger-module-gate';

const enabledSettings: OperationsLedgerSettings = {
  tenantId: 'tenant-1',
  enabled: true,
  enabledSiteIds: ['site-1'],
  rulePacks: ['petrol_pump_cash_office'],
  identityEnabled: false,
  reportsEnabled: true,
  updatedAt: '2026-05-08T00:00:00.000Z',
  updatedBy: 'ops-admin',
};

describe('operations ledger module gate', () => {
  it('allows enabled site and enabled rule pack', () => {
    expect(isOperationsLedgerEnabledForSite(enabledSettings, 'site-1')).toBe(true);
    expect(() =>
      assertOperationsLedgerEnabled(enabledSettings, {
        siteId: 'site-1',
        rulePackId: 'petrol_pump_cash_office',
      }),
    ).not.toThrow();
  });

  it('blocks disabled module', () => {
    expect(() =>
      assertOperationsLedgerEnabled(
        {
          ...enabledSettings,
          enabled: false,
        },
        { siteId: 'site-1' },
      ),
    ).toThrow(RpcException);
  });

  it('blocks disabled rule pack', () => {
    expect(() =>
      assertOperationsLedgerEnabled(enabledSettings, {
        siteId: 'site-1',
        rulePackId: 'studio_active_shoot',
      }),
    ).toThrow('Operations Ledger rule pack is not enabled');
  });
});
