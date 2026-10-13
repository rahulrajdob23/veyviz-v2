import { RpcException } from '@nestjs/microservices';
import {
  parseApiGatewayCommandPayload,
  MobileV1AlertAggregateSchema,
  MobileV1AlertQuerySchema,
  MobileV1AlertAggregateQuerySchema,
} from '@veyviz/contracts';
import {
  MOBILE_EXPERIENCE_COMMANDS,
  mobileListRequestSchema,
  mobileAlertsRequestSchema,
  mobileAlertAggregateRequestSchema,
  mobileAnalyticsRequestSchema,
  mobileNotificationsReadAllRequestSchema,
  parseRequest,
} from './contracts';
import { requireInternalServiceToken } from './internal-auth';
import { projectAlert } from './projection';

describe('mobile-experience boundary validation', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  afterAll(() => {
    if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
    else process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('keeps the local one-hop command surface stable for gateway integration', () => {
    expect(MOBILE_EXPERIENCE_COMMANDS).toEqual({
      me: 'mobile.v1.me',
      sites: 'mobile.v1.sites.list',
      cameras: 'mobile.v1.cameras.list',
      alerts: 'mobile.v1.alerts.list',
      alertAggregate: 'mobile.v1.alerts.aggregate',
      alertDetail: 'mobile.v1.alerts.detail',
      alertAcknowledge: 'mobile.v1.alerts.acknowledge',
      recordings: 'mobile.v1.recordings.list',
      recordingDetail: 'mobile.v1.recordings.detail',
      recordingExportRequest: 'mobile.v1.recording_exports.request',
      recordingExportRead: 'mobile.v1.recording_exports.read',
      lprVisits: 'mobile.v1.lpr.visits.list',
      lprVisit: 'mobile.v1.lpr.visits.detail',
      lprVisitHistory: 'mobile.v1.lpr.visits.history',
      lprPlateHistory: 'mobile.v1.lpr.plates.history',
      lprTriage: 'mobile.v1.lpr.visits.triage',
      dashboard: 'mobile.v1.dashboard',
      analytics: 'mobile.v1.analytics',
      preferencesGet: 'mobile.v1.preferences.get',
      preferencesUpdate: 'mobile.v1.preferences.update',
      preferencesSelectSite: 'mobile.v1.preferences.select_site',
      pushDevicesList: 'mobile.v1.push_devices.list',
      pushDeviceRegister: 'mobile.v1.push_devices.register',
      pushDeviceUnregister: 'mobile.v1.push_devices.unregister',
      notificationsIngest: 'mobile.v1.notifications.ingest',
      notificationsList: 'mobile.v1.notifications.list',
      notificationsRead: 'mobile.v1.notifications.read',
      notificationsReadAll: 'mobile.v1.notifications.read_all',
      notificationsResolve: 'mobile.v1.notifications.resolve',
      capabilityAuthorize: 'mobile.v1.capability.authorize',
    });
  });

  it('accepts only an optional ISO cutoff for read-all', () => {
    const base = {
      internalToken: 'token',
      tenantId: 'tenant-a',
      principal: {
        tenantId: 'tenant-a',
        sub: 'user-a',
        principalType: 'user' as const,
        principalIds: ['user-a'],
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        scopedPermissions: [],
        allowedCameraIds: ['camera-a'],
        permissionCameraIds: { 'alerts.alerts.read': ['camera-a'] },
      },
    };
    expect(
      parseRequest(mobileNotificationsReadAllRequestSchema, {
        ...base,
        cutoff: '2026-07-17T10:00:00.000Z',
      }).cutoff,
    ).toBe('2026-07-17T10:00:00.000Z');
    expect(() =>
      parseRequest(mobileNotificationsReadAllRequestSchema, {
        ...base,
        cutoff: 'not-a-date',
      }),
    ).toThrow(RpcException);
    expect(() =>
      parseApiGatewayCommandPayload('mobile.v1.notifications.read_all', {
        ...base,
        internalToken: 'token',
        attackerControlled: true,
      }),
    ).toThrow();
  });

  it('rejects unknown request fields with a safe RPC validation error', () => {
    expect(() =>
      parseRequest(mobileListRequestSchema, {
        internalToken: 'token',
        tenantId: 'tenant-a',
        principal: {
          tenantId: 'tenant-a',
          sub: 'user-1',
          principalType: 'user',
          principalIds: ['user-1'],
          roles: [],
          permissions: [],
          scopedPermissions: [],
          allowedCameraIds: ['camera-a'],
        },
        query: { page: 1, limit: 20 },
        attackerControlled: true,
      }),
    ).toThrow(RpcException);
  });

  it('accepts only bounded Alerts filters and a valid time range', () => {
    const base = {
      internalToken: 'token',
      tenantId: 'tenant-a',
      principal: {
        tenantId: 'tenant-a',
        sub: 'user-1',
        principalType: 'user' as const,
        principalIds: ['user-1'],
        roles: ['viewer'],
        permissions: ['alerts.alerts.read'],
        scopedPermissions: [],
        allowedCameraIds: ['camera-a'],
        permissionCameraIds: { 'alerts.alerts.read': ['camera-a'] },
      },
    };
    const parsed = parseRequest(mobileAlertsRequestSchema, {
      ...base,
      query: {
        page: 3,
        limit: 50,
        severity: 'critical,high',
        status: 'open,ack',
        type: 'intrusion',
        category: 'security',
        search: 'front door',
        siteId: 'site-a',
        floorId: 'floor-a',
        zoneId: 'zone-a',
        cameraId: 'camera-a',
        from: 10,
        to: 20,
      },
    });
    expect(parsed.query.order).toBe('occurredAt_desc');
    expect(parsed.query.status).toBe('open,ack');
    expect(() =>
      parseRequest(mobileAlertsRequestSchema, {
        ...base,
        query: { page: 1, limit: 50, severity: 'a,b,c,d,e,f,g,h,i' },
      }),
    ).toThrow(RpcException);
    expect(() =>
      parseRequest(mobileAlertsRequestSchema, {
        ...base,
        query: { page: 1, limit: 50, from: 20, to: 10 },
      }),
    ).toThrow(RpcException);
  });

  it('allows count view only on the aggregate request and internal command', () => {
    const base = {
      internalToken: 'token', tenantId: 'tenant-a',
      principal: {
        tenantId: 'tenant-a', sub: 'user-1', principalType: 'user' as const,
        principalIds: ['user-1'], roles: ['viewer'], permissions: ['alerts.alerts.read'],
        scopedPermissions: [], allowedCameraIds: ['camera-a'], permissionCameraIds: {},
      },
    };
    const query = { page: 1, limit: 20, view: 'incidents', from: 0, to: 3000, severity: 'high,critical' };
    expect(parseRequest(mobileAlertAggregateRequestSchema, { ...base, query }).query)
      .toMatchObject(query);
    expect(parseApiGatewayCommandPayload('mobile.v1.alerts.aggregate', { ...base, query }))
      .toMatchObject({ query });
    expect(() => parseRequest(mobileAlertsRequestSchema, { ...base, query })).toThrow(RpcException);
    expect(() => parseApiGatewayCommandPayload('mobile.v1.alerts.list', { ...base, query })).toThrow();
    expect(MobileV1AlertQuerySchema.safeParse(query).success).toBe(false);
    expect(MobileV1AlertAggregateQuerySchema.parse({ page: 1, limit: 20 }).view).toBeUndefined();
  });

  it.each([
    { view: 'incidents' },
    { view: 'incidents', from: 0 },
    { view: 'incidents', from: 3000, to: 0 },
    { view: 'incidents', from: 0, to: 3000, status: 'new' },
    { view: 'incidents', from: 0, to: 3000, category: 'security' },
    { view: 'incidents', from: 0, to: 3000, search: 'door' },
  ])('refuses invalid or unsupported grouped scope: %j', (query) => {
    expect(MobileV1AlertAggregateQuerySchema.safeParse(query).success).toBe(false);
  });

  it('retains required raw facets while permitting certified grouped unavailable responses', () => {
    const raw = { total: 0, byStatus: [], bySeverity: [], byCategory: [], from: 0, to: 3000,
      generatedAt: '2026-10-13T10:00:00.000Z', completeness: 'complete' };
    expect(MobileV1AlertAggregateSchema.parse(raw)).toEqual(raw);
    const { byStatus: _missing, ...incompleteRaw } = raw;
    expect(MobileV1AlertAggregateSchema.safeParse(incompleteRaw).success).toBe(false);
    const grouped = { total: 0, metric: 'grouped_incidents', timeBasis: 'detection_event_time',
      from: 0, to: 3000, generatedAt: raw.generatedAt, completeness: 'unavailable' };
    expect(MobileV1AlertAggregateSchema.parse(grouped)).toEqual(grouped);
    expect(MobileV1AlertAggregateSchema.safeParse({ ...grouped, metric: 'raw_detections' }).success).toBe(false);
    expect(MobileV1AlertAggregateSchema.safeParse({ ...grouped, timeBasis: 'latest_alert_time' }).success).toBe(false);
  });

  it('accepts only the bounded mobile analytics window and site scope', () => {
    const base = {
      internalToken: 'token',
      tenantId: 'tenant-a',
      principal: {
        tenantId: 'tenant-a',
        sub: 'user-1',
        principalType: 'user' as const,
        principalIds: ['user-1'],
        roles: ['viewer'],
        permissions: ['analytics.kpis.read'],
        scopedPermissions: [],
        allowedCameraIds: ['camera-a'],
        permissionCameraIds: { 'analytics.kpis.read': ['camera-a'] },
      },
    };
    expect(
      parseRequest(mobileAnalyticsRequestSchema, {
        ...base,
        query: { siteId: 'site-a', window: '7d' },
      }).query,
    ).toEqual({ siteId: 'site-a', window: '7d' });
    expect(() =>
      parseRequest(mobileAnalyticsRequestSchema, {
        ...base,
        query: { window: '90d' },
      }),
    ).toThrow(RpcException);
    expect(() =>
      parseApiGatewayCommandPayload('mobile.v1.analytics', {
        ...base,
        query: { window: '24h', attackerControlled: true },
      }),
    ).toThrow();
  });

  it('rejects sensitive notification event fields instead of persisting provider or media data', () => {
    const { mobileNotificationIngestRequestSchema } =
      require('./contracts') as typeof import('./contracts');
    expect(() =>
      parseRequest(mobileNotificationIngestRequestSchema, {
        internalToken: 'token',
        tenantId: 'tenant-a',
        event: {
          eventId: 'event-1',
          eventType: 'alerts.alert.created',
          sourceDomain: 'alerts',
          resourceType: 'alert',
          resourceId: 'alert-1',
          cameraId: 'camera-a',
          severity: 'critical',
          occurredAt: '2026-07-17T00:00:00.000Z',
          snapshotUrl: 'https://forbidden.example/media',
        },
      }),
    ).toThrow(RpcException);
  });

  it('applies strict shared schemas to every notification owner command', () => {
    expect(() =>
      parseApiGatewayCommandPayload('mobile.v1.notifications.ingest', {
        internalToken: 'token',
        tenantId: 'tenant-a',
        event: {
          eventId: 'event-1',
          eventType: 'alerts.alert.created',
          sourceDomain: 'alerts',
          resourceType: 'alert',
          resourceId: 'alert-1',
          cameraId: 'camera-a',
          severity: 'critical',
          occurredAt: '2026-07-17T00:00:00.000Z',
          pushToken: 'forbidden',
        },
      }),
    ).toThrow();
    expect(() =>
      parseApiGatewayCommandPayload('mobile.v1.notifications.read', {
        internalToken: 'token',
        tenantId: 'tenant-a',
        principal: {
          tenantId: 'tenant-a',
          sub: 'user-a',
          principalType: 'user',
          principalIds: ['user-a'],
          roles: ['viewer'],
          permissions: ['alerts.alerts.read'],
          scopedPermissions: [],
          allowedCameraIds: ['camera-a'],
          permissionCameraIds: {},
        },
        notificationIds: Array.from({ length: 101 }, (_, index) => `notification-${index}`),
      }),
    ).toThrow();
    expect(() =>
      parseApiGatewayCommandPayload('mobile.v1.notifications.resolve', {
        internalToken: 'token',
        tenantId: 'tenant-a',
        principal: {
          tenantId: 'tenant-a',
          sub: 'user-a',
          principalType: 'user',
          principalIds: ['user-a'],
          roles: ['viewer'],
          permissions: ['alerts.alerts.read'],
          scopedPermissions: [],
          allowedCameraIds: ['camera-a'],
          permissionCameraIds: {},
        },
        notificationId: 'notification-1',
        extra: true,
      }),
    ).toThrow();
  });

  it('uses constant-shape token comparison and rejects a wrong token', () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'expected-token';
    expect(() => requireInternalServiceToken('wrong-token')).toThrow(
      'invalid internal token for mobile-experience service',
    );
    expect(() => requireInternalServiceToken('expected-token')).not.toThrow();
  });
});

