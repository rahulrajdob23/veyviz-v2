/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useAgents, useZonesRegistry, useAlerts, type AlertsFilter } from './use-mock-data';
import { extractAiRuleAlertExportFields, formatAiRuleAlertSummary } from '@/lib/ai-rule-alert-summary';

jest.mock('react', () =>
  jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })),
);
jest.mock('react/jsx-runtime', () =>
  jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })),
);
let mockLoading = false;
let mockPermissions: string[] = [];
let mockScopedPermissions: string[] = [];
const mockConnect = jest.fn();
const mockDisconnect = jest.fn();
jest.mock('@/hooks/use-effective-access', () => ({
  useEffectiveAccess: () => ({ loading: mockLoading, access: {
    permissions: mockPermissions, scopedPermissions: mockScopedPermissions,
  } }),
}));
jest.mock('next-auth/react', () => ({ useSession: () => ({
  data: { tenant: 'hook-permissions', user: { email: 'reader@example.test' } },
}) }));
jest.mock('@/lib/pwa/indexed-db', () => ({ getKv: async () => null, setKv: async () => {} }));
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
  const query: AlertsFilter = { ...filters, page: 2, limit: 17, siteId: 'site-1', tag: 'entry' };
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
