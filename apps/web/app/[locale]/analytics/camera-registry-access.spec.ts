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
let mockAccessLoading = false;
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
  useEffectiveAccess: () => ({ access: mockAccess, loading: mockAccessLoading }),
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
let mockMenuAlerts = false;
let mockMenuLnpr = false;
jest.mock('@/components/providers/menu-config-provider', () => ({
  useMenuConfig: () => ({ topLevel: { analytics: true, lnpr: mockMenuLnpr, alerts: mockMenuAlerts } }),
}));
const mockRefetchOperatorFacts = jest.fn(async () => {});
jest.mock('@/hooks/use-operator-facts', () => ({
  useOperatorFacts: () => ({ facts: null, loading: false, error: null, refetch: mockRefetchOperatorFacts }),
}));
const mockLnprStatsEnabled = jest.fn();
const mockLprVisitSummaryEnabled = jest.fn();
jest.mock('@/hooks/use-lnpr', () => ({
  useLnprStats: ({ enabled }: { enabled?: boolean }) => {
    mockLnprStatsEnabled(enabled);
    return { stats: { totalDetections: 137, watchlistHits: 2, uniquePlates: 96, cameraCount: 3 }, loading: false };
  },
  useLprVisitSummary: ({ enabled }: { enabled?: boolean }) => {
    mockLprVisitSummaryEnabled(enabled);
    return { summary: { totalVisits: 42 }, loading: false };
  },
}));
jest.mock('@/i18n/navigation', () => ({ Link: 'a' }));

it('shows LPR counts only after the scoped LPR permission resolves and hides them after revocation', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousAccess = mockAccess;
  const previousFetch = globalThis.fetch;
  mockMenuLnpr = true;
  mockAccessLoading = true;
  mockAccess = {
    tenant: { realm: 'registry-test', displayName: 'Registry Test' },
    principalType: 'user', principalIds: ['reader'], roles: [],
    permissions: ['analytics.directory.read'], scopedPermissions: ['analytics.lnpr.read'],
  };
  globalThis.fetch = jest.fn(async () => ({ ok: true, status: 200,
    json: async () => ({ stores: [], passages: [], perimeters: [] }),
  } as Response));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = () => act(async () => { root.render(React.createElement(AnalyticsPage)); });
  const count = (key: string) => Array.from(container.querySelectorAll('div'))
    .find((node) => node.textContent === key)?.nextElementSibling?.textContent;

  try {
    await render();
    expect(mockLnprStatsEnabled).toHaveBeenLastCalledWith(false);
    expect(mockLprVisitSummaryEnabled).toHaveBeenLastCalledWith(false);
    expect(count('totalDetections')).toBeUndefined();

    mockAccessLoading = false;
    await render();
    expect(mockLnprStatsEnabled).toHaveBeenLastCalledWith(true);
    expect(mockLprVisitSummaryEnabled).toHaveBeenLastCalledWith(true);
    expect(count('totalDetections')).toBe('137');
    expect(count('visitSessions')).toBe('42');

    mockAccess = { ...mockAccess, scopedPermissions: [] };
    await render();
    expect(mockLnprStatsEnabled).toHaveBeenLastCalledWith(false);
    expect(mockLprVisitSummaryEnabled).toHaveBeenLastCalledWith(false);
    expect(count('totalDetections')).toBeUndefined();
    expect(count('visitSessions')).toBeUndefined();
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
    globalThis.fetch = previousFetch;
    mockAccess = previousAccess;
    mockAccessLoading = false;
    mockMenuLnpr = false;
  }
});

it.each([401, 403])('retains taxonomy drafts for Analytics automatic session recovery only (%s)', async (status) => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousAccess = mockAccess;
  const previousFetch = globalThis.fetch;
  mockAccess = { principalType: 'user', principalIds: ['reader'], roles: [], permissions: ['analytics.directory.read'] };
  jest.mocked(performLogout).mockClear();
  globalThis.fetch = jest.fn(async () => ({ ok: false, status, json: async () => ({}) } as Response));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    if (status === 401) expect(performLogout).toHaveBeenCalledWith({ preserveTaxonomyDraft: true });
    else expect(performLogout).not.toHaveBeenCalled();
    expect(jest.mocked(globalThis.fetch).mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
    globalThis.fetch = previousFetch;
    mockAccess = previousAccess;
  }
});

