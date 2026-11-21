/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useAgents, useZonesRegistry, useAlerts, useWatchlist, useSites, useRecordings, useInventoryCameras, type AlertsFilter } from './use-mock-data';
import { extractAiRuleAlertExportFields, formatAiRuleAlertSummary } from '@/lib/ai-rule-alert-summary';
import { useFiltersStore } from '@/store/filters';
import { resolveAlertsCameraScope } from '@/lib/alerts-camera-scope';
import { resolveCameraPolicyApplication } from '@/lib/camera-stream-policy';

jest.mock('react', () =>
  jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })),
);
jest.mock('react/jsx-runtime', () =>
  jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })),
);
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
let mockLoading = false;
let mockPermissions: string[] = [];
let mockScopedPermissions: string[] = [];
const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
let mockSearch = '';
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mockSearch) }));
beforeEach(() => {
  mockSearch = '';
  useFiltersStore.getState().setSiteId('all');
});

it.each(['siteId=stale-site', 'siteId=all', ''])('opens an exact alert independently of saved list filters and clears denied rows (%s)', async (siteSearch) => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  const authorizedId = `linked-alert-${siteSearch || 'legacy'}`;
  let denied = false;
  const fetchMock = jest.fn(async (input: RequestInfo | URL) => {
    if (denied) return { ok: false, status: 403 } as Response;
    const id = new URL(String(input), 'https://staging.veyviz.com').searchParams.get('alertId');
    return { ok: true, json: async () => ({ data: id === authorizedId ? [{
      id, cameraId: 'authorized-camera', siteId: 'authorized-site', ts: 1,
      type: 'queue', severity: 'high', summary: 'Queue reached capacity',
    }] : [], meta: { page: 1, limit: 1, total: id === authorizedId ? 1 : 0 } }) } as Response;
  });
  global.fetch = fetchMock;
  useFiltersStore.getState().setSiteId('stale-site');
  mockSearch = siteSearch;
  let filters: AlertsFilter = {
    alertId: authorizedId, siteId: 'stale-site', cameraId: 'unavailable-camera',
    page: 40, limit: 50, from: 1791460800000, to: 1791547200000,
    type: 'restricted', severity: 'low', category: 'suspicious', floorId: 'stale-floor',
    zoneId: 'stale-zone', tag: 'stale-tag', query: 'another incident',
    view: 'incidents', projection: 'summary', timeBasis: 'detection_event_time',
  };
  const root = createRoot(document.createElement('div'));
  let result: ReturnType<typeof useAlerts> | undefined;
  const Probe = () => { result = useAlerts(filters); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    const params = new URL(String(fetchMock.mock.calls[0][0]), 'https://staging.veyviz.com').searchParams;
    expect(Object.fromEntries(params)).toEqual({ alertId: authorizedId, page: '1', limit: '1', view: 'events' });
    expect(result!.alerts.map(row => row.id)).toEqual([authorizedId]);
    expect(result!.page).toBe(1);
    denied = true;
    await act(async () => { await result!.refetch(); });
    expect(result!.alerts).toEqual([]);
    expect(result!.error).toBeTruthy();
    denied = false;
    filters = { ...filters, alertId: 'foreign-alert' };
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result!.alerts).toEqual([]);
    expect(result!.total).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  } finally { await act(async () => { root.unmount(); }); global.fetch = originalFetch; }
});

