import { AppService } from './app.service';

describe('AppService mobile Alerts query pagination contract', () => {
  beforeEach(() => {
    process.env.WATCHLIST_REDIS_URL = '';
  });

  it.each([0, 49, 50, 51, 101])(
    'keeps authoritative totals and stable time ordering at %i rows',
    async (total) => {
      const rows = Array.from({ length: total }, (_, index) => ({
        id: `alert-${index + 1}`,
        tenantId: 'tenant-a',
        cameraId: 'camera-a',
        ts: index + 1,
        type: 'intrusion',
        category: 'security',
        severity: index % 2 === 0 ? 'low' : 'critical',
        status: 'open',
        payload: {},
      }));
      const model = pagedModel(rows);
      const service = createService(model);

      const first = await service.list(
        {
          page: 1,
          limit: 50,
          cameraIds: ['camera-a'],
          order: 'occurredAt_desc',
        },
        'tenant-a',
      );
      const lastPage = Math.max(1, Math.ceil(total / 50));
      const last = await service.list(
        {
          page: lastPage,
          limit: 50,
          cameraIds: ['camera-a'],
          order: 'occurredAt_desc',
        },
        'tenant-a',
      );

      expect(first.meta).toEqual({ page: 1, limit: 50, total });
      expect(first.data).toHaveLength(Math.min(total, 50));
      expect(last.meta.total).toBe(total);
      expect(first.data.map((row) => row.ts)).toEqual(
        [...first.data.map((row) => row.ts)].sort(
          (left, right) => right - left,
        ),
      );
      expect(model.sort).toHaveBeenCalledWith({ ts: -1, _id: -1 });
    },
  );

  it('builds one combined bounded filter and does not severity-sort a paged result', async () => {
    const model = pagedModel([
      {
        id: 'newer-low',
        tenantId: 'tenant-a',
        cameraId: 'camera-a',
        ts: 200,
        type: 'intrusion',
        category: 'security',
        severity: 'low',
        status: 'open',
        payload: {},
      },
      {
        id: 'older-critical',
        tenantId: 'tenant-a',
        cameraId: 'camera-a',
        ts: 100,
        type: 'intrusion',
        category: 'security',
        severity: 'critical',
        status: 'open',
        payload: {},
      },
    ]);
    const service = createService(model);

    const result = await service.list(
      {
        page: 1,
        limit: 50,
        cameraIds: ['camera-a'],
        severity: 'low,critical',
        status: 'open,ack',
        type: 'intrusion',
        category: 'security',
        floorId: 'floor-a',
        zoneId: 'zone-a',
        query: 'front door',
        from: 10,
        to: 300,
        order: 'occurredAt_desc',
      },
      'tenant-a',
    );

    expect(result.data.map((row) => row.id)).toEqual([
      'newer-low',
      'older-critical',
    ]);
    expect(model.countDocuments).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraId: { $in: ['camera-a'] },
        severity: { $in: ['low', 'critical'] },
        status: { $in: ['open', 'ack'] },
        type: 'intrusion',
        category: 'security',
        floorId: 'floor-a',
        zoneId: 'zone-a',
        ts: { $gte: 10, $lte: 300 },
        $and: [expect.objectContaining({ $or: expect.any(Array) })],
      }),
    );
  });
});

function createService(alertModel: ReturnType<typeof pagedModel>) {
  return new AppService(
    alertModel as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
}

function pagedModel(sourceRows: Array<Record<string, any>>) {
  let skip = 0;
  let limit = 50;
  let direction = -1;
  const model = {
    countDocuments: jest.fn(async () => sourceRows.length),
    sort: jest.fn(),
    find: jest.fn(() => {
      const chain = {
        sort: (spec: { ts: number; _id: number }) => {
          direction = spec.ts;
          model.sort(spec);
          return chain;
        },
        skip: (value: number) => {
          skip = value;
          return chain;
        },
        limit: (value: number) => {
          limit = value;
          return chain;
        },
        lean: async () =>
          [...sourceRows]
            .sort((left, right) => direction * (left.ts - right.ts))
            .slice(skip, skip + limit),
      };
      return chain;
    }),
  };
  return model;
}
