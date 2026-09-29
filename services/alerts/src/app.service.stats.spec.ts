import { AppService } from './app.service';

describe('AppService stats category contract', () => {
  beforeEach(() => {
    process.env.WATCHLIST_REDIS_URL = '';
  });

  it('returns alert counts grouped by category', async () => {
    const alertModel = {
      aggregate: jest.fn(async () => [
        {
          total: [{ total: 3 }],
          byFloor: [
            { _id: { floorId: 'floor-a', floorName: 'Floor A' }, count: 2 },
          ],
          byCategory: [
            { _id: { category: 'suspicious' }, count: 2 },
            { _id: { category: 'operational' }, count: 1 },
          ],
          byFloorCategory: [
            {
              _id: {
                floorId: 'floor-a',
                floorName: 'Floor A',
                category: 'suspicious',
              },
              count: 2,
            },
          ],
          byZoneCategory: [
            {
              _id: {
                zoneId: 'zone-a',
                zoneName: 'Zone A',
                category: 'operational',
              },
              count: 1,
            },
          ],
          byType: [
            { _id: { type: 'intrusion' }, count: 2 },
            { _id: { type: 'door_held_open' }, count: 1 },
          ],
          byStatus: [
            { _id: { status: 'open' }, count: 2 },
            { _id: { status: 'ack' }, count: 1 },
          ],
          bySeverity: [
            { _id: { severity: 'critical' }, count: 1 },
            { _id: { severity: 'high' }, count: 2 },
          ],
        },
      ]),
    };

    const service = new AppService(
      alertModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await service.stats({
      tenantId: 'tenant-a',
      from: 1,
      to: 2,
    });

    expect(result.byCategory).toEqual([
      { category: 'suspicious', count: 2 },
      { category: 'operational', count: 1 },
    ]);
    expect(result.byFloorCategory).toEqual([
      {
        floorId: 'floor-a',
        floorName: 'Floor A',
        category: 'suspicious',
        count: 2,
      },
    ]);
    expect(result.byZoneCategory).toEqual([
      {
        zoneId: 'zone-a',
        zoneName: 'Zone A',
        category: 'operational',
        count: 1,
      },
    ]);
    // The type breakdown is finer than the category one: three alerts split
    // across two types while byCategory only knows 'suspicious'/'operational'.
    expect(result.byType).toEqual([
      { type: 'intrusion', count: 2 },
      { type: 'door_held_open', count: 1 },
    ]);
    expect(result.byStatus).toEqual([
      { status: 'open', count: 2 },
      { status: 'ack', count: 1 },
    ]);
    expect(result.bySeverity).toEqual([
      { severity: 'critical', count: 1 },
      { severity: 'high', count: 2 },
    ]);
    expect(result).toEqual(
      expect.objectContaining({
        tenantId: 'tenant-a',
        generatedAt: expect.any(String),
        completeness: 'complete',
      }),
    );
    expect(alertModel.aggregate).toHaveBeenCalledTimes(1);
    expect(alertModel.aggregate).toHaveBeenCalledWith([
      expect.objectContaining({ $match: expect.any(Object) }),
      expect.objectContaining({
        $facet: expect.objectContaining({
          total: expect.any(Array),
          byStatus: expect.any(Array),
          bySeverity: expect.any(Array),
          byCategory: expect.any(Array),
          byType: [
            {
              $group: {
                _id: { type: { $ifNull: ['$type', 'unknown'] } },
                count: { $sum: 1 },
              },
            },
            { $sort: { count: -1, '_id.type': 1 } },
          ],
        }),
      }),
    ]);
  });

  it('treats severity=all as an unfiltered alert stats request', async () => {
    const alertModel = {
      aggregate: jest.fn(async () => []),
    };

    const service = new AppService(
      alertModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await service.stats({
      tenantId: 'tenant-a',
      from: 1,
      to: 2,
      severity: 'all',
      siteId: 'site-a',
    });

    const firstPipeline = (alertModel.aggregate as jest.Mock).mock
      .calls[0]?.[0] as Array<{
      $match?: Record<string, unknown>;
    }>;
    expect(firstPipeline[0].$match).toEqual({
      tenantId: 'tenant-a',
      ts: { $gte: 1, $lte: 2 },
      siteId: 'site-a',
    });
  });
});