it('sends exact registered camera scope and never issues an all-camera request for an unavailable selection', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  const fetchMock = jest.fn(async (_input: RequestInfo | URL) => ({ ok: true, json: async () => ({ data: [], meta: { total: 0 } }) } as Response));
  global.fetch = fetchMock;
  const camera = { id: 'agent-camera-R0929', cameraId: 'cam-R0929', site: 'site-a', tenantId: 'hook-permissions' };
  let selected = 'cam-r0929';
  let ready = false;
  const root = createRoot(document.createElement('div'));
  const Probe = () => {
    const scope = resolveAlertsCameraScope(selected, [camera], { tenantId: 'hook-permissions', siteId: 'site-a', ready });
    useAlerts({ cameraId: scope.cameraId, tag: 'da02-wire-identity' }, { enabled: scope.available });
    return null;
  };
  try {
    mockSearch = 'siteId=site-a';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(fetchMock).not.toHaveBeenCalled();
    ready = true;
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(new URL(String(fetchMock.mock.calls[0][0]), 'https://staging.veyviz.com').searchParams.get('cameraId')).toBe(camera.id);
    selected = 'unknown-camera';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    selected = 'all';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetchMock.mock.calls[1][0]), 'https://staging.veyviz.com').searchParams.has('cameraId')).toBe(false);
  } finally { await act(async () => { root.unmount(); }); global.fetch = originalFetch; }
});

it.each([true, false])('trusts complete registry metadata but not legacy inventory (registry available: %s)', async (registryAvailable) => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/cameras/registry') && !registryAvailable) {
      return { ok: false, status: 404, text: async () => 'Not found' } as Response;
    }
    return { ok: true, json: async () => ({ data: [{ id: 'registered-R0929', cameraId: 'cam-R0929', site: 'site-a' }] }) } as Response;
  });
  const root = createRoot(document.createElement('div'));
  let result: ReturnType<typeof useInventoryCameras> | undefined;
  const Probe = () => { result = useInventoryCameras({ includeLiveStatus: false }); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result!.registryComplete).toBe(registryAvailable);
    expect(result!.cameras[0].id).toBe('registered-R0929');
  } finally { await act(async () => { root.unmount(); }); global.fetch = originalFetch; }
});

it('shows live runtime only for the matching ready Inventory camera and clears it on refresh', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  const runtime = { healthState: 'streaming', sdRunning: true, lastAppliedVersion: 3 };
  let includeRuntime = true;
  let denied = false;
  const registry = [
    { id: 'current-camera', agentId: 'floor-a', cameraId: 'cam-1', site: 'site-a', streamStatus: 'down' },
    { id: 'other-floor-camera', agentId: 'floor-b', cameraId: 'cam-1', site: 'site-a', streamStatus: 'down' },
  ];
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const pathname = new URL(String(input), 'https://staging.veyviz.com').pathname;
    if (denied && pathname.endsWith('/live/cameras')) return { ok: false, status: 403 } as Response;
    return { ok: true, json: async () => ({ data: pathname.endsWith('/cameras/registry') ? registry : [
      { agentId: ' floor-a ', cameraId: ' cam-1 ', status: 'online', ...(includeRuntime ? { streamRuntime: runtime } : {}) },
      { agentId: 'floor-b', cameraId: 'cam-1', status: 'online', readinessStatus: 'unavailable', streamRuntime: runtime },
      { agentId: 'floor-c', cameraId: 'cam-1', status: 'online', streamRuntime: runtime },
    ] }) } as Response;
  });
  const root = createRoot(document.createElement('div'));
  let result: ReturnType<typeof useInventoryCameras> | undefined;
  const Probe = () => { result = useInventoryCameras(); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result!.cameras).toHaveLength(2);
    expect(result!.cameras[0]).toMatchObject({ id: 'current-camera', streamStatus: 'up', streamRuntime: runtime });
    expect(resolveCameraPolicyApplication({ policyVersion: 3, runtime: result!.cameras[0].streamRuntime })).toBe('applied');
    expect(result!.cameras[1]).toMatchObject({ id: 'other-floor-camera', streamStatus: 'down' });
    expect(result!.cameras[1].streamRuntime).toBeUndefined();

    includeRuntime = false;
    await act(async () => { await result!.refetch(); });
    expect(result!.cameras[0].streamRuntime).toBeUndefined();

    denied = true;
    await act(async () => { await result!.refetch(); });
    expect(result!.cameras).toEqual([]);
  } finally { await act(async () => { root.unmount(); }); global.fetch = originalFetch; }
});

