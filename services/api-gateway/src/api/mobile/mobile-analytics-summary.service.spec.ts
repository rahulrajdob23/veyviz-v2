import { MobileAnalyticsSummaryService } from './mobile-analytics-summary.service';

describe('MobileAnalyticsSummaryService', () => {
  const floorTrafficUser = {
    sub: 'operator-1',
    tenantId: 'tenant-a',
    roles: ['viewer'],
    permissions: ['analytics.floor_traffic.read'],
    raw: {},
  };
  const occupancyUser = {
    ...floorTrafficUser,
    permissions: [
      'analytics.floor_traffic.read',
      'analytics.hot_cold_zones.read',
    ],
  };
  const operationsUser = {
    ...floorTrafficUser,
    permissions: ['analytics.infrastructure.read', 'analytics.trends.read'],
  };

  it('returns compact occupancy summary from bounded analytics reads', async () => {
    const analytics = {
      getFloorTraffic: jest.fn().mockResolvedValue({
        floors: [{ floorId: 'floor-1', count: 42 }],
        peak: 42,
      }),
      getHotColdZones: jest.fn().mockResolvedValue({
        data: [
          {
            zoneId: 'zone-1',
            zoneName: 'Lobby',
            count: 18,
            cameraId: 'cam-1',
            rawDebug: undefined,
          },
        ],
      }),
    };
    const service = new MobileAnalyticsSummaryService(analytics as never);

    const result = await service.occupancySummary(
      { siteId: 'site-1', floorId: 'floor-1' },
      'tenant-a',
      occupancyUser,
      '10.0.0.5',
    );

    expect(analytics.getFloorTraffic).toHaveBeenCalledWith(
      'tenant-a',
      occupancyUser,
      '10.0.0.5',
    );
    expect(analytics.getHotColdZones).toHaveBeenCalledWith(
      'tenant-a',
      'floor-1',
      occupancyUser,
      '10.0.0.5',
    );
    expect(result.data.scope).toEqual({
      siteId: 'site-1',
      floorId: 'floor-1',
      zoneId: undefined,
      cameraId: undefined,
    });
    expect(result.data.summary.hotColdZones).toEqual([
      {
        id: 'zone-1',
        title: 'Lobby',
        count: 18,
        zoneId: 'zone-1',
        cameraId: 'cam-1',
      },
    ]);
    expect(result.meta.partial).toBe(false);
  });

  it('omits hot and cold zones when the caller lacks that permission', async () => {
    const analytics = {
      getFloorTraffic: jest.fn().mockResolvedValue({ floors: [] }),
      getHotColdZones: jest.fn(),
    };
    const service = new MobileAnalyticsSummaryService(analytics as never);

    const result = await service.occupancySummary(
      { floorId: 'floor-1' },
      'tenant-a',
      floorTrafficUser,
      '10.0.0.5',
    );

    expect(analytics.getHotColdZones).not.toHaveBeenCalled();
    expect(result.data.summary.hotColdZones).toEqual([]);
    expect(result.data.warnings).toEqual([
      'hot_cold_zones_permission_not_granted',
    ]);
    expect(result.meta.partial).toBe(true);
  });

  it('does not infer optional hot and cold zone permission from admin role', async () => {
    const analytics = {
      getFloorTraffic: jest.fn().mockResolvedValue({ floors: [] }),
      getHotColdZones: jest.fn(),
    };
    const service = new MobileAnalyticsSummaryService(analytics as never);

    const result = await service.occupancySummary(
      { floorId: 'floor-1' },
      'tenant-a',
      {
        ...floorTrafficUser,
        roles: ['admin'],
        permissions: ['analytics.floor_traffic.read'],
      },
      '10.0.0.5',
    );

    expect(analytics.getHotColdZones).not.toHaveBeenCalled();
    expect(result.data.summary.hotColdZones).toEqual([]);
    expect(result.data.warnings).toEqual([
      'hot_cold_zones_permission_not_granted',
    ]);
  });

  it('returns partial operations overview when one analytics upstream fails', async () => {
    const analytics = {
      getInfrastructure: jest.fn().mockResolvedValue({ floors: 2 }),
      getQueueBreaches: jest.fn().mockRejectedValue(new Error('queue down')),
      getTrends: jest.fn().mockResolvedValue({ range: 'day', points: [] }),
    };
    const service = new MobileAnalyticsSummaryService(analytics as never);

    const result = await service.operationsOverview(
      { floorId: 'floor-1', range: 'day' },
      'tenant-a',
      operationsUser,
      '10.0.0.5',
    );

    expect(analytics.getInfrastructure).toHaveBeenCalledWith(
      'tenant-a',
      'floor-1',
      operationsUser,
      '10.0.0.5',
    );
    expect(analytics.getQueueBreaches).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({ floorId: 'floor-1', agentId: 'floor-1' }),
      operationsUser,
      '10.0.0.5',
    );
    expect(result.data.sections.infrastructure).toEqual({ floors: 2 });
    expect(result.data.sections.queueBreaches).toEqual([]);
    expect(result.data.warnings).toEqual(['queue_breaches_unavailable']);
    expect(result.meta.partial).toBe(true);
  });

  it('omits trends when the caller lacks trends permission', async () => {
    const analytics = {
      getInfrastructure: jest.fn().mockResolvedValue({ floors: 2 }),
      getQueueBreaches: jest.fn().mockResolvedValue({ data: [] }),
      getTrends: jest.fn(),
    };
    const service = new MobileAnalyticsSummaryService(analytics as never);

    const result = await service.operationsOverview(
      { floorId: 'floor-1', range: 'day' },
      'tenant-a',
      { ...floorTrafficUser, permissions: ['analytics.infrastructure.read'] },
      '10.0.0.5',
    );

    expect(analytics.getTrends).not.toHaveBeenCalled();
    expect(result.data.sections.trends).toEqual({});
    expect(result.data.warnings).toEqual(['trends_permission_not_granted']);
    expect(result.meta.partial).toBe(true);
  });

  it('does not infer optional trends permission from admin role', async () => {
    const analytics = {
      getInfrastructure: jest.fn().mockResolvedValue({ floors: 2 }),
      getQueueBreaches: jest.fn().mockResolvedValue({ data: [] }),
      getTrends: jest.fn(),
    };
    const service = new MobileAnalyticsSummaryService(analytics as never);

    const result = await service.operationsOverview(
      { floorId: 'floor-1', range: 'day' },
      'tenant-a',
      {
        ...floorTrafficUser,
        roles: ['admin'],
        permissions: ['analytics.infrastructure.read'],
      },
      '10.0.0.5',
    );

    expect(analytics.getTrends).not.toHaveBeenCalled();
    expect(result.data.sections.trends).toEqual({});
    expect(result.data.warnings).toEqual(['trends_permission_not_granted']);
  });

  it('scrubs analytics summaries down to mobile-safe metadata', async () => {
    const analytics = {
      getFloorTraffic: jest.fn().mockResolvedValue({
        floors: [
          {
            floorId: 'floor-1',
            count: 42,
            signedUrl: 'https://storage.googleapis.com/private/floor.csv',
            cameraStreamUri: 'rtsp://camera.internal/live',
            nested: {
              bucket: 'tenant-a-private',
              safeMetric: 7,
            },
          },
        ],
        tenantId: 'tenant-a',
        peak: 42,
        rawDebug: { internalServiceUrl: 'http://topology.internal' },
      }),
      getHotColdZones: jest.fn().mockResolvedValue({
        data: [
          {
            zoneId: 'zone-1',
            zoneName: 'Lobby',
            count: 18,
            cameraId: 'cam-1',
            plateText: 'KA01AB1234',
            mediaUrl: '/web-api/media/unsafe.jpg',
          },
        ],
      }),
    };
    const service = new MobileAnalyticsSummaryService(analytics as never);

    const result = await service.occupancySummary(
      { siteId: 'site-1', floorId: 'floor-1' },
      'tenant-a',
      occupancyUser,
      '10.0.0.5',
    );
    const serialized = JSON.stringify(result);

    expect(result.data.summary.floorTraffic).toEqual({
      floors: [
        {
          floorId: 'floor-1',
          count: 42,
        },
      ],
      peak: 42,
    });
    expect(result.data.summary.hotColdZones).toEqual([
      {
        id: 'zone-1',
        title: 'Lobby',
        count: 18,
        zoneId: 'zone-1',
        cameraId: 'cam-1',
      },
    ]);
    expect(serialized).not.toContain('storage.googleapis.com');
    expect(serialized).not.toContain('rtsp://');
    expect(serialized).not.toContain('/web-api/media');
    expect(serialized).not.toContain('tenant-a-private');
    expect(serialized).not.toContain('KA01AB1234');
    expect(serialized).not.toContain('internalServiceUrl');
  });

  it('scrubs operations overview sections before returning them to mobile', async () => {
    const analytics = {
      getInfrastructure: jest.fn().mockResolvedValue({
        floors: 2,
        mediaPlaybackUrl: '/web-api/media/infrastructure.mp4',
        health: { ok: 8, storageObjectRef: 'gs://tenant-a/private' },
      }),
      getQueueBreaches: jest.fn().mockResolvedValue({
        data: [
          {
            eventId: 'event-1',
            ruleName: 'Queue breach',
            breachCount: 3,
            cameraId: 'cam-1',
            signedUrl: 'https://storage.googleapis.com/private/snapshot.jpg',
          },
        ],
      }),
      getTrends: jest.fn().mockResolvedValue({
        range: 'day',
        points: [{ ts: 1780000000000, count: 3, rtspUrl: 'rtsp://x' }],
        tenantId: 'tenant-a',
      }),
    };
    const service = new MobileAnalyticsSummaryService(analytics as never);

    const result = await service.operationsOverview(
      { floorId: 'floor-1', range: 'day' },
      'tenant-a',
      operationsUser,
      '10.0.0.5',
    );
    const serialized = JSON.stringify(result);

    expect(result.data.sections.infrastructure).toEqual({
      floors: 2,
      health: { ok: 8 },
    });
    expect(result.data.sections.queueBreaches).toEqual([
      {
        id: 'event-1',
        title: 'Queue breach',
        count: 3,
        cameraId: 'cam-1',
      },
    ]);
    expect(result.data.sections.trends).toEqual({
      range: 'day',
      points: [{ ts: 1780000000000, count: 3 }],
    });
    expect(serialized).not.toContain('/web-api/media');
    expect(serialized).not.toContain('storage.googleapis.com');
    expect(serialized).not.toContain('gs://');
    expect(serialized).not.toContain('rtsp://');
    expect(result.data.sections.trends).not.toHaveProperty('tenantId');
  });
});
