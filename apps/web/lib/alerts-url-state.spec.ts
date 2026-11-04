import {
  clearLinkedAlertSearch,
  clearPreviousAlertsScope,
  clearRememberedAlertsUrl,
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

  it('exits an exact alert without resetting list context or other navigation parameters', () => {
    const original = new URLSearchParams('alertId=event-1&incidentId=incident-1&siteId=site-a&cameraId=cam-a&severity=high&from=100&to=200&query=Gate&page=2&sort=severity&tenant=tenant-a');
    const listSearch = clearLinkedAlertSearch(original.toString());
    const params = new URLSearchParams(listSearch);
    expect(params.has('alertId')).toBe(false);
    original.delete('alertId');
    original.delete('incidentId');
    expect(Object.fromEntries(params)).toEqual(Object.fromEntries(original));
    expect(clearLinkedAlertSearch(listSearch)).toBe(listSearch);
  });

  it.each(['tenant-b:actor-a:session-a', 'tenant-a:actor-b:session-a', 'tenant-a:actor-a:session-b'])(
    'partitions URLs and deletes the prior authenticated scope on a switch to %s', (nextScope) => {
    const previousScope = 'tenant-a:actor-a:session-a';
    rememberAlertsUrl(previousScope, 'siteId=site-a&severity=critical');
    rememberAlertsUrl(nextScope, 'siteId=site-b');
    sessionValues.set('veyviz:alerts:active-scope', previousScope);

    clearPreviousAlertsScope(nextScope);

    expect(readRememberedAlertsUrl(previousScope)).toBeNull();
    expect(readRememberedAlertsUrl(nextScope)).toBe('siteId=site-b');
    expect(sessionValues.get('veyviz:alerts:active-scope')).toBe(nextScope);
  });

  it('ignores tenant-only legacy state and never reads or writes without authenticated scope', () => {
    localValues.set('veyviz:alerts:last-url:tenant-a', 'alertId=legacy');
    expect(readRememberedAlertsUrl('tenant-a:actor-a:session-a')).toBeNull();
    rememberAlertsUrl(null, 'alertId=unresolved');
    expect(readRememberedAlertsUrl(null)).toBeNull();
    expect(localValues.size).toBe(1);
  });

  it('clears the active session URL and legacy tenant key on logout', () => {
    const scope = 'tenant-a:actor-a:session-a';
    rememberAlertsUrl(scope, 'alertId=event-a');
    clearPreviousAlertsScope(scope);
    localValues.set('veyviz:alerts:last-url:tenant-a', 'alertId=legacy');
    clearRememberedAlertsUrl('Tenant-A');
    expect(readRememberedAlertsUrl(scope)).toBeNull();
    expect(localValues.size).toBe(0);
  });
});