it('maps owner recording milliseconds to displayed times and leaves missing or invalid timestamps empty', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ data: [
    { recordingId: 'five-seconds', cameraId: 'camera-a', tStart: 1791694800000, tEnd: 1791694805000 },
    { recordingId: 'missing-start', cameraId: 'camera-a', tEnd: 1791694805000 },
    { recordingId: 'invalid-start', cameraId: 'camera-a', tStart: Number.NaN, tEnd: 1791694805000 },
    { recordingId: 'out-of-range-end', cameraId: 'camera-a', tStart: 1791694800000, tEnd: 8_640_000_000_000_001 },
  ] }) } as Response));
  const root = createRoot(document.createElement('div'));
  let result: ReturnType<typeof useRecordings> | undefined;
  const Probe = () => { result = useRecordings(); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result!.segments.map(({ id, start, end }) => ({ id, start, end }))).toEqual([
      { id: 'five-seconds', start: '2026-10-11T05:00:00.000Z', end: '2026-10-11T05:00:05.000Z' },
      { id: 'missing-start', start: '', end: '2026-10-11T05:00:05.000Z' },
      { id: 'invalid-start', start: '', end: '2026-10-11T05:00:05.000Z' },
      { id: 'out-of-range-end', start: '2026-10-11T05:00:00.000Z', end: '' },
    ]);
  } finally { await act(async () => { root.unmount(); }); global.fetch = originalFetch; }
});

it('retains archived sites and their pending runtime state in the historical selector catalog', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ data: [
    { id: 'legacy-active', name: 'Legacy' },
    { id: 'unnamed-site' },
    { id: 'code-like-site', name: 'code-like-site' },
    { id: 'spaced-site', name: '  West-wing_01  ' },
    { id: 'archived-site', name: 'History', status: 'archived', archivedAt: '2026-10-11T06:00:00Z',
      archivedBy: 'site-manager', archiveRuntime: { state: 'pending', generation: 2 } },
  ] }) } as Response));
  const root = createRoot(document.createElement('div'));
  let result: ReturnType<typeof useSites> | undefined;
  const Probe = () => { result = useSites(); return null; };
  try {
    mockSearch = 'siteId=archived-site';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe('/web-api/sites');
    expect(result!.sites).toHaveLength(5);
    expect(result!.sites.slice(1, 4).map(site => site.name)).toEqual([
      'Site name unavailable', 'code-like-site', '  West-wing_01  ',
    ]);
    expect(result!.sites[0].status).toBeUndefined();
    expect(result!.sites[4]).toMatchObject({ status: 'archived', archivedBy: 'site-manager',
      archivedAt: '2026-10-11T06:00:00Z', archiveRuntime: { state: 'pending', generation: 2 } });
  } finally { await act(async () => { root.unmount(); }); global.fetch = originalFetch; }
});

it('clears previous-site rows and ignores a late response after a global site switch', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  const pending = new Map<string, (value: Response) => void>();
  const fetchMock = jest.fn((input: RequestInfo | URL) => new Promise<Response>((resolve) => {
    pending.set(new URL(String(input), 'https://staging.veyviz.com').searchParams.get('siteId')!, resolve);
  }));
  global.fetch = fetchMock;
  const root = createRoot(document.createElement('div'));
  let result: ReturnType<typeof useAlerts> | undefined;
  const Probe = () => { result = useAlerts({ tag: 'site-race-original' }); return null; };
  const response = (id: string) => ({ ok: true, json: async () => ({ data: [{ id, cameraId: id, ts: 1, type: 'queue', severity: 'high' }], meta: { page: 1, limit: 200, total: 1 } }) } as Response);
  try {
    mockSearch = 'siteId=race-a';
    await act(async () => { root.render(React.createElement(Probe)); });
    mockSearch = 'siteId=race-b';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result!.alerts).toEqual([]);
    await act(async () => { pending.get('race-b')!(response('current-b')); });
    expect(result!.alerts[0].id).toBe('current-b');
    await act(async () => { pending.get('race-a')!(response('late-a')); });
    expect(result!.alerts.map(row => row.id)).toEqual(['current-b']);
    mockSearch = 'siteId=race-c';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result!.alerts).toEqual([]);
  } finally { await act(async () => { root.unmount(); }); global.fetch = originalFetch; }
});

