import { PerimeterEventSchema } from '../models/perimeter-event.model';
import { AnalyticsQueriesService } from './analytics-queries.service';

type FixtureEvent = {
  tenantId: string;
  perimeterId: string;
  type: 'footfall' | 'perimeter';
  count: number;
  countIn?: number;
  countOut?: number;
  sourceEventId: string;
  ts: number;
  tsDate: Date;
};

function matches(row: Record<string, unknown>, filter: Record<string, unknown>): boolean {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === '$or') {
      if (!Array.isArray(expected)) return false;
      return expected.some((branch) =>
        typeof branch === 'object' && branch !== null && !Array.isArray(branch)
          ? matches(row, branch as Record<string, unknown>)
          : false,
      );
    }
    const actual = row[key];
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      const condition = expected as Record<string, unknown>;
      const values = condition.$in;
      if (Array.isArray(values) && !values.includes(actual)) return false;
      const comparable = (value: unknown): number | string | undefined =>
        value instanceof Date
          ? value.getTime()
          : typeof value === 'number' || typeof value === 'string'
            ? value
            : undefined;
      const actualValue = comparable(actual);
      const lowerBound = comparable(condition.$gte);
      const upperBound = comparable(condition.$lte);
      if (lowerBound !== undefined && (actualValue === undefined || actualValue < lowerBound))
        return false;
      if (upperBound !== undefined && (actualValue === undefined || actualValue > upperBound))
        return false;
      if (typeof condition.$exists === 'boolean' && key in row !== condition.$exists) return false;
      return true;
    }
    if (actual !== expected) return false;
    return true;
  });
}

function buildService(perimeters: Record<string, unknown>[], events: FixtureEvent[]) {
  const perimeterModel = {
    find: jest.fn((filter: Record<string, unknown>) => {
      const rows = perimeters.filter((row) => matches(row, filter));
      const query = {
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(rows),
      };
      return query;
    }),
  };
  const agentModel = {
    find: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        { id: 'floor-a', name: 'Ground Floor' },
        { id: 'floor-b', name: 'Upper Floor' },
      ]),
    })),
  };
  const eventModel = {
    aggregate: jest.fn(async (pipeline: Record<string, unknown>[]) => {
      const filter =
        (pipeline.find((stage) => '$match' in stage)?.$match as
          | Record<string, unknown>
          | undefined) ?? {};
      const rows = events.filter((row) => matches(row, filter));
      const group = pipeline.find((stage) => '$group' in stage)?.$group as
        | (Record<string, unknown> & { _id?: string | Record<string, unknown> })
        | undefined;
      if (!group) return [];

      if (group._id === '$perimeterId' && group.entries && group.exits) {
        const grouped = new Map<
          string,
          {
            _id: string;
            entries: number;
            exits: number;
            entrySamples: number;
            exitSamples: number;
            samples: number;
          }
        >();
        for (const row of rows) {
          const result = grouped.get(row.perimeterId) ?? {
            _id: row.perimeterId,
            entries: 0,
            exits: 0,
            entrySamples: 0,
            exitSamples: 0,
            samples: 0,
          };
          result.entries += row.countIn ?? 0;
          result.exits += row.countOut ?? 0;
          if (row.countIn !== undefined) result.entrySamples += 1;
          if (row.countOut !== undefined) result.exitSamples += 1;
          result.samples += 1;
          grouped.set(row.perimeterId, result);
        }
        return [...grouped.values()];
      }

      if (group._id === '$perimeterId' && group.avgOcc) {
        const grouped = new Map<string, FixtureEvent[]>();
        for (const row of rows)
          grouped.set(row.perimeterId, [...(grouped.get(row.perimeterId) ?? []), row]);
        return [...grouped].map(([id, source]) => ({
          _id: id,
          avgOcc: source.reduce((sum, row) => sum + row.count, 0) / source.length,
          samples: source.length,
        }));
      }

      if (group._id === '$perimeterId' && group.totalIn) {
        const grouped = new Map<string, number>();
        for (const row of rows)
          grouped.set(row.perimeterId, (grouped.get(row.perimeterId) ?? 0) + (row.countIn ?? 0));
        return [...grouped].map(([_id, totalIn]) => ({ _id, totalIn }));
      }

      const groupId = typeof group._id === 'object' && group._id !== null ? group._id : undefined;
      if (groupId?.perimeterId === '$perimeterId' && groupId.hour) {
        const grouped = new Map<
          string,
          { _id: { perimeterId: string; hour: number }; total: number }
        >();
        for (const row of rows) {
          const hour = row.tsDate.getUTCHours();
          const key = `${row.perimeterId}:${hour}`;
          const result = grouped.get(key) ?? {
            _id: { perimeterId: row.perimeterId, hour },
            total: 0,
          };
          result.total += row.countIn ?? 0;
          grouped.set(key, result);
        }
        return [...grouped.values()].sort((a, b) => b.total - a.total);
      }

      if (groupId?.$dayOfWeek || groupId?.$month) return [];
      return [];
    }),
  };
  const service = new AnalyticsQueriesService(
    perimeterModel as never,
    eventModel as never,
    {} as never,
    agentModel as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, perimeterModel, eventModel };
}

