import { AppService } from './app.service';

describe('AppService stats category contract', () => {
  beforeEach(() => {
    process.env.WATCHLIST_REDIS_URL = '';
  });

  it('returns alert counts grouped by category', async () => {
    const alertModel = {
      aggregate: jest.fn(async (pipeline: Array<Record<string, unknown>>) => {
        if (pipeline.some((stage) => '$count' in stage)) {
          return [{ total: 3 }];
        }
        const groupStage = pipeline.find((stage) => '$group' in stage) as
          | { $group?: Record<string, unknown> }
          | undefined;
        const groupId = groupStage?.$group?._id as
          | Record<string, unknown>
          | undefined;
        if (groupId && 'floorId' in groupId && 'category' in groupId) {
          return [
            {
              _id: {
                floorId: 'floor-a',
                floorName: 'Floor A',
                category: 'suspicious',
              },
              count: 2,
            },
          ];
        }
        if (groupId && 'zoneId' in groupId && 'category' in groupId) {
          return [
            {
              _id: {
                zoneId: 'zone-a',
                zoneName: 'Zone A',
                category: 'operational',
              },
              count: 1,
            },
          ];
        }
        if (groupId && 'floorId' in groupId) {
          return [
            {
              _id: {
                floorId: 'floor-a',
                floorName: 'Floor A',
              },
              count: 2,
            },
          ];
        }
        return [
          {
            _id: {
              category: 'suspicious',
            },
            count: 2,
          },
          {
            _id: {
              category: 'operational',
            },
            count: 1,
          },
        ];
      }),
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