it('requests site-scoped Watchlist matches without locally filtering the tenant-wide catalog', async () => {
  const originalFetch = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({
    data: [{ id: 'tenant-person' }], matches: [{ id: 'site-match' }], summary: { total: 3 },
  }) } as Response));
  const root = createRoot(document.createElement('div'));
  let result: ReturnType<typeof useWatchlist> | undefined;
  const Probe = () => { result = useWatchlist({ personId: 'tenant-person' }); return null; };
  try {
    mockSearch = 'siteId=watchlist-site';
    await act(async () => { root.render(React.createElement(Probe)); });
    const params = new URL(String((global.fetch as jest.Mock).mock.calls[0][0]), 'https://staging.veyviz.com').searchParams;
    expect(Object.fromEntries(params)).toEqual({ siteId: 'watchlist-site', personId: 'tenant-person' });
    expect(result!.people[0].id).toBe('tenant-person');
    expect(result!.matches[0].id).toBe('site-match');
  } finally { await act(async () => { root.unmount(); }); global.fetch = originalFetch; }
});
jest.mock('@/hooks/use-effective-access', () => ({
  useEffectiveAccess: () => ({ loading: mockLoading, access: {
    permissions: mockPermissions, scopedPermissions: mockScopedPermissions,
  } }),
}));
jest.mock('next-auth/react', () => ({ useSession: () => ({
  status: 'authenticated',
  data: { tenant: 'hook-permissions', subject: 'reader', sessionHandle: 'reader-session', user: { email: 'reader@example.test' } },
}) }));
jest.mock('@/lib/pwa/indexed-db', () => ({ getKv: async () => null, setKv: async () => {}, deleteKv: async () => {} }));
jest.mock('@/store/alertsStream', () => ({ useAlertsStream: (select: (state: unknown) => unknown) =>
  select({ connectionRevision: 0, connect: mockConnect, disconnect: mockDisconnect }),
}));

it('keeps permitted alert reads while skipping unauthorized optional data and reconnects when access is granted', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  const fetchMock = jest.fn(async (_input: RequestInfo | URL) => ({ ok: true, json: async () => ({ items: [] }) } as Response));
  global.fetch = fetchMock;
  const element = document.createElement('div');
  const root = createRoot(element);
  const Probe = () => { useAgents(); useZonesRegistry(); useAlerts(); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(fetchMock.mock.calls.map(call => String(call[0])).some(url => url.startsWith('/web-api/alerts'))).toBe(true);
    expect(fetchMock.mock.calls.map(call => String(call[0])).some(url => /\/agents|\/zones/.test(url))).toBe(false);
    expect(mockConnect).not.toHaveBeenCalled();
    mockScopedPermissions = ['topology.agents.read', 'topology.zones.read'];
    mockPermissions = ['ws.tickets.execute'];
    mockLoading = true;
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(mockConnect).not.toHaveBeenCalled();
    mockLoading = false;
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(fetchMock.mock.calls.map(call => String(call[0]))).toEqual(expect.arrayContaining([
      '/web-api/agents?limit=200', '/web-api/zones',
    ]));
    expect(mockConnect).toHaveBeenCalledTimes(1);
    mockPermissions = [];
    mockScopedPermissions = [];
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(mockDisconnect).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { root.unmount(); });
    global.fetch = originalFetch;
  }
});