describe('Analytics known-event truth', () => {
  const now = Date.now();
  const event = (
    tenantId: string,
    perimeterId: string,
    type: FixtureEvent['type'],
    countIn: number,
    countOut: number,
    ageMs: number,
    sourceEventId: string,
    count = countIn,
  ): FixtureEvent => ({
    tenantId,
    perimeterId,
    type,
    count,
    countIn,
    countOut,
    sourceEventId,
    ts: now - ageMs,
    tsDate: new Date(now - ageMs),
  });

  const rows = [
    {
      id: 'floor-entry-a',
      tenantId: 'tenant-a',
      agentId: 'floor-a',
      cameraId: 'cam-a',
      type: 'footfall',
      is_floor_entry: true,
      label: 'Lift lobby',
    },
    {
      id: 'floor-entry-b',
      tenantId: 'tenant-a',
      agentId: 'floor-b',
      cameraId: 'cam-b',
      type: 'footfall',
      is_floor_entry: true,
      label: 'Upper lift',
    },
    {
      id: 'store-line',
      tenantId: 'tenant-a',
      agentId: 'floor-a',
      cameraId: 'cam-a',
      type: 'footfall',
      is_stall_entry: true,
      zoneName: 'Shoe Store',
      label: 'Shoe Store',
      totalIn: 999,
    },
    {
      id: 'store-area',
      tenantId: 'tenant-a',
      agentId: 'floor-a',
      cameraId: 'cam-a',
      type: 'perimeter',
      is_stall: true,
      zoneName: 'Shoe Store',
      label: 'Shoe Store',
      latestCount: 3,
      lastUpdated: now,
    },
    {
      id: 'passage-line',
      tenantId: 'tenant-a',
      agentId: 'floor-a',
      cameraId: 'cam-a',
      type: 'footfall',
      is_passage: true,
      zoneName: 'Corridor',
      label: 'Main Corridor',
    },
    {
      id: 'lobby-line',
      tenantId: 'tenant-a',
      agentId: 'floor-a',
      cameraId: 'cam-a',
      type: 'footfall',
      zoneName: 'Lobby',
      label: 'Lobby entrance',
    },
    {
      id: 'lobby-area',
      tenantId: 'tenant-a',
      agentId: 'floor-a',
      cameraId: 'cam-a',
      type: 'perimeter',
      zoneName: 'Lobby',
      label: 'Lobby',
      latestCount: 4,
      lastUpdated: now,
    },
  ];

  const events = [
    event('tenant-a', 'floor-entry-a', 'footfall', 4, 1, 2 * 60 * 60 * 1000, 'floor-a-1'),
    event('tenant-a', 'floor-entry-a', 'footfall', 2, 1, 23 * 60 * 60 * 1000, 'floor-a-late'),
    event('tenant-a', 'store-line', 'footfall', 36, 10, 3 * 60 * 60 * 1000, 'store-a-1'),
    event('tenant-a', 'store-area', 'perimeter', 0, 0, 2 * 60 * 60 * 1000, 'store-area-a-1', 3),
    event('tenant-a', 'store-area', 'perimeter', 0, 0, 26 * 60 * 60 * 1000, 'store-area-a-old', 6),
    event('tenant-a', 'passage-line', 'footfall', 9, 4, 60 * 60 * 1000, 'passage-a-1'),
    event('tenant-a', 'lobby-line', 'footfall', 4, 2, 10 * 60 * 1000, 'lobby-a-1'),
    event('tenant-a', 'lobby-area', 'perimeter', 0, 0, 10 * 60 * 1000, 'area-a-1', 4),
    event('tenant-a', 'store-line', 'footfall', 100, 100, 25 * 60 * 60 * 1000, 'store-too-old'),
    event('tenant-a', 'passage-line', 'footfall', 100, 100, -60 * 60 * 1000, 'passage-future'),
    event('tenant-b', 'passage-line', 'footfall', 100, 100, 60 * 60 * 1000, 'other-tenant'),
  ];

  it('uses selected-window occupancy and arrivals and never borrows an entry from another camera', async () => {
    const differentlyScopedRows = rows.map(row => row.id === 'lobby-line' ? { ...row, cameraId: 'cam-b' } : row);
    const { service } = buildService(differentlyScopedRows, events);
    const directory = await service.getDirectory('tenant-a', undefined, undefined, undefined, 'week');
    expect(directory.sampledWindow.to - directory.sampledWindow.from).toBe(168 * 60 * 60 * 1000);
    expect(directory.stores[0]).toMatchObject({ storeEntries: 136, directReading: 3, dwellMinutes: 334 });
    expect(directory.perimeters[0]).toMatchObject({ directReading: 4, dwellMinutes: null });
  });

  it('reconciles floor, store, passage, dwell and ranking outputs from timestamped events', async () => {
    const { service, eventModel } = buildService(rows, events);

    const floorTraffic = await service.getFloorTraffic('tenant-a');
    expect(floorTraffic).toMatchObject({
      metric: 'sampled_floor_entry_crossings',
      data: [{ agentId: 'floor-a', name: 'Ground Floor', entries: 6, exits: 2, unit: 'crossings' }],
    });
    expect(floorTraffic.data).toHaveLength(1);
    expect(floorTraffic.sampledWindow.basis).toBe('rolling_24h_event_time');

    const directory = await service.getDirectory('tenant-a');
    expect(directory.stores[0]).toMatchObject({
      storeEntries: 36,
      directReading: 3,
      dwellMinutes: 120,
    });
    expect(directory.passages[0]).toMatchObject({ entries: 9, exits: 4, entriesPerHour: 0.4 });
    expect(directory.perimeters[0]).toMatchObject({ directReading: 4, dwellMinutes: 1440 });
    expect(directory.crossingTotals).toMatchObject({
      status: 'unavailable',
      source: 'operator_facts_required',
    });

    const leaderboards = await service.getLeaderboards('tenant-a');
    expect(leaderboards.topStores[0]).toEqual({ name: 'Shoe Store', value: 36, unit: 'crossings' });
    expect(leaderboards.topPassages[0]).toEqual({
      name: 'Main Corridor',
      value: 9,
      unit: 'crossings',
    });
    expect(leaderboards.topDwell[0]).toEqual({ name: 'Lobby', value: 1440, unit: 'minutes' });

    const hotCold = await service.getHotColdZones('tenant-a');
    expect(hotCold.hot).toMatchObject({ name: 'Main Corridor', traffic: '9' });
    expect(hotCold.cold).toMatchObject({ name: 'Lift lobby', traffic: '6' });

    const monthlyMatches = eventModel.aggregate.mock.calls
      .filter(([pipeline]) =>
        (pipeline as Array<{ $group?: { _id?: { $month?: string } } }>).some(
          (stage) => stage.$group?._id?.$month === '$tsDate',
        ),
      )
      .map(
        ([pipeline]) =>
          (pipeline as Array<{ $match?: Record<string, unknown> }>).find((stage) => stage.$match)
            ?.$match,
      );
    expect(monthlyMatches).toHaveLength(2);
    expect(monthlyMatches).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ts: { $gte: expect.any(Number), $lte: expect.any(Number) } }),
      ]),
    );

    const sampled = eventModel.aggregate.mock.calls
      .map(
        ([pipeline]) =>
          (pipeline as Array<{ $match?: Record<string, unknown> }>).find((stage) => stage.$match)
            ?.$match,
      )
      .filter(Boolean);
    expect(sampled).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tenantId: 'tenant-a',
          type: 'footfall',
          perimeterId: { $in: expect.arrayContaining(['store-line', 'passage-line']) },
          ts: { $gte: expect.any(Number), $lte: expect.any(Number) },
        }),
      ]),
    );
  });

  it('keeps zero, missing and empty-scope readings distinct', async () => {
    const zeroEvent = event(
      'tenant-a',
      'store-line',
      'footfall',
      0,
      0,
      5 * 60 * 1000,
      'store-zero',
    );
    const service = buildService(rows, [zeroEvent]).service;
    const directory = await service.getDirectory('tenant-a');
    expect(directory.stores[0].storeEntries).toBe(0);
    expect(directory.stores[0].directReading).toBe(3);
    expect(directory.passages[0].entries).toBeNull();

    const noScope = buildService(rows, [zeroEvent]);
    await expect(noScope.service.getFloorTraffic('tenant-a', [])).resolves.toMatchObject({
      data: [],
    });
    expect(noScope.eventModel.aggregate).not.toHaveBeenCalled();
  });

  it('does not borrow a same-named store reading from another floor', async () => {
    const upperFloorStore = {
      id: 'upper-shoe-store-line',
      tenantId: 'tenant-a',
      agentId: 'floor-b',
      cameraId: 'cam-b',
      type: 'footfall',
      is_stall_entry: true,
      zoneName: 'Shoe Store',
      label: 'Shoe Store',
    };
    const { service } = buildService(
      [...rows, upperFloorStore],
      [
        ...events,
        event(
          'tenant-a',
          'upper-shoe-store-line',
          'footfall',
          12,
          0,
          10 * 60 * 1000,
          'upper-store-a',
        ),
      ],
    );

    const directory = await service.getDirectory('tenant-a');
    expect(directory.stores.find((store) => store.id === upperFloorStore.id)).toMatchObject({
      floor: 'Upper Floor',
      storeEntries: 12,
      directReading: null,
      dwellMinutes: null,
    });
  });

  it('declares tenant and perimeter scoped idempotency for source events', () => {
    expect(
      PerimeterEventSchema.indexes().some(
        ([fields, options]) =>
          (fields as Record<string, number>).tenantId === 1 &&
          (fields as Record<string, number>).perimeterId === 1 &&
          (fields as Record<string, number>).sourceEventId === 1 &&
          (options as Record<string, unknown>).unique === true &&
          (options as Record<string, unknown>).sparse === true,
      ),
    ).toBe(true);
  });
});
