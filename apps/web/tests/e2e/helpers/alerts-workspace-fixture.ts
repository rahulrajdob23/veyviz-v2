import type { Page } from '@playwright/test';

export const workspaceEventTime = Date.UTC(2026, 8, 30, 6, 0, 0);
export const workspaceIncident = {
  id: 'event-entrance', incidentId: 'incident-entrance', ts: workspaceEventTime,
  cameraId: 'cam-05', cameraName: 'Main Gate Camera', siteId: 'kgf-studio',
  floorId: 'ground-floor', floorName: 'Ground Floor', zoneId: 'entrance', zoneName: 'Entrance',
  type: 'queue_threshold_exceeded', severity: 'critical', category: 'operational',
  payloadShort: 'Gate queue exceeded its limit', incidentSummary: 'Gate queue exceeded its limit',
  triageStatus: 'new', triageVersion: 0, incidentStatus: 'active', detectionCount: 3,
  firstSeenAt: workspaceEventTime - 3000, lastSeenAt: workspaceEventTime,
  snapshotUrl: '/web-api/media/alerts/event-entrance/preview',
  alertRecordingUrl: '/web-api/media/alerts/event-entrance/clip',
  payload: { aiRule: { thresholdType: 'ai_rule_queue_threshold', ruleId: 'queue-rule', ruleName: 'Gate queue rule', metrics: { queueDepth: 12 }, thresholds: { queueDepthThreshold: 11 } } },
};

/** Browser contract fixtures only. Actual owner/media acceptance is a separate staging gate. */
export async function mockWorkspaceApis(page: Page) {
  const requests: URL[] = [];
  const bucket = (id: string, kind?: string) => ({ id, kind, count: 1, critical: 1, high: 0, medium: 0, low: 0 });
  const json = (value: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
  await page.route('**/web-api/legal/me', (route) => route.fulfill(json({ productAccessAllowed: true, acceptedDocuments: [], missingDocuments: [], currentRequiredDocuments: [] })));
  await page.route('**/web-api/iam/me', (route) => route.fulfill(json({ principalType: 'user', principalIds: ['e2e-admin'], roles: ['admin'], scopedPermissions: [],
    permissions: ['alerts.alerts.read', 'alerts.alerts.write', 'alerts.stats.read', 'topology.sites.read', 'topology.agents.read', 'topology.cameras.read', 'topology.zones.read', 'ws.tickets.execute', 'camera.streams.read', 'analytics.infrastructure.read'] })));
  await page.route('**/web-api/ws-ticket*', (route) => route.fulfill(json({ ticket: 'workspace-browser-fixture' })));
  await page.route('**/web-api/sites*', (route) => route.fulfill(json({ data: [{ id: 'kgf-studio', name: 'Kgf Studio' }] })));
  await page.route('**/web-api/agents*', (route) => route.fulfill(json({ data: [{ id: 'ground-floor', name: 'Ground Floor', siteId: 'kgf-studio' }] })));
  await page.route('**/web-api/zones*', (route) => route.fulfill(json({ data: [{ id: 'entrance', name: 'Entrance', floorId: 'ground-floor' }] })));
  await page.route('**/web-api/cameras/registry*', (route) => route.fulfill(json({ data: [{ id: 'registry-cam-05', cameraId: 'cam-05', name: 'Main Gate Camera', agentId: 'ground-floor', zoneId: 'entrance', site: 'kgf-studio', streamStatus: 'up', permitted: true }] })));
  await page.route('**/web-api/live/cameras*', (route) => route.fulfill(json({ data: [] })));
  await page.route('**/web-api/alerts/taxonomy*', (route) => route.fulfill(json({ data: [{ key: 'queue_threshold_exceeded', label: 'Queue threshold exceeded', category: 'operational', enabled: true }] })));
  await page.route('**/web-api/alerts/preferences', (route) => route.fulfill(json({ revision: 0, savedViews: [], typePins: [], topologyPins: [], removedDefaultViewIds: [] })));
  await page.route('**/web-api/alerts/facets*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return route.fulfill(json({ window: { from: Number(params.get('from')), to: Number(params.get('to')) }, generatedAt: Date.now(), total: 1, detectionCount: 3, olderCriticalCount: 0,
      dimensions: { severity: [bucket('critical')], category: [bucket('operational')], type: [bucket('queue_threshold_exceeded')], topology: [bucket('kgf-studio', 'site'), bucket('ground-floor', 'floor'), bucket('entrance', 'zone'), bucket('registry-cam-05', 'camera')] } }));
  });
  await page.route(/\/web-api\/alerts(?:\?.*)?$/, (route) => {
    const url = new URL(route.request().url()); requests.push(url);
    const query = url.searchParams;
    const cameraId = query.get('cameraId');
    const data = cameraId && !['cam-05', 'registry-cam-05'].includes(cameraId) ? [] : [workspaceIncident];
    return route.fulfill(json({ data, meta: { page: 1, limit: 50, total: data.length,
      window: { from: Number(query.get('from') || workspaceEventTime - 7_200_000), to: Number(query.get('to') || workspaceEventTime + 1000) },
      generatedAt: Date.now(), nextCursor: query.has('cursor') ? null : 'owned-next-cursor', hasMore: !query.has('cursor'), detectionCount: data.length * 3 } }));
  });
  await page.route('**/web-api/alerts/incidents/incident-entrance', (route) => route.fulfill(json({ ...workspaceIncident, id: 'incident-entrance', status: 'active', triageHistory: [], sourceEvents: [1, 2, 3].map((index) => ({ id: `source-${index}`, ts: workspaceEventTime + index, summary: `Owned detection ${index}` })) })));
  await page.route('**/web-api/alerts/event-entrance/deliveries*', (route) => route.fulfill(json({ data: [{ id: 'delivery-1', channel: 'whatsapp', status: 'sent', recipientMasked: '+91***6977' }] })));
  await page.route('**/web-api/alerts/incidents/incident-entrance/deliveries*', (route) => route.fulfill(json({ data: [{ id: 'delivery-1', channel: 'whatsapp', status: 'sent', recipientMasked: '+91***6977' }] })));
  await page.route('**/web-api/alerts/stats*', (route) => route.fulfill(json({ total: 1, byFloor: [], from: workspaceEventTime - 7_200_000, to: workspaceEventTime + 1000 })));
  return { requests, json };
}