it.each([
  [{ view: 'incidents', projection: 'summary' }, 'summary'],
  [{ view: 'incidents' }, null],
  [{ view: 'events', projection: 'summary' }, null],
  [{}, null],
] as const)('requests the explicitly opted-in incident projection for %p', async (filters, projection) => {
  mockSearch = 'siteId=site-1';
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = global.fetch;
  const payload = {
    summary: 'Queue reached capacity',
    sourceSystem: 'machine', messageContract: 'alert.v2', messageId: 'message-1',
    lifecycleStage: 'active', title: 'Queue alert',
    aiRule: {
      ruleId: 'rule-1', ruleName: 'Entry queue', intent: 'queue_zone', geometryId: 'geometry-1',
      calibrationVersion: 2, criteriaHash: 'sha256:1234567890', criteriaSummary: 'Depth above 5',
      criteriaRevisionId: 'revision-1', thresholdType: 'queue_depth',
      metrics: { queueDepth: 6, occupancy: 8, subjectCount: 8, dwellSeconds: 10 },
      thresholds: { queueDepthThreshold: 5, crowdThreshold: 7 },
    },
  };
  const fetchMock = jest.fn(async (_input: RequestInfo | URL) => ({
    ok: true,
    json: async () => ({ data: [{
      id: 'event-1', cameraId: 'camera-1', siteId: 'site-1', ts: 1791460800000,
      type: 'queue', severity: 'high', category: 'operational', payload,
      incidentId: 'incident-1', incidentStatus: 'active', firstSeenAt: 1791460700000,
      lastSeenAt: 1791460800000, detectionCount: 6, ruleId: 'rule-1', ruleVersion: '2',
      ruleName: 'Entry queue', subjectId: 'subject-1', alertTags: ['entry'],
      snapshotUrl: '/web-api/media/snapshot-1', alertRecordingUrl: '/web-api/media/recording-1',
      latestImage: { sourceEventId: 'image-1', capturedAt: 1791460799000 },
      notificationEventId: 'notification-1',
      ...(projection ? {} : { sourceEventIds: ['event-1', 'event-2'] }),
    }], meta: { page: 2, limit: 17, total: 1 } }),
  } as Response));
  global.fetch = fetchMock;
  const root = createRoot(document.createElement('div'));
  let result: ReturnType<typeof useAlerts> | undefined;
  const query: AlertsFilter = { ...filters, page: 2, limit: 17, siteId: 'ignored-module-site', tag: 'entry' };
  const Probe = () => { result = useAlerts(query); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    const url = new URL(String(fetchMock.mock.calls[0][0]), 'https://staging.veyviz.com');
    expect(url.pathname).toBe('/web-api/alerts');
    expect(url.searchParams.get('projection')).toBe(projection);
    expect(url.searchParams.get('siteId')).toBe('site-1');
    expect(url.searchParams.get('tag')).toBe('entry');
    const row = result!.alerts[0];
    expect(row).toEqual(expect.objectContaining({
      incidentId: 'incident-1', detectionCount: 6, payloadShort: 'Queue reached capacity',
      ruleId: 'rule-1', ruleName: 'Entry queue', notificationEventId: 'notification-1',
      snapshotUrl: '/web-api/media/snapshot-1', alertRecordingUrl: '/web-api/media/recording-1',
      latestImage: { sourceEventId: 'image-1', capturedAt: 1791460799000 },
      alertTags: ['entry'], payload,
    }));
    expect(row.sourceEventIds).toEqual(projection ? undefined : ['event-1', 'event-2']);
    expect(extractAiRuleAlertExportFields(row.payload)).toEqual({
      aiRuleId: 'rule-1', aiRuleName: 'Entry queue', aiRuleIntent: 'queue_zone',
      aiRuleGeometryId: 'geometry-1', aiRuleCalibrationVersion: 2,
      aiRuleCriteriaHash: 'sha256:1234567890', aiRuleCriteriaSummary: 'Depth above 5',
      aiRuleQueueDepth: 6, aiRuleOccupancy: 8, aiRuleSubjectCount: 8,
    });
    expect(formatAiRuleAlertSummary(row.payload)).toContain('threshold 5');
    expect(result!.total).toBe(1);
  } finally {
    await act(async () => { root.unmount(); });
    global.fetch = originalFetch;
  }
});
