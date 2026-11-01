/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import AnalyticsPage from './page';
import type { EffectiveAccessSummary } from '@/lib/access-control';
import { performLogout } from '@/lib/logout';

// The shared install also contains mobile's React 19; use the web renderer's React 18.
jest.mock('react', () =>
  jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })),
);
jest.mock('react/jsx-runtime', () =>
  jest.requireActual(
    require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] }),
  ),
);
const mockTranslate = (key: string) => key;
let mockSiteId = 'site-a';
let mockSearchParams = new URLSearchParams();
let mockAccess: EffectiveAccessSummary = {
  principalType: 'user',
  principalIds: ['reader'],
  roles: [],
  permissions: [
    'analytics.directory.read',
    'analytics.history.read',
    'camera.registry.read',
    'topology.agents.read',
  ],
};
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => mockTranslate }));
jest.mock('next/navigation', () => ({ useSearchParams: () => mockSearchParams }));
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { tenant: 'registry-test', subject: 'reader', sessionHandle: 'registry-session', user: { email: 'reader@example.test' } } }),
}));
const mockDeleteKv = jest.fn<Promise<void>, unknown[]>(async () => {});
jest.mock('@/lib/pwa/indexed-db', () => ({ getKv: async () => null, setKv: async () => {},
  deleteKv: (...args: unknown[]) => mockDeleteKv(...args) }));
const mockFetchWsTicket = jest.fn<Promise<string | null>, unknown[]>(async () => null);
jest.mock('@/lib/ws-ticket', () => ({ fetchWsTicket: (...args: unknown[]) => mockFetchWsTicket(...args) }));
jest.mock('@/lib/logout', () => ({ performLogout: jest.fn() }));
jest.mock('@/hooks/use-effective-access', () => ({
  useEffectiveAccess: () => ({ access: mockAccess, loading: false }),
}));
jest.mock('@/store/filters', () => ({
  ...jest.requireActual('@/store/filters'),
  useFiltersStore: (select?: (state: { siteId: string }) => unknown) => {
    const actual = jest.requireActual('@/store/filters');
    const state = { ...actual.useFiltersStore.getState(), siteId: mockSiteId,
      authorityScope: JSON.stringify(['registry-test', 'reader', 'registry-session']),
      authorityReady: true, sites: [
        { id: 'site-a', name: 'North site', registered: true },
        { id: 'site-b', name: 'South site', registered: true },
      ] };
    return select ? select(state) : state;
  },
}));
jest.mock('@/components/layout/menu-route-gate', () => ({
  MenuRouteGate: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/components/providers/menu-config-provider', () => ({
  useMenuConfig: () => ({ topLevel: { analytics: true, lnpr: false, alerts: false } }),
}));
let mockAreaStream = { selectionKey: null as string | null, siteId: null as string | null, changeGeneration: 0, data: null as unknown };
const mockUseAreaStream = jest.fn((..._args: unknown[]) => mockAreaStream);
jest.mock('@/hooks/use-dashboard-stats-stream', () => ({ useDashboardStatsStream: (...args: unknown[]) => mockUseAreaStream(...args) }));
const mockRefetchOperatorFacts = jest.fn(async () => {});
jest.mock('@/hooks/use-operator-facts', () => ({
  useOperatorFacts: () => ({ facts: null, loading: false, error: null, refetch: mockRefetchOperatorFacts }),
}));
jest.mock('@/hooks/use-lnpr', () => ({
  useLnprStats: () => ({ stats: {}, loading: false }),
  useLprVisitSummary: () => ({ loading: false }),
}));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));


it('commits a permitted fast section before a slow section and evicts it on revocation', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousFetch = globalThis.fetch;
  const previousAccess = mockAccess;
  mockSiteId = 'site-a';
  mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [],
    permissions: ['analytics.directory.read', 'analytics.infrastructure.read'] };
  let releaseInfrastructure!: (response: Response) => void;
  globalThis.fetch = jest.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/web-api/analytics/infrastructure'))
      return new Promise<Response>((resolve) => { releaseInfrastructure = resolve; });
    return Promise.resolve({ ok: true, status: 200, json: async () =>
      url.startsWith('/web-api/analytics/directory') ? { stores: [], passages: [], perimeters: [] } : {} } as Response);
  }) as typeof fetch;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(containerText()).toContain('Granular directory analytics');
    mockAccess = { ...mockAccess, permissions: ['analytics.infrastructure.read'] };
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(containerText()).not.toContain('Granular directory analytics');
    await act(async () => { releaseInfrastructure({ ok: true, status: 200, json: async () => ({ floors: 0, stores: 0, storesPerFloor: 0, alertsByFloor: [], alertsByZone: [] }) } as Response); });
    expect(containerText()).not.toContain('Granular directory analytics');
  } finally {
    await act(async () => root.unmount()); host.remove(); globalThis.fetch = previousFetch; mockAccess = previousAccess;
  }
  function containerText() { return host.textContent ?? ''; }
});