it('shows registry-only Analytics cameras and opens their history without stream access, respecting scope and denial', async () => {
  jest.useFakeTimers();
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const cameras = [
    {
      id: 'registry-a',
      cameraId: 'local-a',
      name: 'North Entrance Lens',
      site: 'site-a',
      agentId: 'agent-a',
      streamStatus: 'down',
    },
    {
      id: 'registry-b',
      cameraId: 'local-b',
      name: 'South Entrance Lens',
      site: 'site-b',
      agentId: 'agent-b',
      streamStatus: 'down',
    },
    {
      id: 'registry-c',
      cameraId: 'local-c',
      name: 'Loading Dock Lens',
      site: 'site-a',
      agentId: 'agent-c',
      streamStatus: 'down',
    },
  ];
  let registryStatus = 200;
  const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/web-api/cameras/registry' && registryStatus !== 200) {
      return { ok: false, status: registryStatus, json: async () => ({}) } as Response;
    }
    const payload =
      url === '/web-api/cameras/registry'
        ? { items: cameras }
        : url.startsWith('/web-api/agents?')
          ? {
              data: [
                { id: 'agent-a', name: 'North Floor', siteId: 'site-a' },
                { id: 'agent-c', name: 'Dock Floor', siteId: 'site-a' },
              ],
            }
          : url.startsWith('/web-api/analytics/directory')
            ? { stores: [], passages: [], perimeters: [] }
            : url.startsWith('/web-api/analytics/units/')
              ? { trendData: [], patternData: [] }
              : null;
    if (payload === null) throw new Error(`Unexpected endpoint: ${url}`);
    return { ok: true, status: 200, json: async () => payload } as Response;
  });
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  mockMenuLnpr = true;
  mockLnprStatsEnabled.mockClear();
  mockLprVisitSummaryEnabled.mockClear();
  globalThis.fetch = fetchMock;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(React.createElement(AnalyticsPage));
    });
    expect(mockAccess.permissions).not.toContain('camera.streams.read');
    expect(container.textContent).toContain('North Entrance Lens');
    expect(container.textContent).toContain('Loading Dock Lens');
    expect(container.textContent).not.toContain('South Entrance Lens');
    expect(container.textContent).toContain('directory.cameras.statusUnknown');
    expect(container.textContent).not.toContain('directory.cameras.statusOffline');
    expect(container.textContent).not.toContain('totalDetections');
    for (const hook of [mockLnprStatsEnabled, mockLprVisitSummaryEnabled]) {
      expect(hook).toHaveBeenCalledWith(false);
      expect(hook).not.toHaveBeenCalledWith(true);
    }
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/live/cameras'))).toBe(false);
    expect(mockFetchWsTicket).not.toHaveBeenCalled();
    const directoryReads = () => fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith('/web-api/analytics/directory'),
    ).length;
    const sockets: Array<{
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      onclose?: () => void;
      close: jest.Mock;
    }> = [];
    const socketConstructor = jest.fn(() => {
      const socket = { close: jest.fn() };
      sockets.push(socket);
      return socket;
    });
    globalThis.WebSocket = socketConstructor as unknown as typeof WebSocket;
    mockFetchWsTicket.mockResolvedValue('analytics-ticket');
    mockAccess = { ...mockAccess, permissions: [...mockAccess.permissions, 'analytics.perimeters.read'] };
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(mockFetchWsTicket).not.toHaveBeenCalled();
    const readsWithoutTicket = directoryReads();
    const factsWithoutTicket = mockRefetchOperatorFacts.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(directoryReads()).toBeGreaterThan(readsWithoutTicket);
    expect(mockRefetchOperatorFacts.mock.calls.length).toBeGreaterThan(factsWithoutTicket);
    mockAccess = { ...mockAccess, scopedPermissions: ['ws.tickets.execute'] };
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(mockFetchWsTicket).not.toHaveBeenCalled();
    mockAccess = { ...mockAccess, permissions: [...mockAccess.permissions, 'ws.tickets.execute'] };
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(mockFetchWsTicket).toHaveBeenLastCalledWith('analytics');
    expect(socketConstructor).toHaveBeenLastCalledWith(expect.any(String), ['ticket.analytics-ticket']);
    let reads = directoryReads();
    let factReads = mockRefetchOperatorFacts.mock.calls.length;
    await act(async () => { sockets.at(-1)!.onopen?.(); });
    expect(directoryReads()).toBe(reads);
    expect(mockRefetchOperatorFacts.mock.calls.length).toBeGreaterThan(factReads);
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/web-api/analytics/trends'))).toBe(false);
    reads = directoryReads();
    factReads = mockRefetchOperatorFacts.mock.calls.length;
    await act(async () => {
      for (const notice of [{ kind: 'occupancy', cameraId: 'registry-a' }, { kind: 'analytics_update' }, { kind: 'analytics_update', cameraId: 7 }]) {
        sockets.at(-1)!.onmessage?.({ data: JSON.stringify(notice) });
      }
    });
    expect(directoryReads()).toBe(reads);
    expect(mockRefetchOperatorFacts.mock.calls.length).toBe(factReads);
    await act(async () => {
      sockets.at(-1)!.onmessage?.({ data: JSON.stringify({ kind: 'analytics_update', cameraId: 'registry-a' }) });
      jest.advanceTimersByTime(250);
    });
    expect(directoryReads()).toBe(reads);
    expect(mockRefetchOperatorFacts.mock.calls.length).toBeGreaterThan(factReads);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/web-api/analytics/directory')).every(
      ([url]) => new URL(String(url), 'https://test.invalid').searchParams.get('siteId') === 'site-a',
    )).toBe(true);
    await act(async () => {
      sockets.at(-1)!.onclose?.();
      jest.advanceTimersByTime(5000);
    });
    reads = directoryReads();
    factReads = mockRefetchOperatorFacts.mock.calls.length;
    await act(async () => { sockets.at(-1)!.onopen?.(); });
    expect(directoryReads()).toBe(reads);
    expect(mockRefetchOperatorFacts.mock.calls.length).toBeGreaterThan(factReads);
    const initialReads = directoryReads();
    expect(initialReads).toBeGreaterThan(0);
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(directoryReads()).toBeGreaterThan(initialReads);
    const periodicReads = directoryReads();
    const refresh = Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent === 'Refresh',
    )!;
    await act(async () => { refresh.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(directoryReads()).toBeGreaterThan(periodicReads);
    expect(mockFetchWsTicket.mock.calls.every(([scope]) => scope === 'analytics')).toBe(true);
    mockSiteId = 'site-b';
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(container.textContent).toContain('South Entrance Lens');
    expect(container.textContent).not.toContain('North Entrance Lens');
    mockSiteId = 'site-a';
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });

    const floorSelect = container.querySelector<HTMLSelectElement>(
      'select[aria-label="filters.view"]',
    )!;
    expect(Array.from(floorSelect.options).find((option) => option.textContent === 'North Floor')?.value)
      .toBe('agent-a');
    await act(async () => {
      floorSelect.value = 'agent-a';
      floorSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('North Entrance Lens');
    expect(container.textContent).not.toContain('Loading Dock Lens');
    await act(async () => {
      sockets.at(-1)!.onmessage?.({ data: JSON.stringify({ kind: 'analytics_update', cameraId: 'registry-a' }) });
      jest.advanceTimersByTime(250);
    });
    const scopedRead = fetchMock.mock.calls.filter(([url]) => String(url).startsWith('/web-api/analytics/directory')).at(-1)!;
    expect(new URL(String(scopedRead[0]), 'https://test.invalid').searchParams.get('siteId')).toBe('site-a');
    expect(new URL(String(scopedRead[0]), 'https://test.invalid').searchParams.get('agentId')).toBe('agent-a');
    const cameraRow = Array.from(container.querySelectorAll('tbody tr')).find((row) =>
      row.textContent?.includes('North Entrance Lens'),
    )!;
    await act(async () => {
      cameraRow.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          String(url) === '/web-api/analytics/units/registry-a/history?range=day&type=camera',
      ),
    ).toBe(true);

    // A cached registry result must not keep directory/selector metadata visible after access is removed.
    mockAccess = {
      ...mockAccess,
      permissions: mockAccess.permissions.filter(
        (permission) => permission !== 'camera.registry.read',
      ),
    };
    fetchMock.mockClear();
    await act(async () => {
      root.render(React.createElement(AnalyticsPage));
    });
    expect(container.textContent).not.toContain('North Entrance Lens');
    expect(container.querySelector('tbody')?.textContent).not.toContain('registry-a');
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/cameras'))).toBe(false);

    mockAccess = {
      ...mockAccess,
      permissions: [...mockAccess.permissions, 'camera.registry.read'],
    };
    for (const status of [401, 403]) {
      registryStatus = 200;
      await act(async () => {
        root.render(React.createElement(AnalyticsPage, { key: `allowed-${status}` }));
      });
      expect(container.textContent).toContain('North Entrance Lens');
      registryStatus = status;
      fetchMock.mockClear();
      mockDeleteKv.mockClear();
      await act(async () => {
        root.render(React.createElement(AnalyticsPage, { key: `denied-${status}` }));
      });
      expect(
        fetchMock.mock.calls.some(([url]) => String(url) === '/web-api/cameras/registry'),
      ).toBe(true);
      expect(container.textContent).not.toContain('North Entrance Lens');
      expect(container.textContent).not.toContain('registry-a');
      expect(mockDeleteKv).toHaveBeenCalled();
      expect(
        fetchMock.mock.calls.some(
          ([url]) =>
            String(url).includes('/live/cameras') || String(url).startsWith('/web-api/cameras?'),
        ),
      ).toBe(false);
    }
    // Non-auth failures retain the inventory hook's existing cached-metadata fallback.
    registryStatus = 200;
    await act(async () => {
      root.render(React.createElement(AnalyticsPage, { key: 'before-unavailable' }));
    });
    registryStatus = 503;
    await act(async () => {
      root.render(React.createElement(AnalyticsPage, { key: 'unavailable' }));
    });
    expect(container.textContent).toContain('North Entrance Lens');
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    mockMenuLnpr = false;
    jest.useRealTimers();
  }
});