describe('projectedAlertSchema — watchlist fields', () => {
  it('carries the machine-readable type so an alert can be classified', () => {
    const projected = projectAlert({
      id: 'alert-1',
      type: 'watchlist_match',
      severity: 'high',
      status: 'open',
      payload: { watchlistPersonName: 'Ravi Menon' },
    });
    expect(projected.typeKey).toBe('watchlist_match');
    expect(projected.watchlistPersonName).toBe('Ravi Menon');
  });

  it('leaves both fields undefined on an ordinary alert', () => {
    const projected = projectAlert({
      id: 'alert-2',
      type: 'perimeter_breach',
      severity: 'critical',
      status: 'open',
    });
    expect(projected.typeKey).toBe('perimeter_breach');
    expect(projected.watchlistPersonName).toBeUndefined();
  });

  it('never emits the person identifier or a biometric score', () => {
    const projected = projectAlert({
      id: 'alert-3',
      type: 'watchlist_match',
      severity: 'high',
      status: 'open',
      watchlistPersonId: 'person-9',
      payload: {
        watchlistPersonId: 'person-9',
        watchlistPersonName: 'Ravi Menon',
        similarity: 0.91,
        similarityThreshold: 0.8,
      },
    });
    // The schema is strict, so these cannot appear — this test pins the intent
    // against a future widening.
    expect(projected).not.toHaveProperty('watchlistPersonId');
    expect(projected).not.toHaveProperty('similarity');
    expect(projected).not.toHaveProperty('similarityThreshold');
    expect(projected).not.toHaveProperty('payload');
    expect(projected.watchlistPersonName).toBe('Ravi Menon');
  });

  it('does not fabricate a name from an unrelated payload shape', () => {
    const projected = projectAlert({
      id: 'alert-4',
      type: 'motion',
      severity: 'low',
      status: 'open',
      payload: { operator: 'someone else' },
    });
    expect(projected.watchlistPersonName).toBeUndefined();
  });
});