it('rejects a late directory response from the previously selected site', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousFetch = globalThis.fetch; const previousAccess = mockAccess;
  mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['analytics.directory.read'] };
  mockSiteId = 'site-a';
  const pending: Array<(response: Response) => void> = [];
  globalThis.fetch = jest.fn((input: RequestInfo | URL) => String(input).startsWith('/web-api/analytics/directory')
    ? new Promise<Response>((resolve) => pending.push(resolve))
    : Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as Response)) as typeof fetch;
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const directory = { ok: true, status: 200, json: async () => ({ stores: [], passages: [], perimeters: [] }) } as Response;
  try {
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    mockSiteId = 'site-b';
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(pending.length).toBeGreaterThanOrEqual(2);
    await act(async () => { pending[0](directory); });
    expect(host.textContent).not.toContain('Granular directory analytics');
    await act(async () => { pending.at(-1)!(directory); });
    expect(host.textContent).toContain('Granular directory analytics');
  } finally {
    await act(async () => root.unmount()); host.remove(); globalThis.fetch = previousFetch; mockAccess = previousAccess; mockSiteId = 'site-a';
  }
});


it('retains only same-scope data with a warning on transient failure and clears it on denial', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousFetch = globalThis.fetch; const previousAccess = mockAccess;
  mockSiteId = 'site-a';
  mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['analytics.directory.read'] };
  let status = 200;
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => String(input).startsWith('/web-api/analytics/directory')
    ? { ok: status === 200, status, json: async () => ({ stores: [], passages: [], perimeters: [] }) } as Response
    : { ok: true, status: 200, json: async () => ({}) } as Response) as typeof fetch;
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  const refresh = () => Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Refresh')!;
  try {
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(host.textContent).toContain('Granular directory analytics');
    status = 503;
    await act(async () => { refresh().click(); });
    expect(host.textContent).toContain('Granular directory analytics');
    expect(host.textContent).toContain('errors.partial');
    status = 403;
    await act(async () => { refresh().click(); });
    expect(host.textContent).not.toContain('Granular directory analytics');
  } finally {
    await act(async () => root.unmount()); host.remove(); globalThis.fetch = previousFetch; mockAccess = previousAccess;
  }
});


it('labels a zero verified queue subset as incomplete when incidents are unclassified', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousFetch = globalThis.fetch; const previousAccess = mockAccess;
  mockSiteId = 'site-a';
  mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['analytics.infrastructure.read'] };
  globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const data = url.startsWith('/web-api/analytics/infrastructure')
      ? { floors: 0, stores: 0, storesPerFloor: 0, alertsByFloor: [], alertsByZone: [] }
      : url.startsWith('/web-api/analytics/queue-breaches') ? {
        total: 0, detectionTotal: 0, newTotal: 0, ongoingTotal: 0, openTotal: 0,
        byFloor: [], byZone: [], byCamera: [], byRule: [], items: [],
        quality: { status: 'incomplete', reason: 'unclassified_incidents_present', knownCountsOnly: true,
          unclassifiedDetectionTotal: 1, unclassifiedIncidentTotal: 1, source: 'alerts.incidents.queue.v1',
          revisionBasis: 'alerts.incidents.changes.page.v2', throughRevision: 5 },
      } : {};
    return { ok: true, status: 200, json: async () => data } as Response;
  }) as typeof fetch;
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  try {
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(Array.from(host.querySelectorAll('[role="status"]')).some((node) => node.textContent?.includes('queue.knownCountsOnly'))).toBe(true);
    expect(host.textContent).toContain('queue.unknownAdditional');
    expect(host.textContent).not.toContain('queue.empty');
  } finally {
    await act(async () => root.unmount()); host.remove(); globalThis.fetch = previousFetch; mockAccess = previousAccess;
  }
});


it('uses a scoped current-area replacement as a refresh signal without registry permission', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousFetch = globalThis.fetch; const previousAccess = mockAccess;
  mockSiteId = 'site-a';
  mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [],
    permissions: ['analytics.global_kpis.read', 'ws.tickets.execute'], runtimeCapabilities: { dashboardStatsSiteId: 'site-a' } };
  mockAreaStream = { selectionKey: 'site-a-current', siteId: 'site-a', changeGeneration: 0, data: { areas: [], points: [] } };
  mockUseAreaStream.mockClear(); mockRefetchOperatorFacts.mockClear();
  globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) } as Response)) as typeof fetch;
  const host = document.createElement('div'); document.body.append(host); const root = createRoot(host);
  try {
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(mockUseAreaStream).toHaveBeenLastCalledWith('site-a', expect.any(Object), 'areas-current', expect.any(String), undefined);
    mockRefetchOperatorFacts.mockClear();
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(mockRefetchOperatorFacts).not.toHaveBeenCalled();
    mockAreaStream = { ...mockAreaStream, changeGeneration: 1 };
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(mockRefetchOperatorFacts).toHaveBeenCalledTimes(1);
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(mockRefetchOperatorFacts).toHaveBeenCalledTimes(1);
    mockSiteId = 'site-b';
    mockAreaStream = { selectionKey: null, siteId: null, changeGeneration: 0, data: null };
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(mockUseAreaStream).toHaveBeenLastCalledWith(null, expect.any(Object), 'areas-current', expect.any(String), undefined);
  } finally {
    await act(async () => root.unmount()); host.remove(); globalThis.fetch = previousFetch;
    mockAccess = previousAccess; mockSiteId = 'site-a'; mockAreaStream = { selectionKey: null, siteId: null, changeGeneration: 0, data: null };
  }
});
