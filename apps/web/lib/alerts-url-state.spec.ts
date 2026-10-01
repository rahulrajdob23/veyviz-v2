import {
  clearPreviousTenantAlertsUrl,
  hasExplicitAlertsScope,
  readRememberedAlertsUrl,
  rememberAlertsUrl,
  resolveAlertsSearch,
} from './alerts-url-state';

describe('Alerts URL state', () => {
  const localValues = new Map<string, string>();
  const sessionValues = new Map<string, string>();

  beforeEach(() => {
    localValues.clear();
    sessionValues.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => localValues.get(key) ?? null,
        setItem: (key: string, value: string) => localValues.set(key, value),
        removeItem: (key: string) => localValues.delete(key),
      },
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => sessionValues.get(key) ?? null,
        setItem: (key: string, value: string) => sessionValues.set(key, value),
        removeItem: (key: string) => sessionValues.delete(key),
      },
    });
  });

  it('restores only when the incoming URL has no explicit Alerts scope', () => {
    expect(hasExplicitAlertsScope(new URLSearchParams('page=3&sort=severity'))).toBe(false);
    expect(
      resolveAlertsSearch('page=3&sort=severity', 'siteId=site-a&category=operational&page=2'),
    ).toBe('siteId=site-a&category=operational&page=3&sort=severity');
    expect(
      resolveAlertsSearch('siteId=site-b&page=1', 'siteId=site-a&category=operational&page=2'),
    ).toBe('siteId=site-b&page=1');
  });

  it('keeps remembered URLs tenant-scoped and deletes the prior tenant on a switch', () => {
    rememberAlertsUrl('Tenant A', 'siteId=site-a&severity=critical');
    rememberAlertsUrl('Tenant B', 'siteId=site-b');
    sessionValues.set('veyviz:alerts:active-tenant', 'Tenant A');

    clearPreviousTenantAlertsUrl('Tenant B');

    expect(readRememberedAlertsUrl('Tenant A')).toBeNull();
    expect(readRememberedAlertsUrl('Tenant B')).toBe('siteId=site-b');
    expect(sessionValues.get('veyviz:alerts:active-tenant')).toBe('Tenant B');
  });
});
