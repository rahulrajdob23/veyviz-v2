/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AlertsPage from '@/app/[locale]/alerts/page';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockDetail: any; let mockDetailLoading = false; let mockData: any; const mockRead = jest.fn(); let mockLocale = 'en';
jest.mock('next/navigation', () => ({ usePathname: () => '/en/alerts', useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams('alertId=earlier&incidentId=incident-a') }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: { tenant: 'tenant-a' } }) }));
jest.mock('next-intl', () => ({ useLocale: () => mockLocale, useTranslations: () => (key: string) => key }));
jest.mock('@/components/layout/menu-route-gate', () => ({ MenuRouteGate: ({ children }: any) => children }));
jest.mock('@/components/access-denied-state', () => ({ AccessDeniedState: () => <p>Denied</p> }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'tenant-a:actor-a' }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ loading: false, access: { roles: ['viewer'], permissions: ['alerts.alerts.read'] } }) }));
jest.mock('@/components/alerts/response-policy/response-policy-camera-page', () => ({ ResponsePolicyCameraPage: () => <p>Policies</p> }));
jest.mock('@/hooks/use-global-site-scope', () => ({ useGlobalSiteScope: () => ({ siteId: 'all', ready: true, sites: [], setSiteId: jest.fn() }) }));
jest.mock('@/hooks/use-mock-data', () => ({ useInventoryCameras: () => ({ cameras: [], registryComplete: true, loading: false }),
  useAgents: () => ({ agents: [] }), useZonesRegistry: () => ({ zones: [] }),
  useAlertTaxonomy: () => ({ taxonomy: [], isTaxonomyTrusted: true, loading: false, refetch: jest.fn() }) }));
jest.mock('@/lib/alerts-camera-scope', () => ({ resolveAlertsCameraScope: () => ({ available: true }) }));
jest.mock('@/lib/alerts-url-state', () => ({ clearPreviousAlertsScope: () => false, readRememberedAlertsUrl: () => null,
  rememberAlertsUrl: jest.fn(), resolveAlertsSearch: (search: string) => search }));
jest.mock('./use-alerts-workspace', () => ({ useAlertsWorkspace: (...args: unknown[]) => { mockRead(...args); return { ...mockData, detail: mockDetail, detailLoading: mockDetailLoading }; } }));
jest.mock('./alerts-workspace', () => ({ AlertsWorkspace: ({ selected, data, scopeWarning }: any) => <div>
  <span data-testid="incident">{selected?.incidentId}</span><span data-testid="event">{selected?.id}</span>
  <span data-testid="first">{data.detail?.firstSeenAt}</span><span>{scopeWarning}</span></div> }));

it('requests and displays the incident only after the selected event is verified as a member', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  mockData = { rows: [{ id: 'earlier', tenantId: 'tenant-a', cameraId: 'camera-a', ts: 100, type: 'intrusion', severity: 'high', payload: {} }], loading: false, detailError: null, forbidden: false };
  mockDetail = { id: 'incident-a', tenantId: 'tenant-a', cameraId: 'camera-a', firstSeenAt: 90, sourceEvents: [{ id: 'earlier', ts: 100, summary: 'Earlier' }] };
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<AlertsPage />));
    expect(mockRead).toHaveBeenLastCalledWith(expect.objectContaining({ alertId: 'earlier', incidentId: 'incident-a' }), true, 'incident-a');
    expect(host.querySelector('[data-testid="incident"]')?.textContent).toBe('incident-a');
    expect(host.querySelector('[data-testid="event"]')?.textContent).toBe('earlier');
    expect(host.querySelector('[data-testid="first"]')?.textContent).toBe('90');
    mockData.error = 'Unavailable'; await act(async () => root.render(<AlertsPage />));
    expect(host.querySelector('[data-testid="incident"]')?.textContent).toBe('');
    expect(host.textContent).toContain('Linked alert is unavailable.');
    mockData.error = null;
    mockData.previousFilters = true; await act(async () => root.render(<AlertsPage />));
    expect(host.querySelector('[data-testid="incident"]')?.textContent).toBe('');
    mockData.previousFilters = false;
    mockDetailLoading = true; await act(async () => root.render(<AlertsPage />));
    expect(host.querySelector('[data-testid="incident"]')?.textContent).toBe('');
    mockDetailLoading = false; mockDetail = { ...mockDetail, sourceEvents: [{ id: 'later', ts: 200, summary: 'Later' }] };
    await act(async () => root.render(<AlertsPage />));
    expect(host.querySelector('[data-testid="incident"]')?.textContent).toBe('');
    expect(host.textContent).toContain('Linked alert is unavailable.');
    mockLocale = 'ar'; await act(async () => root.render(<AlertsPage />));
    expect(host.textContent).toContain('التنبيه المرتبط غير متاح.');
    expect(host.textContent).not.toContain('Linked alert is unavailable.');
  } finally { await act(async () => root.unmount()); mockRead.mockClear(); mockDetailLoading = false; mockLocale = 'en'; }
});
