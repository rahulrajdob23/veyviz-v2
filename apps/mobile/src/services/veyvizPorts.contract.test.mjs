import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const loadPorts = () => loadServiceModule('veyvizPorts.ts');

test('fresh complete empty inventory stays distinct from partial and missing owner metadata', async () => {
  for (const [meta, expected] of [
    [{ page: 1, limit: 50, total: 0 }, 'complete'],
    [{ page: 1, limit: 50, total: 1 }, 'partial'],
    [{}, 'unknown'],
    [{ page: 1, limit: 50, total: 0, p0State: { completeness: 'unavailable' } }, 'unavailable'],
    [{ page: 2, limit: 50, total: 0 }, 'unknown'],
  ]) {
    const { api } = createHarness({ handler: (url) => url.pathname === '/api/mobile/v1/cameras'
      ? json({ data: [], meta }) : undefined });
    const result = await api.getCameras(session);
    assert.equal(result.ok, true);
    assert.equal(result.meta.completeness, expected);
  }
});

test('grouped incidents preserve genuine incident identity, window, active status and pagination', async () => {
  const { api, calls } = createHarness({ handler: (url) => url.pathname === '/api/alerts'
    ? json({ data: [{ id: 'latest-event', incidentId: 'incident-1', detectionCount: 8,
        firstSeenAt: 1000, lastSeenAt: 1500, ts: 1500, type: 'motion', ruleName: 'Gate motion',
        summary: 'Motion at the gate', latestImageEventId: 'image-event', latestImageAt: 1400,
        latestImage: { sourceEventId: 'image-event', capturedAt: 1400, url: '/api/alerts/image-event/preview' },
        snapshotUrl: '/api/alerts/image-event/preview' }],
        meta: { page: 2, limit: 10, total: 31 } }) : undefined });
  const result = await api.listIncidents(session, { siteId: 'site-1', from: 1000, to: 2000, timeBasis: 'detection_event_time',
    status: 'active', search: ' gate ', page: 2, limit: 10 });
  assert.equal(result.ok, true);
  assert.equal(result.data[0].id, 'incident-1');
  assert.equal(result.data[0].latestEventId, 'latest-event');
  assert.equal(result.data[0].firstSeenAt, 1000);
  assert.equal(result.data[0].lastSeenAt, 1500);
  assert.equal(result.data[0].latestImageEventId, 'image-event');
  assert.equal(result.data[0].snapshotUrl, '/api/alerts/image-event/preview');
  assert.equal(result.data[0].latestImage.capturedAt, 1400);
  assert.equal(result.meta.hasMore, true);
  const query = new URL(calls[0].url).searchParams;
  assert.equal(query.get('query'), 'gate', 'gateway DTO accepts query for incident searching');
  assert.equal(query.has('search'), false);
  for (const [key, value] of Object.entries({ view: 'incidents', projection: 'summary',
    timeBasis: 'detection_event_time', status: 'active', from: '1000', to: '2000', page: '2', limit: '10' })) {
    assert.equal(query.get(key), value);
  }
});

test('default grouped incident query uses all time and all statuses without invented window or time basis', async () => {
  const { api, calls } = createHarness({ handler: (url) => url.pathname === '/api/alerts'
    ? json({ data: [{ id: 'latest-event', incidentId: 'incident-1' }], meta: { page: 1, limit: 50, total: 1 } }) : undefined });
  const result = await api.listIncidents(session, { siteId: 'site-1' });
  assert.equal(result.ok, true);
  const query = new URL(calls[0].url).searchParams;
  assert.equal(query.get('view'), 'incidents');
  assert.equal(query.get('siteId'), 'site-1');
  for (const key of ['from', 'to', 'timeBasis', 'status']) assert.equal(query.has(key), false);
});

test('grouped incident ports reject raw rows and mismatched detail identity', async () => {
  const { api } = createHarness({ handler: (url) => url.pathname === '/api/alerts'
    ? json({ data: [{ id: 'raw-event' }], meta: { page: 1, limit: 50, total: 1 } })
    : url.pathname.startsWith('/api/alerts/incidents/')
      ? json({ data: { id: 'other-incident', sourceEvents: [] } }) : undefined });
  assert.equal((await api.listIncidents(session, { from: 1000, to: 2000 })).ok, false);
  assert.equal((await api.getIncident(session, 'incident-1')).ok, false);
});

test('incident detail preserves old and additive response timing fields through the real port', async () => {
  for (const policy of [
    { version: 1, decisionId: 'old', occurredAt: 2000, facts: [{ sourceAt: 1000 }] },
    { version: 1, decisionId: 'new', occurredAt: 2000, occurredAtAuthority: 'owner_decision', facts: [{ sourceAt: 1000, sourceTimeAssurance: 'producer_reported_unverified' }] },
  ]) {
    const { api } = createHarness({ handler: url => url.pathname === '/api/alerts/incidents/incident-1'
      ? json({ data: { id: 'incident-1', sourceEvents: [], policyResponses: [policy] } }) : undefined });
    const result = await api.getIncident(session, 'incident-1');
    assert.equal(result.ok, true);
    assert.deepEqual(JSON.parse(JSON.stringify(result.data.policyResponses)), [policy]);
  }
});

test('plate readers preserve paging metadata without inventing completeness when owner omits it', async () => {
  const { api, calls } = createHarness({ handler: (url) => url.pathname === '/api/mobile/v1/lpr/visits/search'
    ? json({ data: [{ id: 'visit-1' }], meta: { page: 3, limit: 10, total: 21 } }) : undefined });
  const result = await api.getLnprVisits(session, 'site-1', 3, { limit: 10, search: 'AB' });
  assert.equal(result.ok, true);
  assert.equal(calls[0].body.limit, 10);
  assert.equal(result.meta.hasMore, false);
  assert.equal(result.meta.completeness, 'complete');
  const { api: unknown } = createHarness({ handler: (url) => url.pathname === '/api/mobile/v1/lpr/visits/search'
    ? json({ data: [] }) : undefined });
  const empty = await unknown.getLnprVisits(session);
  assert.equal(empty.meta.hasMore, undefined);
  assert.equal(empty.meta.completeness, 'unknown');
});

// `handler` lets one test stand a differently-behaved server in front of the shared one,
// for the cases where the defect being guarded against is the server misbehaving. Returning
// undefined from it falls through to the normal fixture.
function createHarness({ handler } = {}) {
  const calls = [];
  const { createMobileVeyvizApi } = loadPorts();
  const api = createMobileVeyvizApi({
    baseUrl: 'https://hub.veyviz.com',
    fetchImpl: async (input, init = {}) => {
      const url = new URL(String(input));
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({
        url: String(input),
        method: init.method ?? 'GET',
        headers: init.headers ?? {},
        body,
      });
      return handler?.(url, body) ?? responseFor(url, body);
    },
  });
  return { api, calls };
}

