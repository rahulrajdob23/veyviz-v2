import { MobileDashboardComposerService } from './mobile-dashboard-composer.service';
import { MobilePriorityService } from './mobile-priority.service';

describe('MobileDashboardComposerService', () => {
  it('composes a situation-first phone dashboard from bounded backend reads', async () => {
    const dashboard = {
      getSnapshot: jest.fn().mockResolvedValue({
        data: {
          generatedAt: '2026-07-08T00:00:00.000Z',
          alerts: { open: 2 },
          cameras: { online: 1, total: 2 },
          occupancy: { status: 'normal' },
          health: { status: 'ok' },
        },
      }),
    };
    const alerts = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'alert-1',
            severity: 'critical',
            status: 'open',
            cameraId: 'cam-1',
            cameraName: 'Entrance',
            cameraDisplayOrder: 1,
            siteId: 'site-a',
            siteName: 'HQ',
            siteDisplayOrder: 1,
            floorId: 'floor-1',
            floorLabel: 'Ground',
            floorDisplayOrder: 1,
            zoneId: 'zone-1',
            zoneLabel: 'Lobby',
            zoneDisplayOrder: 1,
            createdAt: '2026-07-08T00:01:00.000Z',
            snapshotUrl: 'https://storage.example/private.jpg',
          },
          {
            id: 'alert-2',
            severity: 'medium',
            status: 'closed',
            createdAt: '2026-07-07T00:01:00.000Z',
          },
        ],
      }),
    };
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'cam-1',
            cameraId: 'cam-1',
            name: 'Entrance',
            status: 'offline',
            siteId: 'site-a',
            siteName: 'HQ',
            siteDisplayOrder: 1,
            floorId: 'floor-1',
            floorLabel: 'Ground',
            floorDisplayOrder: 1,
            zoneId: 'zone-1',
            zoneLabel: 'Lobby',
            zoneDisplayOrder: 1,
            cameraDisplayOrder: 1,
          },
          {
            id: 'cam-2',
            cameraId: 'cam-2',
            name: 'Lobby',
            status: 'online',
            siteId: 'site-a',
          },
        ],
      }),
    };
    const lpr = {
      getLprVisitSessions: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'visit-1',
            plateText: 'KA01AB1234',
            authorityStatus: 'watchlist',
            cameraId: 'cam-1',
            cameraName: 'Entrance',
            cameraDisplayOrder: 1,
            siteId: 'site-a',
            siteName: 'HQ',
            siteDisplayOrder: 1,
            floorId: 'floor-1',
            floorLabel: 'Ground',
            floorDisplayOrder: 1,
            zoneId: 'zone-1',
            zoneLabel: 'Lobby',
            zoneDisplayOrder: 1,
            startedAt: '2026-07-08T00:02:00.000Z',
          },
        ],
      }),
    };
    const mobileDevices = {
      listNotifications: jest.fn().mockResolvedValue({
        data: [
          {
            notificationId: 'notif-1',
            title: 'Critical alert',
            readAt: undefined,
          },
          {
            notificationId: 'notif-2',
            title: 'Camera offline',
            readAt: undefined,
          },
        ],
        meta: { count: 2 },
      }),
    };
    const service = new MobileDashboardComposerService(
      dashboard as never,
      alerts as never,
      cameras as never,
      lpr as never,
      new MobilePriorityService(),
      mobileDevices as never,
    );

    const result = await service.compose('tenant-a', {
      sub: 'user-1',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: [],
      raw: {},
    });

    expect(alerts.list).toHaveBeenCalledWith(
      { page: 1, limit: 10 },
      'tenant-a',
      expect.any(Object),
      undefined,
    );
    expect(cameras.list).toHaveBeenCalledWith(
      { page: 1, limit: 100 },
      'tenant-a',
      expect.any(Object),
      undefined,
    );
    expect(result.data.summary).toEqual({
      activeAlerts: 2,
      criticalEvents: 2,
      camerasTotal: 2,
      camerasOffline: 1,
      camerasDegraded: 0,
      lnprHits: 1,
    });
    expect(result.data.sections.activeAlerts[0]).toMatchObject({
      resourceType: 'alert',
      resourceId: 'alert-1',
      priority: expect.objectContaining({ band: 'critical' }),
      rail: 'active_alerts',
      siteName: 'HQ',
      floorLabel: 'Ground',
      zoneLabel: 'Lobby',
      cameraName: 'Entrance',
      siteDisplayOrder: 1,
      floorDisplayOrder: 1,
      zoneDisplayOrder: 1,
      cameraDisplayOrder: 1,
    });
    expect(result.data.sections.offlineOrDegradedCameras[0]).toMatchObject({
      resourceType: 'camera',
      resourceId: 'cam-1',
      rail: 'needs_attention',
      siteName: 'HQ',
      floorLabel: 'Ground',
      zoneLabel: 'Lobby',
      cameraName: 'Entrance',
    });
    expect(result.data.sections.lnprHits[0]).toMatchObject({
      title: 'LNPR visit',
      resourceType: 'lnpr',
      resourceId: 'visit-1',
      rail: 'lnpr_hits',
      siteName: 'HQ',
      floorLabel: 'Ground',
      zoneLabel: 'Lobby',
      cameraName: 'Entrance',
    });
    expect(mobileDevices.listNotifications).toHaveBeenCalledWith(
      'tenant-a',
      { limit: 25, unreadOnly: true },
      expect.any(Object),
      { sourceIp: undefined },
    );
    expect(result.data.sections.notifications).toEqual({
      unreadCount: 2,
      status: 'ready',
      capped: false,
    });
    expect(JSON.stringify(result.data)).not.toContain(
      'https://storage.example/private.jpg',
    );
    expect(result.meta.partial).toBe(false);
  });

  it('returns partial dashboard data with warnings when an upstream read fails', async () => {
    const service = new MobileDashboardComposerService(
      { getSnapshot: jest.fn().mockResolvedValue({ data: {} }) } as never,
      { list: jest.fn().mockRejectedValue(new Error('alerts down')) } as never,
      { list: jest.fn().mockResolvedValue({ data: [] }) } as never,
      {
        getLprVisitSessions: jest.fn().mockResolvedValue({ data: [] }),
      } as never,
      new MobilePriorityService(),
      {
        listNotifications: jest
          .fn()
          .mockRejectedValue(new Error('notifications down')),
      } as never,
    );

    const result = await service.compose('tenant-a');

    expect(result.data.warnings).toEqual([
      'alerts_unavailable',
      'notifications_unavailable',
    ]);
    expect(result.meta.partial).toBe(true);
    expect(result.data.sections.activeAlerts).toEqual([]);
    expect(result.data.sections.notifications).toEqual({
      unreadCount: 0,
      status: 'unavailable',
      capped: false,
    });
  });

  it('does not infer full LNPR plate visibility from admin role alone', async () => {
    const service = new MobileDashboardComposerService(
      { getSnapshot: jest.fn().mockResolvedValue({ data: {} }) } as never,
      { list: jest.fn().mockResolvedValue({ data: [] }) } as never,
      { list: jest.fn().mockResolvedValue({ data: [] }) } as never,
      {
        getLprVisitSessions: jest.fn().mockResolvedValue({
          data: [
            {
              id: 'visit-1',
              plateText: 'KA01AB1234',
              authorityStatus: 'watchlist',
              cameraId: 'cam-1',
              startedAt: '2026-07-08T00:02:00.000Z',
            },
          ],
        }),
      } as never,
      new MobilePriorityService(),
    );

    const result = await service.compose('tenant-a', {
      sub: 'admin-1',
      tenantId: 'tenant-a',
      roles: ['admin'],
      permissions: [],
      raw: {},
    });
    const serialized = JSON.stringify(result);

    expect(result.data.sections.lnprHits[0]).toMatchObject({
      title: 'LNPR visit',
      subtitle: 'watchlist',
    });
    expect(serialized).not.toContain('KA01AB1234');
  });

  it('scopes every bounded dashboard read and optional section to site and floor', async () => {
    const dashboard = { getSnapshot: jest.fn() };
    const alerts = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'alert-in-scope',
            severity: 'critical',
            status: 'open',
            siteId: 'site-a',
            floorId: 'floor-1',
          },
          {
            id: 'alert-other-site',
            severity: 'critical',
            status: 'open',
            siteId: 'site-b',
            floorId: 'floor-1',
          },
        ],
      }),
    };
    const cameras = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'camera-in-scope',
            siteId: 'site-a',
            floorId: 'floor-1',
            status: 'offline',
          },
          {
            id: 'camera-other-floor',
            siteId: 'site-a',
            floorId: 'floor-2',
            status: 'offline',
          },
        ],
      }),
    };
    const lpr = {
      getLprVisitSessions: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'visit-in-scope',
            siteId: 'site-a',
            floorId: 'floor-1',
            authorityStatus: 'watchlist',
          },
          {
            id: 'visit-other-floor',
            siteId: 'site-a',
            floorId: 'floor-2',
            authorityStatus: 'watchlist',
          },
        ],
      }),
    };
    const mobileDevices = {
      listNotifications: jest.fn().mockResolvedValue({ data: [] }),
    };
    const recordings = {
      list: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'recording-in-scope',
            siteId: 'site-a',
            floorId: 'floor-1',
            cameraId: 'camera-in-scope',
            startedAt: 1_800,
            signedUrl: 'https://storage.example/private.mp4',
          },
          {
            id: 'recording-other-site',
            siteId: 'site-b',
            floorId: 'floor-1',
            startedAt: 1_900,
          },
        ],
      }),
    };
    const mobileAnalytics = {
      occupancySummary: jest.fn().mockResolvedValue({
        data: {
          summary: {
            floorTraffic: {
              floors: [
                {
                  floorId: 'floor-1',
                  siteId: 'site-a',
                  name: 'Ground',
                  peopleCount: 120,
                  capacity: 100,
                },
                {
                  floorId: 'floor-1',
                  siteId: 'site-b',
                  peopleCount: 200,
                  capacity: 100,
                },
              ],
            },
            hotColdZones: [],
          },
          warnings: [],
        },
      }),
      operationsOverview: jest.fn().mockResolvedValue({
        data: {
          sections: {
            infrastructure: {},
            queueBreaches: [
              {
                id: 'operation-in-scope',
                title: 'Queue threshold',
                siteId: 'site-a',
                floorId: 'floor-1',
                count: 4,
              },
              {
                id: 'operation-other-floor',
                siteId: 'site-a',
                floorId: 'floor-2',
                count: 7,
              },
            ],
          },
          warnings: [],
        },
      }),
    };
    const mobileFlags = { isEnabled: jest.fn().mockReturnValue(true) };
    const service = new MobileDashboardComposerService(
      dashboard as never,
      alerts as never,
      cameras as never,
      lpr as never,
      new MobilePriorityService(),
      mobileDevices as never,
      recordings as never,
      mobileAnalytics as never,
      mobileFlags as never,
    );
    const user = {
      sub: 'operator-1',
      tenantId: 'tenant-a',
      roles: ['viewer'],
      permissions: [
        'recording.files.read',
        'analytics.floor_traffic.read',
        'analytics.infrastructure.read',
      ],
      raw: {},
    };

    const result = await service.compose('tenant-a', user, '10.0.0.5', {
      siteId: 'site-a',
      floorId: 'floor-1',
      include: ['recordings', 'occupancy', 'operations'],
    });

    expect(dashboard.getSnapshot).not.toHaveBeenCalled();
    expect(alerts.list).toHaveBeenCalledWith(
      { page: 1, limit: 10, siteId: 'site-a', floorId: 'floor-1' },
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(cameras.list).toHaveBeenCalledWith(
      { page: 1, limit: 100, siteId: 'site-a', agentId: 'floor-1' },
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(lpr.getLprVisitSessions).toHaveBeenCalledWith(
      'tenant-a',
      {
        page: '1',
        limit: '10',
        siteId: 'site-a',
        agentId: 'floor-1',
      },
      user,
      '10.0.0.5',
    );
    expect(recordings.list).toHaveBeenCalledWith(
      { page: 1, limit: 5, siteId: 'site-a', floorId: 'floor-1' },
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(mobileAnalytics.occupancySummary).toHaveBeenCalledWith(
      { siteId: 'site-a', floorId: 'floor-1' },
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(mobileAnalytics.operationsOverview).toHaveBeenCalledWith(
      { siteId: 'site-a', floorId: 'floor-1' },
      'tenant-a',
      user,
      '10.0.0.5',
    );
    expect(result.data.sections.activeAlerts.map((row) => row.id)).toEqual([
      'alert-in-scope',
    ]);
    expect(
      result.data.sections.offlineOrDegradedCameras.map((row) => row.id),
    ).toEqual(['camera-in-scope']);
    expect(result.data.sections.lnprHits.map((row) => row.id)).toEqual([
      'visit-in-scope',
    ]);
    expect(result.data.sections.recentRecordings).toEqual([
      expect.objectContaining({ id: 'recording-in-scope' }),
    ]);
    expect(result.data.sections.occupancyBreaches).toEqual([
      expect.objectContaining({ id: 'floor-1', count: 120, threshold: 100 }),
    ]);
    expect(result.data.sections.operationsAnomalies).toEqual([
      expect.objectContaining({ id: 'operation-in-scope', count: 4 }),
    ]);
    expect(JSON.stringify(result)).not.toContain('storage.example');
    expect(result.meta.limits).toEqual({
      alerts: 10,
      cameras: 100,
      lnpr: 10,
      notifications: 25,
      recentRecordings: 5,
      occupancyBreaches: 5,
      operationsAnomalies: 5,
    });
    expect(Object.keys(result.data.sections)).toEqual([
      'activeAlerts',
      'offlineOrDegradedCameras',
      'criticalEvents',
      'occupancyBreaches',
      'operationsAnomalies',
      'quickLive',
      'recentIncidents',
      'recentRecordings',
      'lnprHits',
      'notifications',
    ]);
  });

  it('does not call optional services when their permissions are not granted', async () => {
    const recordings = { list: jest.fn() };
    const mobileAnalytics = {
      occupancySummary: jest.fn(),
      operationsOverview: jest.fn(),
    };
    const service = new MobileDashboardComposerService(
      { getSnapshot: jest.fn().mockResolvedValue({ data: {} }) } as never,
      { list: jest.fn().mockResolvedValue({ data: [] }) } as never,
      { list: jest.fn().mockResolvedValue({ data: [] }) } as never,
      {
        getLprVisitSessions: jest.fn().mockResolvedValue({ data: [] }),
      } as never,
      new MobilePriorityService(),
      { listNotifications: jest.fn().mockResolvedValue({ data: [] }) } as never,
      recordings as never,
      mobileAnalytics as never,
      { isEnabled: jest.fn().mockReturnValue(true) } as never,
    );

    const result = await service.compose(
      'tenant-a',
      {
        sub: 'operator-1',
        tenantId: 'tenant-a',
        roles: ['viewer'],
        permissions: ['dashboard.snapshots.read'],
        raw: {},
      },
      undefined,
      { include: ['recordings', 'occupancy', 'operations'] },
    );

    expect(recordings.list).not.toHaveBeenCalled();
    expect(mobileAnalytics.occupancySummary).not.toHaveBeenCalled();
    expect(mobileAnalytics.operationsOverview).not.toHaveBeenCalled();
    expect(result.data.sections.recentRecordings).toEqual([]);
    expect(result.data.sections.occupancyBreaches).toEqual([]);
    expect(result.data.sections.operationsAnomalies).toEqual([]);
    expect(result.data.warnings).toEqual([
      'recent_recordings_permission_not_granted',
      'occupancy_breaches_permission_not_granted',
      'operations_anomalies_permission_not_granted',
    ]);
    expect(result.meta.partial).toBe(true);
  });

  it('degrades optional section failures without failing the dashboard', async () => {
    const service = new MobileDashboardComposerService(
      { getSnapshot: jest.fn().mockResolvedValue({ data: {} }) } as never,
      { list: jest.fn().mockResolvedValue({ data: [] }) } as never,
      { list: jest.fn().mockResolvedValue({ data: [] }) } as never,
      {
        getLprVisitSessions: jest.fn().mockResolvedValue({ data: [] }),
      } as never,
      new MobilePriorityService(),
      { listNotifications: jest.fn().mockResolvedValue({ data: [] }) } as never,
      {
        list: jest.fn().mockRejectedValue(new Error('recordings down')),
      } as never,
      {
        occupancySummary: jest
          .fn()
          .mockRejectedValue(new Error('occupancy down')),
        operationsOverview: jest.fn().mockResolvedValue({
          data: {
            sections: { infrastructure: {}, queueBreaches: [] },
            warnings: ['queue_breaches_unavailable'],
          },
        }),
      } as never,
      { isEnabled: jest.fn().mockReturnValue(true) } as never,
    );

    const result = await service.compose(
      'tenant-a',
      {
        sub: 'operator-1',
        tenantId: 'tenant-a',
        roles: ['viewer'],
        permissions: [
          'recording.files.read',
          'analytics.floor_traffic.read',
          'analytics.infrastructure.read',
        ],
        raw: {},
      },
      undefined,
      { include: ['recordings', 'occupancy', 'operations'] },
    );

    expect(result.data.sections.recentRecordings).toEqual([]);
    expect(result.data.sections.occupancyBreaches).toEqual([]);
    expect(result.data.sections.operationsAnomalies).toEqual([]);
    expect(result.data.warnings).toEqual([
      'recent_recordings_unavailable',
      'occupancy_breaches_unavailable',
      'queue_breaches_unavailable',
    ]);
    expect(result.meta.partial).toBe(true);
  });
});
