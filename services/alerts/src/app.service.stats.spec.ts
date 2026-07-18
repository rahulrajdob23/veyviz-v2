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
          byFloor: [{ _id: { floorId: 'floor-a', floorName: 'Floor A' }, count: 2 }],
          byCategory: [
            { _id: { category: 'suspicious' }, count: 2 },
            { _id: { category: 'operational' }, count: 1 },
          ],
          byFloorCategory: [
            {
              _id: { floorId: 'floor-a', floorName: 'Floor A', category: 'suspicious' },
              count: 2,
            },
          ],
          byZoneCategory: [
            {
              _id: { zoneId: 'zone-a', zoneName: 'Zone A', category: 'operational' },
              count: 1,
            },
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
    });

    const firstPipeline = (alertModel.aggregate as jest.Mock).mock
      .calls[0]?.[0] as Array<{
      $match?: Record<string, unknown>;
    }>;
    expect(firstPipeline[0].$match).toEqual({
      tenantId: 'tenant-a',
      ts: { $gte: 1, $lte: 2 },
    });
  });
});