it('uses registry identities and one selected incident interval for summary, queue and fixed links', async () => {
  jest.useFakeTimers();
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previousAccess = mockAccess;
  const previousSiteId = mockSiteId;
  mockSiteId = 'site-a';
  mockSearchParams = new URLSearchParams();
  mockAccess = {
    principalType: 'user', principalIds: ['reader'], roles: [],
    permissions: ['camera.registry.read', 'analytics.infrastructure.read', 'alerts.response_policies.read'],
  };
  mockMenuAlerts = true;
  const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const payload = url === '/web-api/cameras/registry'
      ? { items: [{ id: 'registry-queue', cameraId: 'local-queue', name: 'Queue Lens', site: 'site-a' }] }
      : url.startsWith('/web-api/analytics/infrastructure')
        ? { floors: 0, stores: 0, storesPerFloor: 0, alertsByFloor: [], alertsByZone: [] }
        : url.startsWith('/web-api/analytics/queue-breaches')
          ? { total: 0, detectionTotal: 0, newTotal: 0, ongoingTotal: 0, items: [], completeness: 'complete' }
          : null;
    if (payload === null) throw new Error(`Unexpected endpoint: ${url}`);
    return { ok: true, status: 200, json: async () => payload } as Response;
  });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = fetchMock;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const latestQuery = (endpoint: string) => new URL(String(fetchMock.mock.calls.filter(
    ([url]) => String(url).startsWith(`/web-api/analytics/${endpoint}`),
  ).at(-1)![0]), 'https://test.invalid').searchParams;
  const click = async (text: string) => act(async () => {
    Array.from(container.querySelectorAll('button')).find((button) => button.textContent === text)!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  try {
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(container.querySelector('a[href^="/alerts?"]')).toBeNull();
    mockAccess = { ...mockAccess, permissions: [...mockAccess.permissions!, 'alerts.alerts.read'] };
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(container.querySelector('a[href^="/alerts?"]')).not.toBeNull();
    expect(latestQuery('infrastructure').get('from')).toBe(latestQuery('queue-breaches').get('from'));
    expect(latestQuery('infrastructure').get('to')).toBe(latestQuery('queue-breaches').get('to'));
    expect(latestQuery('infrastructure').get('from')).not.toBeNull();
    const camera = container.querySelector<HTMLSelectElement>('select[aria-label="queue.cameraLabel"]')!;
    expect(Array.from(camera.options).map((option) => option.value)).toEqual(['', 'registry-queue']);
    await act(async () => {
      camera.value = 'registry-queue';
      camera.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await click('queue.apply');
    expect(latestQuery('queue-breaches').get('cameraId')).toBe('registry-queue');
    await click('ranges.month');
    expect(latestQuery('infrastructure').get('from')).toBe(latestQuery('queue-breaches').get('from'));
    expect(latestQuery('infrastructure').get('to')).toBe(latestQuery('queue-breaches').get('to'));
    expect(Number(latestQuery('infrastructure').get('to')) - Number(latestQuery('infrastructure').get('from')))
      .toBe(30 * 86_400_000);
    mockSearchParams = new URLSearchParams('from=10&to=20');
    await act(async () => { root.render(React.createElement(AnalyticsPage, { key: 'fixed-period' })); });
    await click('ranges.month');
    for (const endpoint of ['infrastructure', 'queue-breaches']) {
      expect(latestQuery(endpoint).get('from')).toBe('10');
      expect(latestQuery(endpoint).get('to')).toBe('20');
    }
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
    globalThis.fetch = previousFetch;
    mockAccess = previousAccess;
    mockSiteId = previousSiteId;
    mockMenuAlerts = false;
    mockSearchParams = new URLSearchParams();
    jest.useRealTimers();
  }
});

it('coalesces notice bursts, queues one trailing refresh, and unwinds failures and old scopes', async () => {
  jest.useFakeTimers();
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockSiteId = 'site-a';
  mockAccess = { tenant: { realm: 'registry-test', displayName: 'Registry Test' }, principalType: 'user', principalIds: ['reader'], roles: [],
    permissions: ['analytics.directory.read', 'analytics.global_kpis.read', 'analytics.trends.read', 'analytics.perimeters.read', 'ws.tickets.execute', 'camera.registry.read'] };
  mockFetchWsTicket.mockResolvedValue('analytics-ticket');
  const sockets: Array<{ onopen?: (() => void) | null; onmessage?: ((event: { data: string }) => void) | null; close: jest.Mock }> = [];
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = jest.fn(() => {
    const socket = { close: jest.fn() };
    sockets.push(socket);
    return socket;
  }) as unknown as typeof WebSocket;
  const response = (siteId: string, entries: number) => ({ ok: true, status: 200, json: async () => ({ data: [], recordedActivity: {
    responseVersion: 'analytics.recorded-crossings.v1', status: 'available', tenantId: 'registry-test', siteId,
    fromInclusive: '2026-10-31T00:00:00.000Z', toExclusive: '2026-10-31T01:00:00.000Z', timezone: 'Asia/Kolkata',
    observedAt: '2026-10-31T00:30:00.000Z', coverage: 'partial', entries, exits: 0,
    buckets: [{ fromInclusive: '2026-10-31T00:00:00.000Z', toExclusive: '2026-10-31T01:00:00.000Z', label: '05:30', entries, exits: 0 }],
  } }) } as Response);
  let deferReads = false;
  const pending: Array<{ resolve: (result: Response) => void; reject: (error: Error) => void }> = [];
  const fetchMock = jest.fn((input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input), 'https://test.invalid');
    if (url.pathname === '/web-api/cameras/registry') return Promise.resolve({ ok: true, status: 200,
      json: async () => ({ items: [
        ...Array.from({ length: 100 }, (_, index) => ({ id: `camera-${index}`, site: 'site-a', name: `Camera ${index}` })),
        { id: 'wrong-site-camera', site: 'site-b', name: 'Other site' },
      ] }) } as Response);
    if (url.pathname === '/web-api/analytics/directory') return Promise.resolve({ ok: true, status: 200,
      json: async () => ({ stores: [], passages: [], perimeters: [] }) } as Response);
    if (url.pathname === '/web-api/analytics/global-kpis') return Promise.resolve({ ok: true, status: 200, json: async () => ({}) } as Response);
    if (url.pathname !== '/web-api/analytics/trends') throw new Error(`Unexpected endpoint: ${input}`);
    return deferReads ? new Promise((resolve, reject) => { pending.push({ resolve, reject }); })
      : Promise.resolve(response(url.searchParams.get('siteId')!, 7));
  });
  globalThis.fetch = fetchMock;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const burst = () => {
    for (let index = 0; index < 100; index++) {
      sockets.at(-1)!.onmessage?.({ data: JSON.stringify({ kind: 'analytics_update', cameraId: mockSiteId === 'site-b' ? 'wrong-site-camera' : `camera-${index}` }) });
    }
  };
  let mounted = true;
  try {
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    await act(async () => { sockets.at(-1)!.onopen?.(); });
    fetchMock.mockClear();
    mockRefetchOperatorFacts.mockClear();
    deferReads = true;
    await act(async () => {
      for (const cameraId of ['unknown-camera', 'wrong-site-camera'])
        sockets.at(-1)!.onmessage?.({ data: JSON.stringify({ kind: 'analytics_update', cameraId }) });
      jest.advanceTimersByTime(250);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockRefetchOperatorFacts).not.toHaveBeenCalled();
    await act(async () => { burst(); jest.advanceTimersByTime(250); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/web-api/analytics/trends?');
    expect(mockRefetchOperatorFacts).toHaveBeenCalledTimes(1);
    await act(async () => { burst(); jest.advanceTimersByTime(500); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockRefetchOperatorFacts).toHaveBeenCalledTimes(1);
    await act(async () => { pending[0].resolve(response('site-a', 8)); });
    await act(async () => { jest.advanceTimersByTime(250); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mockRefetchOperatorFacts).toHaveBeenCalledTimes(2);
    await act(async () => { pending[1].reject(new Error('owner unavailable')); });
    await act(async () => { burst(); jest.advanceTimersByTime(250); });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(mockRefetchOperatorFacts).toHaveBeenCalledTimes(3);
    const oldSocket = sockets.at(-1)!;
    await act(async () => { burst(); });
    deferReads = false;
    mockSiteId = 'site-b';
    await act(async () => { root.render(React.createElement(AnalyticsPage)); });
    expect(oldSocket.close).toHaveBeenCalledTimes(1);
    expect(oldSocket.onmessage).toBeNull();
    const afterScopeChange = fetchMock.mock.calls.length;
    expect(container.querySelector('[data-testid="recorded-crossing-entries"]')?.textContent).toBe('7');
    await act(async () => {
      pending[2].resolve(response('site-a', 98765));
      jest.advanceTimersByTime(500);
    });
    expect(fetchMock).toHaveBeenCalledTimes(afterScopeChange);
    expect(container.querySelector('[data-testid="recorded-crossing-entries"]')?.textContent).toBe('7');
    expect(container.textContent).not.toContain('98,765');
    await act(async () => { sockets.at(-1)!.onopen?.(); burst(); jest.advanceTimersByTime(250); });
    expect(new URL(String(fetchMock.mock.calls.at(-1)![0]), 'https://test.invalid').searchParams.get('siteId')).toBe('site-b');
    await act(async () => { burst(); root.unmount(); });
    mounted = false;
    const afterUnmount = fetchMock.mock.calls.length;
    const factsAfterUnmount = mockRefetchOperatorFacts.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(fetchMock).toHaveBeenCalledTimes(afterUnmount);
    expect(mockRefetchOperatorFacts).toHaveBeenCalledTimes(factsAfterUnmount);
    expect(sockets.at(-1)!.onmessage).toBeNull();
  } finally {
    if (mounted) await act(async () => { root.unmount(); });
    container.remove();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    jest.useRealTimers();
  }
});