function responseFor(url, body) {
  if (url.pathname === '/api/mobile/v1/auth/config') {
    if (url.searchParams.get('tenantId')) {
      return json({
        data: {
          tenantId: 'tenant-a',
          issuer: 'https://hub.veyviz.com/keycloak/realms/tenant-a',
          clientId: 'hub-mobile',
          redirectUri: 'veyviz://auth/callback',
          scopes: ['openid', 'profile', 'email', 'offline_access'],
          pkceMethod: 'S256',
        },
      });
    }
    return json({ data: { tenants: [{ tenantId: 'tenant-a', displayLabel: 'Tenant A' }] } });
  }
  if (url.pathname === '/api/mobile/v1/auth/login') return json({ data: session });
  if (url.pathname === '/api/mobile/v1/auth/refresh') return json({ data: session });
  if (url.pathname === '/api/mobile/v1/auth/logout') return json({ data: { success: true } });
  if (url.pathname === '/api/mobile/v1/me') {
    return json({
      data: {
        principalType: 'user',
        principalIds: ['user-1'],
        roles: ['viewer'],
        permissions: [],
        scopedPermissions: [],
        displayName: 'Rajan Mehta',
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/sites') {
    return json({ data: [{ id: 'site-1', name: 'HQ' }] });
  }
  if (url.pathname === '/api/mobile/v1/preferences/site') {
    return json({
      data: {
        selectedSiteId: body.siteId,
        notificationPrefs: defaultPreferences,
        revision: 2,
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/preferences' && body) {
    return json({
      data: {
        notificationPrefs: { ...defaultPreferences, ...body.notificationPrefs },
        revision: 1,
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/preferences') {
    return json({ data: { notificationPrefs: defaultPreferences, revision: 0 } });
  }
  if (url.pathname === '/api/mobile/v1/analytics') {
    return json({
      data: {
        generatedAt: '2026-07-18T10:00:00.000Z',
        scope: {
          tenantId: 'tenant-a',
          siteId: url.searchParams.get('siteId'),
          cameraIds: ['camera-1'],
          window: url.searchParams.get('window'),
          from: '2026-07-17T10:00:00.000Z',
          to: '2026-07-18T10:00:00.000Z',
        },
        sections: {
          overview: {
            status: 'available',
            metrics: [{ key: 'totalVisitors', value: 14 }],
            points: [],
            buckets: [],
            cameras: [],
          },
          alerts: {
            status: 'available',
            metrics: [{ key: 'total', value: 3 }],
            points: [],
            buckets: [{ key: 'critical', value: 2, category: 'severity' }],
            cameras: [],
          },
          cameras: {
            status: 'available',
            metrics: [],
            points: [],
            buckets: [],
            cameras: [{ id: 'camera-1', name: 'Gate', status: 'online' }],
          },
          occupancy: {
            status: 'partial',
            reason: 'owner_unavailable',
            metrics: [{ key: 'currentOccupancy', value: 8 }],
            points: [],
            buckets: [],
            cameras: [],
          },
          lpr: {
            status: 'unavailable',
            reason: 'disabled',
            metrics: [],
            points: [],
            buckets: [],
            cameras: [],
          },
        },
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/dashboard') {
    return json({ data: { online: 2 } });
  }
  if (url.pathname === '/api/mobile/v1/cameras') {
    // The wire shape, not a convenient one: the server matches `cameraId` against
    // the registry id AND the source camera id the recorder uses, but its camera
    // projection (mobile-experience/projection.ts:75-83) emits only `id`. So a
    // lookup by source id comes back keyed by registry id, and nothing in the row
    // repeats the id that was asked for.
    const rows = [
      { id: 'camera-1', sourceCameraId: 'cam-01', siteId: 'site-1' },
      { id: 'camera-2', sourceCameraId: 'cam-02', siteId: 'site-2' },
    ];
    const cameraId = url.searchParams.get('cameraId');
    const siteId = url.searchParams.get('siteId');
    return page(
      rows
        .filter(
          (row) =>
            (!cameraId || row.id === cameraId || row.sourceCameraId === cameraId) &&
            (!siteId || row.siteId === siteId),
        )
        .map(({ sourceCameraId: _sourceCameraId, ...row }) => row),
    );
  }
  if (url.pathname === '/api/mobile/v1/live/cameras') {
    // The shape production actually sends, captured on 2026-07-28 through the
    // running app's own network layer. There is no `id` and no `status` at the
    // top level; the identifiers sit under `identity` and the health under
    // `sourceStatus`. The previous fixture here was flat and invented both, so
    // mapRows' requireIds filter appeared to keep the row while in production it
    // discarded every camera.
    return json({
      data: [
        {
          identity: {
            resourceId: 'camera-1',
            cameraId: 'cam-01',
            agentId: 'agent-1',
            siteId: 'site-1',
            zoneId: 'zone-1',
          },
          location: { cameraName: 'Corridor', zoneName: 'Entrance' },
          sourceStatus: 'online',
          availability: 'available',
          capabilities: { live: true },
        },
      ],
    });
  }
  if (url.pathname === '/api/mobile/v1/live/sessions') {
    return json({
      data: {
        cameraId: 'camera-1',
        transport: 'whep',
        variant: 'sd',
        whepEndpoint: '/api/mobile/v1/live/whep/tenants/tenant-a/agents/agent-1/camera-1/sd/whep',
        streamToken: 'short-lived-ticket',
        expiresInSec: 60,
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/live/preview-tickets') {
    return json({ data: { ticket: 'bounded-preview-ticket', expiresInMs: 10_000 } });
  }
  if (url.pathname === '/api/mobile/v1/notifications') {
    return json({
      data: {
        rows: [
          {
            id: 'notification-opaque-1',
            type: 'alert',
            title: 'Security alert requires review',
            message: 'Open the alert to review current authorized details.',
            source: 'camera-1',
            resource: { resourceType: 'alert', resourceId: 'alert-1' },
            scope: { cameraId: 'camera-1', siteId: 'site-1', floorId: null, zoneId: null },
            category: 'alert',
            occurredAt: '2026-07-17T10:00:00.000Z',
            expiresAt: '2026-08-16T10:00:00.000Z',
            severity: 'high',
            read: false,
            readAt: null,
          },
        ],
        nextCursor: 'cursor-2',
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/notifications/read') {
    return json({ data: { markedRead: 1 } });
  }
  if (url.pathname === '/api/mobile/v1/notifications/read-all') {
    return json({ data: { accepted: true, cutoff: '2026-07-17T10:30:00.000Z' } });
  }
  if (url.pathname === '/api/mobile/v1/notifications/resolve') {
    return json({
      data: {
        notification: {
          id: 'notification-opaque-1',
          type: 'alert',
          title: 'Security alert requires review',
          message: 'Open the alert to review current authorized details.',
          source: 'camera-1',
          resource: { resourceType: 'alert', resourceId: 'alert-1' },
          scope: { cameraId: 'camera-1', siteId: 'site-1', floorId: null, zoneId: null },
          category: 'alert',
          occurredAt: '2026-07-17T10:00:00.000Z',
          expiresAt: '2026-08-16T10:00:00.000Z',
          severity: 'high',
          read: false,
          readAt: null,
        },
        target: { resourceType: 'alert', resourceId: 'alert-1' },
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/alerts/aggregate') {
    return json({
      data: {
        total: 101,
        byStatus: [
          { status: 'open', count: 90 },
          { status: 'ack', count: 11 },
        ],
        bySeverity: [{ severity: 'critical', count: 101 }],
        byCategory: [{ category: 'security', count: 101 }],
        from: 10,
        to: 200,
        generatedAt: '2026-07-17T10:00:00.000Z',
        completeness: 'complete',
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/alerts/alert-1') {
    return json({
      data: {
        id: 'alert-1',
        alert: { id: 'alert-1', cameraId: 'camera-1' },
        evidence: {
          previewPath: '/api/media/alerts/alert-1/preview',
          clipPath: '/api/media/alerts/alert-1/clip',
          downloadPath: '/api/media/alerts/alert-1/download',
        },
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/alerts/alert-1/acknowledge') {
    return json({ data: { id: 'alert-1', status: 'ack' } });
  }
  if (url.pathname === '/api/mobile/v1/alerts') {
    return scopedPage(url, [
      { id: 'alert-1', cameraId: 'camera-1' },
      { id: 'alert-2', cameraId: 'camera-2' },
    ]);
  }
  if (url.pathname === '/api/mobile/v1/recordings/recording-1/exports') {
    return json({ data: { id: 'export-1', recordingId: 'recording-1', status: 'queued' } });
  }
  if (url.pathname === '/api/mobile/v1/recordings/recording-1') {
    return json({ data: { id: 'recording-1', cameraId: 'camera-1' } });
  }
  if (url.pathname === '/api/mobile/v1/recording-exports/export-1') {
    return json({ data: { id: 'export-1', recordingId: 'recording-1', status: 'queued' } });
  }
  if (url.pathname === '/api/mobile/v1/recordings') {
    return scopedPage(url, [
      { id: 'recording-1', cameraId: 'camera-1' },
      { id: 'recording-2', cameraId: 'camera-2' },
    ]);
  }
  if (url.pathname === '/api/mobile/v1/lpr/visits/visit-1') {
    return json({ data: { id: 'visit-1', cameraId: 'camera-1', plateText: 'KA01AB1234' } });
  }
  if (url.pathname === '/api/mobile/v1/lpr/visits/search') {
    return page(
      body?.siteId === 'site-2'
        ? [{ id: 'visit-2', cameraId: 'camera-2', plateText: '****HER' }]
        : [{ id: 'visit-1', cameraId: 'camera-1', plateText: '****1234' }],
    );
  }
  if (url.pathname === '/api/mobile/v1/lpr/visits/visit-1/history') {
    return page([{ id: 'visit-1-history', cameraId: 'camera-1', plateText: '****1234' }]);
  }
  if (url.pathname === '/api/mobile/v1/lpr/plates/history') {
    return page([{ id: 'plate-history-1', cameraId: 'camera-1', plateText: '****1234' }]);
  }
  if (url.pathname === '/api/mobile/v1/lpr/hits/visit-1/triage') {
    return json({
      data: {
        visitId: 'visit-1',
        status: 'recorded',
        replayed: false,
        occurredAt: '2026-07-17T10:00:00.000Z',
      },
    });
  }
  if (url.pathname === '/api/mobile/v1/lpr/visits') {
    return scopedPage(url, [
      { id: 'visit-1', cameraId: 'camera-1', plateText: 'KA01AB1234' },
      { id: 'visit-2', cameraId: 'camera-2', plateText: 'OTHER' },
    ]);
  }
  if (url.pathname === '/api/iam/me') {
    return json({
      principalType: 'user',
      principalIds: ['user-1'],
      roles: ['viewer'],
      permissions: [],
      scopedPermissions: [],
    });
  }
  if (url.pathname === '/api/sites') return json([{ id: 'site-1', name: 'HQ' }]);
  if (url.pathname === '/api/zones') return json([{ id: 'zone-1', siteId: 'site-1' }]);
  if (url.pathname === '/api/dashboard/snapshot') return json({ data: { online: 2 } });
  if (url.pathname === '/api/cameras') {
    const rows = [
      { id: 'camera-1', siteId: 'site-1' },
      { id: 'camera-2', siteId: 'site-2' },
    ];
    const cameraId = url.searchParams.get('cameraId');
    const siteId = url.searchParams.get('siteId');
    return page(
      rows.filter(
        (row) => (!cameraId || row.id === cameraId) && (!siteId || row.siteId === siteId),
      ),
    );
  }
  if (url.pathname === '/api/alerts') {
    return page([
      { id: 'alert-1', cameraId: 'camera-1' },
      { id: 'alert-2', cameraId: 'camera-2' },
    ]);
  }
  if (url.pathname === '/api/recordings') {
    return page([
      { id: 'recording-1', cameraId: 'camera-1' },
      { id: 'recording-2', cameraId: 'camera-2' },
    ]);
  }
  if (url.pathname === '/api/iam/audit') return json([{ id: 'audit-1' }]);
  if (url.pathname === '/api/mobile/v1/devices' && body === undefined) {
    return json({ data: [{ deviceId: 'devi***ce-1', platform: 'ios', appVersion: '1.0.0', enabled: true }] });
  }
  return json({ success: true });
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status });
}

function page(data) {
  return json({ data, meta: { page: 1, limit: 50, total: data.length } });
}

function scopedPage(url, data) {
  const siteId = url.searchParams.get('siteId');
  const cameraSites = new Map([
    ['camera-1', 'site-1'],
    ['camera-2', 'site-2'],
  ]);
  return page(siteId ? data.filter((row) => cameraSites.get(row.cameraId) === siteId) : data);
}

const session = {
  accessToken: 'access-token-1',
  sessionId: 'session-1',
  tenantId: 'tenant-a',
  principalId: 'user-1',
};

test('staff response reads one owner-bound exact-scope snapshot only after explicit request', async () => {
  const { api, calls } = createHarness({ handler: url => {
    if (url.pathname.endsWith('/incidents/task-status')) return json({available:true,eventId:'event-a',expectedPolicyRevision:'r2',tenantId:'tenant-a',siteId:'site-a',registryId:'camera-a',task:{cycleId:'cycle-a',eventVersion:3,state:'verified',assigneeId:'private-a',workflowId:'workflow-a',policyRevision:'r1'},actions:[{action:'reopen',evidenceRefs:{}}]});
  } });
  const value = await api.getIncidentStaffResponse(session, {incidentId:'incident-a',siteId:'site-a',cameraId:'camera-a',commandId:'command-a'});
  assert.equal(value.ok,true); assert.equal(value.data.available,true); assert.equal(value.data.state,'verified'); assert.equal(JSON.stringify(value.data).includes('private-a'),false);
  assert.deepEqual(calls[0].body,{incidentId:'incident-a',commandId:'command-a'}); assert.equal(calls.length,1);
});

test('staff response refuses absent, foreign or malformed owner snapshots and never displays raw identifiers', async () => {
  for (const variant of ['unavailable','foreign-tenant','foreign-site','foreign-camera','invalid-version','unknown-action']) {
    const { api } = createHarness({ handler: url => {
      if (url.pathname.endsWith('/incidents/task-status')) return json(variant==='unavailable'?{available:false}:{available:true,eventId:'event-a',expectedPolicyRevision:'r1',tenantId:variant==='foreign-tenant'?'other':'tenant-a',siteId:variant==='foreign-site'?'other':'site-a',registryId:variant==='foreign-camera'?'other':'camera-a',task:{cycleId:'cycle-a',eventVersion:variant==='invalid-version'?0:3,state:'assigned',assigneeId:'private-a',workflowId:'workflow-a',policyRevision:'r1'},actions:[{action:variant==='unknown-action'?'forged':'accept',evidenceRefs:{}}]});
    } });
    const value=await api.getIncidentStaffResponse(session,{incidentId:'incident-a',siteId:'site-a',cameraId:'camera-a',commandId:'command-a'});
    assert.equal(value.ok,true); assert.equal(value.data.available,false);
    assert.equal(JSON.stringify(value.data).includes('private-a'),false);
  }
});

test('screen list adapters reject malformed or discarded rows instead of claiming empty success', async () => {
  const readers = [
    (api) => api.getCameras(session, 'site-1'),
    (api) => api.getLiveGroups(session, { siteId: 'site-1' }),
    (api) => api.getAlerts(session, 'site-1', 2),
    (api) => api.getLnprVisits(session, 'site-1', 2),
    (api) => api.getRecordings(session, 'site-1', 2),
    (api) => api.listNotifications(session, { cursor: 'page-2' }),
  ];
  for (const data of [{ success: true }, { rows: null }, { rows: [null] }, { rows: [{ name: 'No identity' }] }]) {
    for (const read of readers) {
      const { api } = createHarness({
        handler: () => json({ data, meta: { page: 2, requestId: 'contract-request' } }),
      });
      const result = await read(api);
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'MOBILE_LIST_CONTRACT_INVALID');
      assert.equal(result.error.status, 502);
      assert.equal(result.error.retryable, true);
      assert.equal(result.data, undefined);
      assert.equal(result.meta.page, 2);
    }
  }
});

test('list validation preserves genuine empty pages and notification identities with cursor metadata', async () => {
  for (const data of [[], { rows: [] }, { items: [] }, { results: [] }, { visits: [] }, { sessions: [] }]) {
    const { api } = createHarness({ handler: () => json({ data, meta: { page: 2, total: 0 } }) });
    const result = await api.getRecordings(session, 'site-1', 2);
    assert.equal(result.ok, true);
    assert.equal(result.data.length, 0);
    assert.equal(result.meta.page, 2);
    assert.equal(result.meta.total, 0);
  }
  const { api } = createHarness({ handler: () => json({
    data: { rows: [{ notificationId: 'notification-1', resource: { resourceType: 'report-delivery', resourceId: 'delivery-1' } }], nextCursor: 'page-3' },
    meta: { requestId: 'current-request' },
  }) });
  const result = await api.listNotifications(session, { cursor: 'page-2' });
  assert.equal(result.ok, true);
  assert.equal(result.data[0].notificationId, 'notification-1');
  assert.equal(result.data[0].resource.resourceId, 'delivery-1');
  assert.equal(result.meta.nextCursor, 'page-3');
  assert.equal(result.meta.requestId, 'current-request');
});

test('people counts use the authorized operator-facts route and reject a legacy number', async () => {
  const { api, calls } = createHarness({
    handler: (url) =>
      url.pathname === '/api/analytics/operator-facts'
        ? json({ data: { currentOccupancy: 4 } })
        : undefined,
  });

  const result = await api.getOperatorFacts(session, 'site-1');

  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_OPERATOR_FACTS_CONTRACT_INVALID');
  const call = calls.find((item) => item.url.includes('/api/analytics/operator-facts'));
  assert.ok(call);
  assert.ok(call.url.endsWith('/api/analytics/operator-facts?siteId=site-1'));
  assert.equal(call.headers.authorization, 'Bearer access-token-1');
  assert.throws(
    () => api.getOperatorFacts({ ...session, tenantId: undefined }, 'site-1'),
    /canonical identifier/i,
  );
});

test('direct zero stays available without reporting policy; nested estimates retain their scope', () => {
  const { parseMobileOperatorSiteFactSnapshot } = loadPorts();
  const fact = { responseVersion: 'operator.fact.v1', contractVersion: 2, tenantId: 'tenant-a', metric: 'area_people_count', value: 0, status: 'available', unit: 'people', calculation: 'direct_reading', scope: { kind: 'named_area', id: 'area', label: 'Area' }, observedAt: '2026-09-21T01:00:00.000Z', businessDate: null, timezone: null, timePolicyVersion: null, quality: { state: 'good' }, source: { perimeterOrBoundaryIds: ['area'], methodVersion: 'v1', exactness: 'direct_observation' } };
  const snapshot = { responseVersion: 'operator.site-facts.v1', tenantId: 'tenant-a', siteId: 'site-1', siteLabel: 'Site', reportingTime: { status: 'unavailable', ianaTimezone: null, businessDayStartsAt: null, window: null, reason: 'site_time_policy_missing' }, areas: [fact], boundaries: [] };
  assert.equal(parseMobileOperatorSiteFactSnapshot(snapshot)?.areas[0].value, 0);
  assert.equal(parseMobileOperatorSiteFactSnapshot({ ...snapshot, areas: [{ ...fact, timezone: 'UTC' }] }), undefined);
  const crossing = metric => ({ ...fact, metric, status: 'unavailable', value: null, reason: 'coverage_missing', scope: { kind: 'boundary', id: 'floor:1', label: 'Floor' }, unit: 'crossings', quality: { state: 'unknown' }, source: null });
  const estimate = { ...crossing('mall_occupancy_estimate'), scope: { kind: 'floor', id: '1', label: 'Floor' }, unit: 'people', calculation: 'entry_exit_balance' };
  const parsed = parseMobileOperatorSiteFactSnapshot({ ...snapshot, boundaries: [{ boundarySetId: 'floor:1', label: 'Floor', latestActivity: { entries: crossing('entry_crossings'), exits: crossing('exit_crossings') }, businessDayTotals: { entries: crossing('entry_crossings'), exits: crossing('exit_crossings') }, mallOccupancyEstimate: estimate }] });
  assert.equal(parsed?.boundaries[0].mallOccupancyEstimate.scope.kind, 'floor');
});

const p0RecordingSummary = {
  recordingId: 'stg133-ui-20261011-r03-recording01',
  camera: { resourceId: 'camera-1', cameraId: 'cam-01', siteId: 'site-1' },
  location: { cameraName: 'Gate camera', siteName: 'HQ' },
  startedAt: '2026-10-11T10:00:00.000Z',
  endedAt: '2026-10-11T10:05:05.000Z',
  availability: 'available',
  freshness: { generatedAt: '2026-10-13T04:43:36.000Z', completeness: 'complete' },
  thumbnailPath: '/api/mobile/v1/recordings/stg133-ui-20261011-r03-recording01/thumbnail',
};

test('normalizes actual P0 recording summary fields without dropping owner metadata', async () => {
  const { api } = createHarness({
    handler: (url) => url.pathname === '/api/mobile/v1/recordings'
      ? page([p0RecordingSummary])
      : undefined,
  });
  const result = await api.getRecordings(session, 'site-1');
  assert.equal(result.ok, true);
  assert.equal(result.data.length, 1);
  const recording = result.data[0];
  assert.equal(recording.id, p0RecordingSummary.recordingId);
  assert.equal(recording.recordingId, p0RecordingSummary.recordingId);
  assert.equal(recording.cameraId, 'cam-01');
  assert.equal(recording.cameraName, 'Gate camera');
  assert.equal(recording.durationSeconds, 305);
  assert.equal(recording.hasClip, true);
  assert.equal(JSON.stringify(recording.camera), JSON.stringify(p0RecordingSummary.camera));
  assert.equal(JSON.stringify(recording.location), JSON.stringify(p0RecordingSummary.location));
  assert.equal(JSON.stringify(recording.freshness), JSON.stringify(p0RecordingSummary.freshness));
  assert.equal(recording.thumbnailPath, p0RecordingSummary.thumbnailPath);
  assert.equal(recording.clipPath, undefined);
  assert.equal(result.meta.total, 1);
});

test('P0 recording availability overrides legacy readiness and unknown states fail closed', async () => {
  const availabilityStates = ['empty', 'partial', 'unavailable', 'unsupported', 'denied', 'stale', 'unknown', null];
  const { api } = createHarness({
    handler: (url) => url.pathname === '/api/mobile/v1/recordings'
      ? page(availabilityStates.map((availability, index) => ({
          ...p0RecordingSummary, recordingId: `recording-${index}`, availability, hasClip: true,
        })))
      : undefined,
  });
  const result = await api.getRecordings(session);
  assert.equal(result.ok, true);
  assert.equal(result.data.length, availabilityStates.length);
  assert.ok(result.data.every((row) => row.hasClip === false));
});

test('normalizes P0 recording detail with the same metadata and protected media routes', async () => {
  const relationship = { cameraResourceId: 'camera-1', relation: 'alert_evidence', alertId: 'alert-1' };
  const detail = { ...p0RecordingSummary, relationship,
    clipPath: `/api/mobile/v1/recordings/${p0RecordingSummary.recordingId}/clip` };
  const { api } = createHarness({
    handler: (url) => url.pathname === `/api/mobile/v1/recordings/${detail.recordingId}`
      ? json({ data: detail })
      : undefined,
  });
  const result = await api.getRecordingDetail(session, detail.recordingId);
  assert.equal(result.ok, true);
  assert.equal(result.data.recording.id, detail.recordingId);
  assert.equal(result.data.recording.cameraName, 'Gate camera');
  assert.equal(result.data.recording.durationSeconds, 305);
  assert.equal(result.data.recording.hasClip, true);
  assert.equal(JSON.stringify(result.data.recording.relationship), JSON.stringify(relationship));
  assert.equal(result.data.recording.clipPath, detail.clipPath);
  assert.equal(result.data.media.clipPath, `/api/mobile/v1/recordings/${detail.recordingId}/clip`);
  assert.equal(result.data.media.thumbnailPath, `/api/mobile/v1/recordings/${detail.recordingId}/thumbnail`);
});

test('preserves legacy recording metadata and explicit duration and readiness', async () => {
  const legacy = { id: 'legacy-recording', cameraId: 'legacy-camera', cameraName: 'Legacy camera',
    startedAt: p0RecordingSummary.startedAt, endedAt: p0RecordingSummary.endedAt,
    durationSeconds: 17, hasClip: true, status: 'ready' };
  const { api } = createHarness({
    handler: (url) => url.pathname === '/api/mobile/v1/recordings'
      ? page([legacy, { ...legacy, id: 'legacy-not-ready', hasClip: false },
          { id: 'legacy-unknown', hasClip: 'true' }])
      : undefined,
  });
  const result = await api.getRecordings(session);
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(result.data[0]), JSON.stringify(legacy));
  assert.equal(result.data[1].hasClip, false);
  assert.equal(result.data[2].hasClip, false);
});

test('derives recording duration only from valid ordered ISO timestamps', async () => {
  const invalidTimes = [
    { endedAt: undefined },
    { startedAt: 'bad-date' },
    { endedAt: '2026-10-11T09:59:59.000Z' },
    { startedAt: '2026-02-30T10:00:00.000Z' },
    { startedAt: '0', endedAt: '1' },
  ];
  const { api } = createHarness({
    handler: (url) => url.pathname === '/api/mobile/v1/recordings'
      ? page(invalidTimes.map((times, index) => ({
          ...p0RecordingSummary, recordingId: `invalid-time-${index}`, ...times,
        })).concat({ ...p0RecordingSummary, recordingId: 'zero-duration', endedAt: p0RecordingSummary.startedAt }))
      : undefined,
  });
  const result = await api.getRecordings(session);
  assert.equal(result.ok, true);
  assert.ok(result.data.slice(0, invalidTimes.length).every((row) => row.durationSeconds === undefined));
  assert.equal(result.data[invalidTimes.length].durationSeconds, 0);
});

test('maps adaptable capabilities to the mobile BFF with bounded queries', async () => {
  const { api, calls } = createHarness();

  const me = await api.me(session);
  const sites = await api.listSites(session);
  const zones = await api.listZones(session);
  const dashboard = await api.getDashboard(session, 'site-1');
  const analytics = await api.getAnalytics(session, 'site-1', '7d');
  const live = await api.getLiveGroups(session, { siteId: 'site-1' });
  const camera = await api.getCameraDetail(session, 'camera-1');
  const alerts = await api.getAlerts(session, 'site-1');
  const alert = await api.getAlertDetail(session, 'alert-1');
  const recordings = await api.getRecordings(session, 'site-1');
  const recording = await api.getRecordingDetail(session, 'recording-1');
  const visits = await api.getLnprVisits(session, 'site-1');
  const visit = await api.getLnprVisitDetail(session, 'visit-1');
  await api.getVehicleHistory(session, 'visit-1', {
    limit: 500,
    from: Date.parse('2026-07-08T00:00:00.000Z'),
  });
  await api.searchVehicleHistoryByPlate(session, 'KA01AB1234', { siteId: 'site-1' });
  await api.triageLnprHit(session, 'visit-1', {
    decision: 'denied_entry',
    note: 'reviewed',
    idempotencyKey: 'mobile-lpr-key-0001',
  });
  const audit = await api.listAdminAudit(session, 500);

  assert.equal(me.ok && me.data.principalIds[0], 'user-1');
  assert.equal(me.ok && me.data.displayName, 'Rajan Mehta');
  assert.equal(sites.ok && sites.data[0].id, 'site-1');
  assert.equal(zones.ok && zones.data[0].id, 'zone-1');
  assert.equal(dashboard.ok && dashboard.data.online, 2);
  assert.equal(analytics.ok && analytics.data.scope.window, '7d');
  assert.equal(analytics.ok && analytics.data.sections.alerts.buckets[0].key, 'critical');
  // A row whose only identifier is nested under `identity` must survive mapRows'
  // requireIds filter. This is the assertion that fails without the identity
  // fallback in canonicalId, and it is the one that would have caught five real
  // cameras being dropped inside the transport.
  assert.equal(live.ok && live.data.length, 1);
  assert.equal(live.ok && live.data[0].id, 'camera-1');
  assert.equal(live.ok && live.data[0].sourceStatus, 'online');
  assert.equal(camera.ok && camera.data.id, 'camera-1');
  assert.equal(
    JSON.stringify(alerts.ok && alerts.data.map((row) => row.id)),
    JSON.stringify(['alert-1']),
  );
  assert.equal(alert.ok && alert.data.evidence.previewPath, '/api/media/alerts/alert-1/preview');
  assert.equal(
    JSON.stringify(recordings.ok && recordings.data.map((row) => row.id)),
    JSON.stringify(['recording-1']),
  );
  assert.equal(
    recording.ok && recording.data.media.clipPath,
    '/api/mobile/v1/recordings/recording-1/clip',
  );
  assert.ok(calls.some((call) => call.url.endsWith('/api/mobile/v1/recordings/recording-1')));
  assert.equal(
    JSON.stringify(visits.ok && visits.data.map((row) => row.id)),
    JSON.stringify(['visit-1']),
  );
  assert.equal(visit.ok && visit.data.id, 'visit-1');
  assert.equal(audit.ok && audit.data[0].id, 'audit-1');

  assert.ok(calls.every((call) => call.url.startsWith('https://hub.veyviz.com/api/')));
  assert.ok(calls.every((call) => call.headers.authorization === 'Bearer access-token-1'));
  assert.ok(calls.some((call) => call.url.includes('/api/mobile/v1')));
  assert.ok(calls.every((call) => !call.url.includes('/web-api/')));
  assert.ok(
    calls.some((call) =>
      call.url.includes('/api/mobile/v1/cameras?page=1&limit=1&cameraId=camera-1'),
    ),
  );
  assert.ok(calls.some((call) => call.url.endsWith('/api/mobile/v1/dashboard?siteId=site-1')));
  assert.ok(
    calls.some((call) => call.url.endsWith('/api/mobile/v1/analytics?siteId=site-1&window=7d')),
  );
  assert.ok(calls.some((call) => call.url.endsWith('/api/mobile/v1/live/cameras?siteId=site-1')));
  assert.ok(
    calls.some(
      (call) =>
        call.url.endsWith('/api/mobile/v1/lpr/visits/visit-1/history') && call.method === 'POST',
    ),
  );
  assert.ok(calls.some((call) => call.url.endsWith('/api/iam/audit?limit=50')));
  const plateHistory = calls.find((call) => call.url.endsWith('/api/mobile/v1/lpr/plates/history'));
  assert.equal(plateHistory.method, 'POST');
  assert.equal(plateHistory.body.plateText, 'KA01AB1234');
  assert.doesNotMatch(plateHistory.url, /KA01AB1234/);
  const decision = calls.find((call) =>
    call.url.endsWith('/api/mobile/v1/lpr/hits/visit-1/triage'),
  );
  assert.equal(decision.method, 'POST');
  assert.deepEqual(decision.body, {
    decision: 'denied_entry',
    note: 'reviewed',
    idempotencyKey: 'mobile-lpr-key-0001',
  });
  assert.ok(calls.every((call) => !call.url.includes('/api/lpr/')));
});

test('getCameras joins the live endpoint status onto the registry rows Home reads', async () => {
  const { api } = createHarness();

  // Registry fixture holds camera-1 (site-1) and camera-2 (site-2); only camera-1
  // has a matching row from /live/cameras, whose fixture reports sourceStatus
  // 'online'. Home used to read the registry alone, whose own status field is a
  // placeholder, and show a dash for cameras Live itself reports online.
  const result = await api.getCameras(session);

  assert.equal(result.ok, true);
  const byId = Object.fromEntries((result.ok ? result.data : []).map((row) => [row.id, row]));
  assert.equal(byId['camera-1'].sourceStatus, 'online');
  // camera-2 has no live counterpart in the fixture. Absence must not become a
  // guessed status - it is left exactly as the registry sent it (no sourceStatus).
  assert.equal(byId['camera-2'].sourceStatus, undefined);
  // The registry's own name/site fields survive the join untouched.
  assert.equal(byId['camera-1'].siteId, 'site-1');
});

test("getCameras also reads a flat status field, the shape this repo's own gateway sends", async () => {
  // Two backends answer the same endpoint two different ways: production nests the
  // health as `sourceStatus` (fixture above), but this repo's own
  // mobile-live.service.ts (services/api-gateway) sends a flat `status` with no
  // nesting at all. Reading only `sourceStatus` made every camera read as unreachable
  // against this tree's own server, even though the wire told it plainly.
  const { api } = createHarness({
    handler: (url) => {
      if (url.pathname === '/api/mobile/v1/live/cameras') {
        return json({ data: [{ id: 'camera-1', cameraId: 'cam-01', status: 'online' }] });
      }
      return undefined;
    },
  });

  const result = await api.getCameras(session);

  assert.equal(result.ok, true);
  const byId = Object.fromEntries((result.ok ? result.data : []).map((row) => [row.id, row]));
  assert.equal(byId['camera-1'].sourceStatus, 'online');
});

test('maps current and all-session logout through the mobile BFF without mutation retries', async () => {
  const { api, calls } = createHarness();

  await api.logout(session);
  await api.logoutAll(session, true);
  await api.logoutAll(session, false);

  assert.deepEqual(
    calls.map((call) => call.body),
    [{ mode: 'session' }, { mode: 'others' }, { mode: 'all' }],
  );
  assert.ok(calls.every((call) => call.method === 'POST'));
  assert.ok(calls.every((call) => call.url.endsWith('/api/mobile/v1/auth/logout')));
});

test('passes site scope to one bounded owner page without a client-side camera join', async () => {
  for (const capability of ['getAlerts', 'getLnprVisits', 'getRecordings']) {
    const { api, calls } = createHarness();

    const result = await api[capability](session, 'site-1');

    assert.equal(result.ok, true);
    assert.equal(calls.length, 1);
    if (capability === 'getLnprVisits') {
      assert.equal(calls[0].url, 'https://hub.veyviz.com/api/mobile/v1/lpr/visits/search');
      assert.equal(calls[0].method, 'POST');
      assert.equal(calls[0].body.siteId, 'site-1');
      assert.equal(calls[0].body.limit, 50);
    } else {
      assert.match(calls[0].url, /[?&]siteId=site-1(?:&|$)/);
      assert.match(calls[0].url, /[?&]limit=50(?:&|$)/);
    }
    assert.ok(!calls[0].url.includes('/api/mobile/v1/cameras'));
  }
});

test('requests explicit bounded pages for progressive operational loading', async () => {
  const { api, calls } = createHarness();

  await api.getAlerts(session, 'site-1', 2);
  await api.getLnprVisits(session, 'site-1', 3);
  await api.getRecordings(session, 'site-1', 4);

  assert.ok(
    calls.some((call) => call.url.endsWith('/api/mobile/v1/alerts?page=2&limit=50&siteId=site-1')),
  );
  assert.ok(
    calls.some(
      (call) =>
        call.url.endsWith('/api/mobile/v1/lpr/visits/search') &&
        call.method === 'POST' &&
        call.body.page === 3 &&
        call.body.limit === 50 &&
        call.body.siteId === 'site-1',
    ),
  );
  assert.ok(
    calls.some((call) =>
      call.url.endsWith('/api/mobile/v1/recordings?page=4&limit=50&siteId=site-1'),
    ),
  );
});

// The three paged lists used to be ignored on arrival rather than stopped: a
// filter changed twice, or a camera left, kept downloading a full page over the
// owner's mobile data before the rows were thrown away. The signal the screen
// already had now reaches the request itself.
test('stops fetching a page the screen has already given up on', async () => {
  const { api, calls } = createHarness();
  const controller = new AbortController();
  controller.abort();

  const alerts = await api.getAlerts(session, 'site-1', 2, {}, controller.signal);
  const recordings = await api.getRecordings(session, 'site-1', 2, undefined, controller.signal);
  const notifications = await api.listNotifications(session, { limit: 25 }, controller.signal);

  assert.equal(alerts.ok, false);
  assert.equal(recordings.ok, false);
  assert.equal(notifications.ok, false);
  // Nothing left the phone at all.
  assert.deepEqual(calls, []);
});

test('serializes combined Alerts filters and reads totals independently of loaded pages', async () => {
  const { api, calls } = createHarness();
  const filters = {
    severity: 'critical,high',
    status: 'open,ack',
    type: 'intrusion',
    category: 'security',
    search: 'front door',
    floorId: 'floor-1',
    zoneId: 'zone-1',
    cameraId: 'camera-1',
    from: 10,
    to: 200,
    order: 'occurredAt_desc',
  };

  const page = await api.getAlerts(session, 'site-1', 3, filters);
  const aggregate = await api.getAlertAggregate(session, 'site-1', filters);

  assert.equal(page.ok, true);
  assert.equal(aggregate.ok && aggregate.data.total, 101);
  assert.equal(aggregate.ok && aggregate.data.completeness, 'complete');
  const listCall = calls.find((call) => call.url.includes('/api/mobile/v1/alerts?'));
  const aggregateCall = calls.find((call) => call.url.includes('/api/mobile/v1/alerts/aggregate?'));
  for (const call of [listCall, aggregateCall]) {
    assert.match(call?.url ?? '', /[?&]siteId=site-1(?:&|$)/);
    assert.match(call?.url ?? '', /[?&]severity=critical%2Chigh(?:&|$)/);
    assert.match(call?.url ?? '', /[?&]status=open%2Cack(?:&|$)/);
    assert.match(call?.url ?? '', /[?&]search=front%20door(?:&|$)/);
    assert.match(call?.url ?? '', /[?&]cameraId=camera-1(?:&|$)/);
    assert.match(call?.url ?? '', /[?&]from=10(?:&|$)/);
    assert.match(call?.url ?? '', /[?&]to=200(?:&|$)/);
    assert.match(call?.url ?? '', /[?&]order=occurredAt_desc(?:&|$)/);
  }
});

test('alert aggregate defaults to all-time when the caller supplies no window, matching the unbounded list', async () => {
  const { api, calls } = createHarness();

  await api.getAlerts(session, 'site-1', 1, { severity: 'high' });
  await api.getAlertAggregate(session, 'site-1', { severity: 'high' });

  const listCall = calls.find((call) => call.url.includes('/api/mobile/v1/alerts?'));
  const aggregateCall = calls.find((call) => call.url.includes('/api/mobile/v1/alerts/aggregate?'));

  // The list is unbounded - it never sends from/to - so the rollup must not
  // pick up the server's own "since local midnight" default either. It must
  // pin an explicit all-time lower bound instead.
  assert.doesNotMatch(listCall?.url ?? '', /[?&]from=/);
  assert.doesNotMatch(listCall?.url ?? '', /[?&]to=/);
  assert.match(aggregateCall?.url ?? '', /[?&]from=0(?:&|$)/);
  assert.doesNotMatch(aggregateCall?.url ?? '', /[?&]to=/);
  assert.doesNotMatch(aggregateCall?.url ?? '', /[?&]view=/);
});

function groupedAggregate(overrides = {}) {
  return {
    total: 217,
    metric: 'grouped_incidents',
    timeBasis: 'detection_event_time',
    from: 10,
    to: 200,
    generatedAt: '2026-10-13T12:00:00.000Z',
    completeness: 'complete',
    byStatus: [], bySeverity: [], byCategory: [],
    ...overrides,
  };
}

test('explicit incident aggregate certifies grouped units and the exact requested window', async () => {
  const { api, calls } = createHarness({ handler: () => json({ data: groupedAggregate({ openTotal: 3, detectionTotal: 4158 }), meta: { requestId: 'grouped-request' } }) });
  const result = await api.getAlertAggregate(session, 'site-1', { view: 'incidents', from: 10, to: 200 });
  assert.equal(result.ok, true);
  assert.equal(result.data.total, 217);
  assert.equal(result.data.metric, 'grouped_incidents');
  assert.equal(result.data.timeBasis, 'detection_event_time');
  assert.equal(result.data.openTotal, 3);
  assert.equal(result.data.detectionTotal, 4158);
  assert.equal(result.meta.requestId, 'grouped-request');
  const query = new URL(calls[0].url).searchParams;
  assert.equal(query.get('view'), 'incidents');
  assert.equal(query.get('siteId'), 'site-1');
  assert.equal(query.get('from'), '10');
  assert.equal(query.get('to'), '200');
  assert.equal(query.has('status'), false);
  assert.equal(query.has('severity'), false);
});

test('incident aggregate rejects missing or wrong units, windows and unusable complete totals', async () => {
  for (const override of [
    { metric: undefined }, { metric: 'detections' },
    { timeBasis: undefined }, { timeBasis: 'created_at' },
    { from: 0 }, { to: 201 }, { from: undefined }, { to: undefined },
    { total: -1 }, { total: '217' }, { total: 0.5 },
    { openTotal: -1 }, { openTotal: 218 }, { openTotal: '3' }, { openTotal: 0.5 },
    { detectionTotal: -1 }, { detectionTotal: '4158' }, { detectionTotal: 0.5 },
    { openTotal: Number.MAX_SAFE_INTEGER + 1 }, { detectionTotal: Number.MAX_SAFE_INTEGER + 1 },
    { generatedAt: 'invalid' }, { completeness: 'partial' },
  ]) {
    const { api } = createHarness({ handler: () => json({ data: groupedAggregate(override), meta: { requestId: 'unverified-request' } }) });
    const result = await api.getAlertAggregate(session, 'site-1', { view: 'incidents', from: 10, to: 200 });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'MOBILE_ALERT_AGGREGATE_CONTRACT_INVALID');
    assert.equal(result.error.status, 502);
    assert.equal(result.error.retryable, true);
    assert.equal(result.data, undefined);
    assert.equal(result.meta.requestId, 'unverified-request');
  }
  const { api } = createHarness({ handler: () => json({ data: groupedAggregate() }) });
  const result = await api.getAlertAggregate(session, 'site-1', { view: 'incidents' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'MOBILE_ALERT_AGGREGATE_CONTRACT_INVALID');
});

test('grouped open total stays unknown when absent and preserves a certified zero', async () => {
  for (const openTotal of [undefined, 0]) {
    const { api } = createHarness({ handler: () => json({ data: groupedAggregate({ openTotal }) }) });
    const result = await api.getAlertAggregate(session, 'site-1', { view: 'incidents', from: 10, to: 200 });
    assert.equal(result.ok, true);
    assert.equal(result.data.total, 217);
    assert.equal(result.data.openTotal, openTotal);
    assert.equal(result.data.detectionTotal, undefined);
  }
});

test('unavailable incident aggregate and HTTP denial remain honest without raw fallback', async () => {
  const { api } = createHarness({ handler: () => json({ data: groupedAggregate({ completeness: 'unavailable', metric: undefined, timeBasis: undefined }) }) });
  const result = await api.getAlertAggregate(session, 'site-1', { view: 'incidents', from: 10, to: 200 });
  assert.equal(result.ok, true);
  assert.equal(result.data.completeness, 'unavailable');
  assert.equal(result.data.metric, undefined);
  const denied = createHarness({ handler: () => json({ error: { code: 'FORBIDDEN' } }, 403) });
  const denial = await denied.api.getAlertAggregate(session, 'site-1', { view: 'incidents', from: 10, to: 200 });
  assert.equal(denial.ok, false);
  assert.equal(denial.error.status, 403);
  assert.equal(denial.error.code, 'FORBIDDEN');
});

test('explicit detections keeps raw aggregate compatibility and raw list identity', async () => {
  const { api, calls } = createHarness();
  const result = await api.getAlertAggregate(session, 'site-1', { view: 'detections', from: 10, to: 200, severity: 'critical,high' });
  assert.equal(result.ok, true);
  assert.equal(result.data.total, 101);
  assert.equal(result.data.metric, undefined);
  const query = new URL(calls[0].url).searchParams;
  assert.equal(query.get('view'), 'detections');
  assert.equal(query.get('severity'), 'critical,high');
  const list = await api.getAlerts(session, 'site-1');
  assert.equal(list.ok, true);
  assert.equal(list.data[0].id, 'alert-1');
  assert.equal(new URL(calls[1].url).searchParams.has('view'), false);
});

test('uses durable preference owner routes while keeping pins device-local and tenant-isolated', async () => {
  const { api, calls } = createHarness();
  const tenantB = { ...session, tenantId: 'tenant-b' };
  const otherUser = { ...session, sessionId: 'session-2', principalId: 'user-2' };

  const updated = await api.updatePreferences(session, {
    notificationPrefs: { criticalAlerts: false, lnprHits: true, autoStartLive: true },
  });
  const selected = await api.selectSite(session, 'site-1');
  await api.upsertPin(session, { targetType: 'camera', targetId: 'camera-1', displayOrder: 2 });
  const preferences = await api.getPreferences(session);
  const pins = await api.listPins(session, { targetType: 'camera' });
  const otherPins = await api.listPins(tenantB);
  const otherUserPins = await api.listPins(otherUser);

  assert.equal(updated.ok && updated.data.notificationPrefs?.criticalAlerts, false);
  assert.equal(selected.ok && selected.data.selectedSiteId, 'site-1');
  assert.equal(preferences.ok && preferences.data.notificationPrefs?.criticalAlerts, true);
  assert.equal(
    JSON.stringify(pins.ok && pins.data),
    JSON.stringify([{ targetType: 'camera', targetId: 'camera-1', displayOrder: 2 }]),
  );
  assert.equal(JSON.stringify(otherPins.ok && otherPins.data), JSON.stringify([]));
  assert.equal(JSON.stringify(otherUserPins.ok && otherUserPins.data), JSON.stringify([]));
  const preferenceCalls = calls.filter((call) => call.url.includes('/api/mobile/v1/preferences'));
  assert.equal(preferenceCalls.length, 3);
  assert.deepEqual(
    preferenceCalls.map((call) => call.method),
    ['POST', 'POST', 'GET'],
  );
  assert.match(preferenceCalls[0].body.mutationId, /^preference-[a-z0-9]+-[a-z0-9]+$/);
  assert.deepEqual(preferenceCalls[0].body.notificationPrefs, {
    criticalAlerts: false,
    lnprHits: true,
    autoStartLive: true,
  });
  assert.equal(preferenceCalls[1].body.siteId, 'site-1');
});

test('uses mobile auth, acknowledgement, export, and authenticated device registration', async () => {
  const { api, calls } = createHarness();

  const discovery = await api.discoverTenants({ email: ' Operator@Example.COM ' });
  const authConfig = await api.getAuthConfig('tenant-a');
  const auth = await api.exchangeAuthorizationCode({
    code: 'code',
    codeVerifier: 'verifier',
    redirectUri: 'veyviz://callback',
    device: { deviceId: 'device-1', platform: 'ios', appVersion: '1.0.0' },
  });
  const nativeAuth = await api.signIn({
    tenantId: 'tenant-a',
    email: ' Operator@Example.COM ',
    password: '  exact secret bytes  ',
    device: { deviceId: 'device-1', platform: 'android', appVersion: '1.0.0' },
  });
  const refresh = await api.refreshSession({
    tenantId: 'tenant-a',
    refreshToken: 'refresh',
    sessionId: 'session-1',
    authMode: 'native-credential',
    deviceId: 'device-1',
  });
  const acknowledgement = await api.acknowledgeAlert(session, 'alert-1', {
    idempotencyKey: 'ack-key-1',
  });
  const exportJob = await api.startExport(session, 'recording-1', {
    idempotencyKey: 'export-key-1',
  });
  const notifications = await api.listNotifications(session, {
    cursor: 'cursor-1',
    limit: 25,
  });
  const readIds = Array.from({ length: 105 }, (_, index) => `notification-opaque-${index + 1}`);
  const marked = await api.markNotificationsRead(session, readIds);
  const markAllCutoff = '2026-07-17T10:30:00.000Z';
  const markedAll = await api.markAllNotificationsRead(session, markAllCutoff);
  const markedAllWithoutCutoff = await api.markAllNotificationsRead(session);
  const resolvedNotification = await api.resolveNotification(session, 'notification-opaque-1');
  const registeredDevice = await api.registerDevice(session, {
    deviceId: 'device-1',
    platform: 'ios',
    appVersion: '1.0.0',
    pushToken: 'ExponentPushToken[device-token-1]',
  });
  const devices = await api.listDevices(session, 25);
  const unregisteredDevice = await api.unregisterDevice(session, 'device-1');

  assert.ok(
    [discovery, authConfig, auth, nativeAuth, refresh, acknowledgement, exportJob].every(
      (result) => result.ok,
    ),
  );
  assert.equal(authConfig.ok && authConfig.data.pkceMethod, 'S256');
  assert.ok(
    calls.some((call) => call.url.endsWith('/api/mobile/v1/auth/config?tenantId=tenant-a')),
  );
  const discoveryCall = calls.find((call) => call.url.endsWith('/api/mobile/v1/auth/config'));
  assert.deepEqual(discoveryCall?.body, { email: 'operator@example.com' });
  const authCalls = calls.filter((call) => call.url.endsWith('/api/mobile/v1/auth/login'));
  assert.equal(authCalls[0]?.body?.code, 'code');
  assert.equal(authCalls[0]?.body?.codeVerifier, 'verifier');
  assert.equal(authCalls[0]?.body?.password, undefined);
  assert.deepEqual(authCalls[1]?.body, {
    tenantId: 'tenant-a',
    email: 'operator@example.com',
    password: '  exact secret bytes  ',
    device: { deviceId: 'device-1', platform: 'android', appVersion: '1.0.0' },
  });
  const refreshCall = calls.find((call) => call.url.endsWith('/api/mobile/v1/auth/refresh'));
  assert.equal(refreshCall?.body?.authMode, 'native-credential');
  assert.ok(notifications.ok);
  assert.equal(notifications.ok && notifications.data.length, 1);
  assert.equal(notifications.ok && notifications.data[0].id, 'notification-opaque-1');
  assert.equal(notifications.ok && notifications.data[0].read, false);
  assert.equal(notifications.ok && notifications.data[0].resource.resourceType, 'alert');
  assert.equal(notifications.ok && notifications.data[0].resource.resourceId, 'alert-1');
  assert.equal(notifications.ok && notifications.data[0].severity, 'high');
  assert.equal(notifications.ok && notifications.meta.nextCursor, 'cursor-2');
  assert.ok(marked.ok);
  assert.ok(markedAll.ok);
  assert.ok(markedAllWithoutCutoff.ok);
  assert.equal(resolvedNotification.ok && resolvedNotification.data.target?.resourceType, 'alert');
  assert.equal(resolvedNotification.ok && resolvedNotification.data.target?.resourceId, 'alert-1');
  const notificationListCall = calls.find((call) =>
    call.url.includes('/api/mobile/v1/notifications?'),
  );
  assert.doesNotMatch(notificationListCall?.url ?? '', /[?&]siteId=/);
  assert.match(notificationListCall?.url ?? '', /[?&]cursor=cursor-1(?:&|$)/);
  assert.match(notificationListCall?.url ?? '', /[?&]limit=25(?:&|$)/);
  const notificationReadCall = calls.find((call) =>
    call.url.endsWith('/api/mobile/v1/notifications/read'),
  );
  assert.equal(notificationReadCall?.method, 'POST');
  assert.equal(notificationReadCall?.body?.notificationIds.length, 100);
  assert.deepEqual(notificationReadCall?.body?.notificationIds, readIds.slice(0, 100));
  const notificationReadAllCalls = calls.filter((call) =>
    call.url.endsWith('/api/mobile/v1/notifications/read-all'),
  );
  assert.equal(notificationReadAllCalls.length, 2);
  assert.equal(notificationReadAllCalls[0]?.method, 'POST');
  assert.deepEqual(notificationReadAllCalls[0]?.body, { cutoff: markAllCutoff });
  assert.deepEqual(notificationReadAllCalls[1]?.body, {});
  assert.equal(notificationReadAllCalls[0]?.body?.tenantId, undefined);
  assert.equal(notificationReadAllCalls[0]?.body?.principalId, undefined);
  const notificationResolveCall = calls.find((call) =>
    call.url.endsWith('/api/mobile/v1/notifications/resolve'),
  );
  assert.equal(notificationResolveCall?.method, 'POST');
  assert.deepEqual(notificationResolveCall?.body, { notificationId: 'notification-opaque-1' });
  assert.equal(registeredDevice.ok, true);
  assert.equal(devices.ok, true);
  assert.equal(devices.data.length, 1);
  assert.equal(devices.data[0].deviceId, 'devi***ce-1');
  assert.equal(devices.data[0].enabled, true);
  assert.equal(devices.data[0].id, undefined);
  assert.equal(unregisteredDevice.ok, true);
  const registrationCall = calls.find(
    (call) => call.url.endsWith('/api/mobile/v1/devices') && call.method === 'POST',
  );
  assert.deepEqual(registrationCall?.body, {
    deviceId: 'device-1',
    platform: 'ios',
    appVersion: '1.0.0',
    pushToken: 'ExponentPushToken[device-token-1]',
  });
  assert.equal(registrationCall?.headers.authorization, 'Bearer access-token-1');
  assert.ok(calls.some((call) => call.url.endsWith('/api/mobile/v1/devices?limit=25')));
  assert.ok(
    calls.some(
      (call) =>
        call.url.endsWith('/api/mobile/v1/devices/device-1/unregister') && call.method === 'POST',
    ),
  );
  assert.equal(calls.filter((call) => call.url.includes('/api/mobile/v1')).length, 15);
});

test('requests an SD-only WHEP descriptor through the mobile gateway', async () => {
  const { api, calls } = createHarness();

  const result = await api.requestStreamToken(
    session,
    { resourceId: 'resource-1', agentId: 'agent-1', cameraId: 'camera-1' },
    { quality: 'sd' },
  );
  const hd = await api.requestStreamToken(session, 'camera-1', { quality: 'hd' });

  assert.equal(result.ok, true);
  assert.equal(result.data.transport, 'whep');
  assert.equal(result.data.variant, 'sd');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      url: 'https://hub.veyviz.com/api/mobile/v1/live/sessions',
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: 'Bearer access-token-1',
        'cache-control': 'no-store',
      },
      body: {
        resourceId: 'resource-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        quality: 'sd',
      },
    },
  ]);
  assert.equal(hd.ok, false);
  assert.equal(hd.error.code, 'MOBILE_UNSUPPORTED_WHEP_HD');
});

test('requests an authorized SD preview ticket through the mobile live boundary', async () => {
  const { api, calls } = createHarness();

  const result = await api.requestSdPreviewTicket(session, {
    agentId: 'agent-1',
    cameraId: 'camera-1',
  });

  assert.equal(result.ok, true);
  assert.equal(result.ok && result.data.ticket, 'bounded-preview-ticket');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    {
      url: 'https://hub.veyviz.com/api/mobile/v1/live/preview-tickets',
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: 'Bearer access-token-1',
        'cache-control': 'no-store',
      },
      body: { agentId: 'agent-1', cameraId: 'camera-1' },
    },
  ]);
});

test('lets the authenticated server derive preference authority when local tenant context is absent', async () => {
  const { api, calls } = createHarness();
  const result = await api.getPreferences({ accessToken: 'access-token-1' });

  assert.equal(result.ok, true);
  assert.equal(result.ok && result.data.revision, 0);
  assert.equal(calls[0].url, 'https://hub.veyviz.com/api/mobile/v1/preferences');
});

const defaultPreferences = {
  criticalAlerts: true,
  systemUpdates: true,
  lnprHits: true,
  backgroundPush: false,
  defaultCameraQuality: 'sd',
  autoStartLive: false,
};

test('finds a camera looked up by the source id the Live tree carries', async () => {
  const { api } = createHarness();

  // What the Details button on a live camera actually asks for. The row that comes
  // back is keyed by the registry id, and used to be discarded for not repeating
  // the id it was found by - which the owner read as "Not available here. This is
  // not switched on for this site."
  const bySourceId = await api.getCameraDetail(session, 'cam-01');
  assert.equal(bySourceId.ok, true);
  assert.equal(bySourceId.ok && bySourceId.data.id, 'camera-1');

  // The registry id still works, and still matches outright.
  const byRegistryId = await api.getCameraDetail(session, 'camera-1');
  assert.equal(byRegistryId.ok, true);
  assert.equal(byRegistryId.ok && byRegistryId.data.id, 'camera-1');

  // A camera that matches nothing is still a 404, not the first row of whatever
  // the server happened to send.
  const missing = await api.getCameraDetail(session, 'cam-not-here');
  assert.equal(missing.ok, false);
  assert.equal(missing.ok === false && missing.error.status, 404);
});

test('refuses to name a camera when the server answered without applying the filter', async () => {
  // The dangerous shape: a server that ignores `cameraId` and hands back the estate.
  // Taking the first row would put another camera's recordings and alerts on screen under
  // the name of the one the owner asked for. `total` is what gives it away - it describes
  // what the server matched, not what fitted on the page.
  const { api } = createHarness({
    handler: (url) => {
      if (url.pathname !== '/api/mobile/v1/cameras') return undefined;
      return Response.json({
        data: [{ id: 'camera-9', siteId: 'site-1' }],
        meta: { page: 1, limit: 1, total: 5 },
      });
    },
  });

  const result = await api.getCameraDetail(session, 'cam-01');
  assert.equal(result.ok, false);
  assert.equal(result.ok === false && result.error.status, 404);
});

test('rejects malformed analytics owner data instead of rendering unvalidated values', () => {
  const { parseMobileAnalyticsResponse } = loadPorts();
  const parsed = parseMobileAnalyticsResponse({
    generatedAt: 'not-a-date',
    scope: {},
    sections: {},
  });
  assert.equal(parsed, undefined);
});

test('a camera with no reported health keeps the whole camera section readable', () => {
  // 'unknown' is on the wire (libs/contracts/src/mobile-v1.ts) and is what the
  // captured production tenant sends for every camera it has. Rejecting it made
  // parseAnalyticsSection drop the entire section, so the Insights Camera card
  // read "could not load" for an answer the server had sent in full.
  const { parseMobileAnalyticsResponse } = loadPorts();
  const section = (cameras) => ({
    status: 'available',
    metrics: [],
    points: [],
    buckets: [],
    cameras,
  });
  const parsed = parseMobileAnalyticsResponse({
    generatedAt: '2026-07-18T10:00:00.000Z',
    scope: {
      tenantId: 'tenant-a',
      siteId: 'site-1',
      cameraIds: ['camera-1'],
      window: '7d',
      from: '2026-07-17T10:00:00.000Z',
      to: '2026-07-18T10:00:00.000Z',
    },
    sections: {
      overview: section([]),
      alerts: section([]),
      cameras: section([
        { id: 'camera-1', status: 'unknown' },
        { id: 'camera-2', status: 'online' },
      ]),
      occupancy: section([]),
      lpr: section([]),
    },
  });
  assert.notEqual(parsed, undefined);
  assert.equal(parsed.sections.cameras.status, 'available');
  assert.equal(parsed.sections.cameras.cameras.length, 2);
  assert.equal(parsed.sections.cameras.cameras[0].status, 'unknown');
  // A status the contract does not have is still refused.
  const invented = parseMobileAnalyticsResponse({
    generatedAt: '2026-07-18T10:00:00.000Z',
    scope: {
      tenantId: 'tenant-a',
      siteId: 'site-1',
      cameraIds: ['camera-1'],
      window: '7d',
      from: '2026-07-17T10:00:00.000Z',
      to: '2026-07-18T10:00:00.000Z',
    },
    sections: {
      overview: section([]),
      alerts: section([]),
      cameras: section([{ id: 'camera-1', status: 'probably-fine' }]),
      occupancy: section([]),
      lpr: section([]),
    },
  });
  assert.equal(invented.sections.cameras.status, 'unavailable');
});

test('one unreadable analytics section no longer blanks the other four', () => {
  const { parseMobileAnalyticsResponse } = loadPorts();
  const goodSection = {
    status: 'available',
    metrics: [{ key: 'total', value: 3 }],
    points: [],
    buckets: [],
    cameras: [],
  };
  const parsed = parseMobileAnalyticsResponse({
    generatedAt: '2026-07-18T10:00:00.000Z',
    scope: {
      tenantId: 'tenant-a',
      siteId: 'site-1',
      cameraIds: ['camera-1'],
      window: '7d',
      from: '2026-07-17T10:00:00.000Z',
      to: '2026-07-18T10:00:00.000Z',
    },
    sections: {
      overview: goodSection,
      alerts: goodSection,
      cameras: goodSection,
      occupancy: goodSection,
      // Not a section shape at all - the thing that used to blank the screen.
      lpr: { status: 'not-a-real-status' },
    },
  });
  assert.notEqual(parsed, undefined);
  assert.equal(parsed.sections.overview.status, 'available');
  assert.equal(parsed.sections.alerts.status, 'available');
  assert.equal(parsed.sections.cameras.status, 'available');
  assert.equal(parsed.sections.occupancy.status, 'available');
  // The one bad section becomes its own honest "unavailable", not a crash -
  // and it must carry a reason InsightsHomeScreen's sectionCouldNotLoad
  // recognises as a real failure (see analyticsProjection.ts), not one of
  // the entitlement reasons that render as silently absent instead.
  assert.equal(parsed.sections.lpr.status, 'unavailable');
  assert.equal(parsed.sections.lpr.reason, 'unreadable');
});

// A 200 on the auth endpoints used to be believed on sight: `request<AuthSession>`
// asserted the type without checking it, so a body with no accessToken was stored
// as a signed-in session and every later call sent `Authorization: Bearer undefined`.
test('refuses an auth response that carries no access token', async () => {
  const emptyBody = (url) =>
    url.pathname === '/api/mobile/v1/auth/login' || url.pathname === '/api/mobile/v1/auth/refresh'
      ? json({ data: { sessionId: 'session-1', tenantId: 'tenant-a' } })
      : undefined;
  const { api } = createHarness({ handler: emptyBody });

  const signedIn = await api.signIn({
    tenantId: 'tenant-a',
    email: 'operator@example.com',
    password: 'secret',
    device: { deviceId: 'device-1', platform: 'android', appVersion: '1.0.0' },
  });
  assert.equal(signedIn.ok, false);
  assert.equal(signedIn.error.code, 'MOBILE_AUTH_CONTRACT_INVALID');
  // Retrying the same request gets the same unusable body; a retry loop on sign-in
  // is how a bad gateway becomes a lockout.
  assert.equal(signedIn.error.retryable, false);

  const exchanged = await api.exchangeAuthorizationCode({
    code: 'code',
    codeVerifier: 'verifier',
    redirectUri: 'veyviz://callback',
    device: { deviceId: 'device-1', platform: 'ios', appVersion: '1.0.0' },
  });
  assert.equal(exchanged.ok, false);

  const refreshed = await api.refreshSession({
    tenantId: 'tenant-a',
    refreshToken: 'refresh',
    sessionId: 'session-1',
    authMode: 'native-credential',
    deviceId: 'device-1',
  });
  assert.equal(refreshed.ok, false);
  assert.equal(refreshed.error.code, 'MOBILE_AUTH_CONTRACT_INVALID');
});

// Every field the app later reads off a session comes back, and nothing the wire
// invented is carried into secure storage.
test('keeps every declared session field and drops anything else the wire sends', async () => {
  const { api } = createHarness({
    handler: (url) =>
      url.pathname === '/api/mobile/v1/auth/login'
        ? json({
            data: {
              accessToken: '  access-token-1  ',
              refreshToken: 'refresh-token-1',
              expiresAt: '2026-08-04T10:00:00.000Z',
              sessionId: 'session-1',
              deviceId: 'device-1',
              tenantId: 'tenant-a',
              principalId: 'user-1',
              authMode: 'native-credential',
              impersonate: 'tenant-b',
            },
          })
        : undefined,
  });

  const signedIn = await api.signIn({
    tenantId: 'tenant-a',
    email: 'operator@example.com',
    password: 'secret',
    device: { deviceId: 'device-1', platform: 'android', appVersion: '1.0.0' },
  });
  assert.equal(signedIn.ok, true);
  // Round-tripped through JSON because the module loader hands back objects from its
  // own realm, which deepStrictEqual refuses on prototype identity alone.
  assert.deepEqual(JSON.parse(JSON.stringify(signedIn.data)), {
    accessToken: 'access-token-1',
    refreshToken: 'refresh-token-1',
    expiresAt: '2026-08-04T10:00:00.000Z',
    sessionId: 'session-1',
    deviceId: 'device-1',
    tenantId: 'tenant-a',
    principalId: 'user-1',
    authMode: 'native-credential',
  });
});

// authMode is a two-value union the session runtime branches on; a third value
// off the wire must not reach it.
test('drops an unrecognised authMode rather than carrying it into the session', async () => {
  const { api } = createHarness({
    handler: (url) =>
      url.pathname === '/api/mobile/v1/auth/login'
        ? json({ data: { accessToken: 'access-token-1', authMode: 'device-certificate' } })
        : undefined,
  });

  const signedIn = await api.signIn({
    tenantId: 'tenant-a',
    email: 'operator@example.com',
    password: 'secret',
    device: { deviceId: 'device-1', platform: 'android', appVersion: '1.0.0' },
  });
  assert.equal(signedIn.ok, true);
  assert.equal(signedIn.data.authMode, undefined);
});

test('live port requests negotiated frame receipt without changing canonical identity', async () => {
  const timestamp = '2026-10-15T07:00:00.123Z';
  const { api, calls } = createHarness({ handler: (url) => url.pathname === '/api/mobile/v1/live/cameras'
    ? json({ data: [{ id: 'resource-1', cameraId: 'source-1', lastFrameAt: timestamp }] }) : undefined });
  const result = await api.getLiveGroups(session, { siteId: 'site-1' });
  assert.equal(result.ok, true);
  assert.equal(result.data[0].id, 'resource-1');
  assert.equal(result.data[0].cameraId, 'source-1');
  assert.equal(result.data[0].lastFrameAt, timestamp);
  assert.equal(calls[0].headers['x-veyviz-last-frame-version'], '1');
  assert.equal(calls[0].headers['x-veyviz-camera-health-version'], '1');
  assert.equal(new URL(calls[0].url).searchParams.get('siteId'), 'site-1');
});


test('raw list, aggregate and grouped search encode the same bounded alias field beside the original query', async () => {
  const { api, calls } = createHarness();
  const search = 'تم رصد تسلل';
  const searchTypeAliases = ['intrusion_detected', 'intrusion'];
  await api.getAlerts(session, 'site-1', 2, { search, searchTypeAliases });
  await api.getAlertAggregate(session, 'site-1', { search, searchTypeAliases });
  await api.listIncidents(session, { siteId: 'site-1', page: 2, from: 100, to: 200, search, searchTypeAliases });
  assert.equal(calls.length, 3);
  for (const call of calls) {
    const url = new URL(call.url);
    assert.equal(url.searchParams.get('searchTypeAliases'), 'intrusion_detected,intrusion');
    assert.equal(url.searchParams.get(url.pathname === '/api/alerts' ? 'query' : 'search'), search);
    assert.equal(url.searchParams.get('siteId'), 'site-1');
  }
  assert.equal(new URL(calls[2].url).searchParams.get('page'), '2');
  const orphan = createHarness();
  await orphan.api.getAlerts(session, undefined, 1, { search: ' ', searchTypeAliases });
  assert.equal(new URL(orphan.calls[0].url).searchParams.has('searchTypeAliases'), false);
});
