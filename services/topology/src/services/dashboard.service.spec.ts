/* eslint-disable @typescript-eslint/no-explicit-any */
import { firstValueFrom, ReplaySubject, take } from 'rxjs';
import { DashboardService } from './dashboard.service';
import { OccupancyService } from './occupancy.service';

type RollupDoc = {
  tenantId: string;
  cameraId: string;
  floorId: string;
  zoneId?: string;
  zoneName?: string;
  peopleCount: number;
  bucketMs: number;
  bucketTs: number;
  sampleTs: number;
  tsDate?: Date;
};

function clone<T>(value: T): T {
  return structuredClone(value);
}

function mockLeanQuery<T>(resolver: () => T) {
  return {
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockImplementation(async () => resolver()),
  };
}

function createSortedLeanQuery<T extends Array<Record<string, any>>>(resolver: () => T) {
  const state: { sortSpec?: Record<string, 1 | -1> } = {};
  const query = {
    sort: jest.fn().mockImplementation((sortSpec: Record<string, 1 | -1>) => {
      state.sortSpec = sortSpec;
      return query;
    }),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockImplementation(async () => {
      const rows = [...resolver()];
      const entries = Object.entries(state.sortSpec ?? {});
      if (entries.length > 0) {
        rows.sort((left, right) => {
          for (const [field, direction] of entries) {
            const leftValue = left[field];
            const rightValue = right[field];
            if (leftValue === rightValue) {
              continue;
            }
            return leftValue < rightValue ? -direction : direction;
          }
          return 0;
        });
      }
      return clone(rows) as T;
    }),
  };

  return query;
}

function matchesQuery(row: Record<string, any>, query: Record<string, any> = {}) {
  return Object.entries(query).every(([key, expected]) => {
    if (
      expected &&
      typeof expected === 'object' &&
      '$in' in expected &&
      Array.isArray(expected.$in)
    ) {
      return expected.$in.includes(row[key]);
    }
    if (expected && typeof expected === 'object' && '$gte' in expected) {
      return Number(row[key] ?? 0) >= Number(expected.$gte);
    }
    return row[key] === expected;
  });
}

function createIntegrationFixture() {
  const data = {
    cameras: [] as Array<Record<string, any>>,
    liveStates: [] as Array<Record<string, any>>,
    rollups: [] as RollupDoc[],
  };

  const cameraModel: any = {
    find: jest
      .fn()
      .mockImplementation((query: Record<string, any> = {}) =>
        mockLeanQuery(() => clone(data.cameras.filter((row) => matchesQuery(row, query)))),
      ),
  };
  const liveStateModel: any = {
    find: jest
      .fn()
      .mockImplementation((query: Record<string, any> = {}) =>
        mockLeanQuery(() => clone(data.liveStates.filter((row) => matchesQuery(row, query)))),
      ),
  };
  const occupancyCameraRollupModel: any = {
    bulkWrite: jest.fn().mockImplementation(async (operations: any[]) => {
      const writeErrors: Array<{ code: number; index: number }> = [];
      operations.forEach((operation, index) => {
        const updateOne = operation.updateOne;
        const filter = updateOne.filter;
        const nextDoc = {
          ...updateOne.update.$setOnInsert,
          ...updateOne.update.$set,
        } as RollupDoc;
        const existingIndex = data.rollups.findIndex(
          (entry) =>
            entry.tenantId === filter.tenantId &&
            entry.cameraId === filter.cameraId &&
            entry.bucketMs === filter.bucketMs &&
            entry.bucketTs === filter.bucketTs,
        );

        if (existingIndex >= 0) {
          if ((data.rollups[existingIndex]?.sampleTs ?? 0) > nextDoc.sampleTs) {
            writeErrors.push({ code: 11000, index });
            return;
          }
          data.rollups[existingIndex] = {
            ...data.rollups[existingIndex],
            ...nextDoc,
          };
          return;
        }

        data.rollups.push(nextDoc);
      });

      if (writeErrors.length > 0) {
        throw { writeErrors };
      }

      return { acknowledged: true };
    }),
    find: jest
      .fn()
      .mockImplementation((query: Record<string, any> = {}) =>
        createSortedLeanQuery(() => data.rollups.filter((row) => matchesQuery(row, query))),
      ),
  };
  const zoneModel: any = {
    find: jest.fn().mockImplementation(() => mockLeanQuery(() => [])),
  };
  const occupancyEventModel: any = {
    insertMany: jest.fn().mockResolvedValue(undefined),
  };
  const agentModel: any = {
    find: jest.fn().mockImplementation(() => mockLeanQuery(() => [])),
  };
  const realtimeWs: any = {
    broadcast: jest.fn(),
  };

  const occupancyService = new OccupancyService(
    cameraModel,
    zoneModel,
    occupancyEventModel,
    occupancyCameraRollupModel,
    agentModel,
    liveStateModel,
    realtimeWs,
  );
  const dashboardService = new DashboardService(
    cameraModel,
    liveStateModel,
    occupancyCameraRollupModel,
    occupancyService,
  );

  return {
    data,
    occupancyService,
    dashboardService,
    occupancyCameraRollupModel,
  };
}

function emitOccupancy(service: OccupancyService, meta: Record<string, unknown>) {
  (service as any).handleStreamEntry([
    'meta',
    JSON.stringify({
      kind: 'occupancy',
      ...meta,
    }),
  ]);
}

async function flush(service: OccupancyService) {
  await (service as any).flushPendingStates('test');
}

describe('DashboardService snapshot and history contracts', () => {
  const envKeys = [
    'CAMERA_ONLINE_THRESHOLD_MS',
    'DASHBOARD_CACHE_TTL_MS',
    'DASHBOARD_HISTORY_CACHE_TTL_MS',
    'DASHBOARD_HISTORY_MAX_ROLLUPS',
    'DASHBOARD_COUNT_STREAM_RUNTIME_AS_ONLINE',
    'TENANT_WORKSPACE_CATALOG_JSON',
  ] as const;
  const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]])) as Record<
    string,
    string | undefined
  >;

  afterEach(() => {
    envKeys.forEach((key) => {
      const value = originalEnv[key];
      if (value === undefined) {
        delete process.env[key];
        return;
      }
      process.env[key] = value;
    });
    jest.restoreAllMocks();
  });

  it('decorates snapshots with the tenant workspace display name', async () => {
    process.env.TENANT_WORKSPACE_CATALOG_JSON = JSON.stringify({
      'veyviz-prod-b': {
        displayName: 'Veyviz Production B',
        siteName: 'Veyviz Production B Site',
      },
    });
    const { dashboardService } = createIntegrationFixture();

    const snapshot = await dashboardService.getSnapshot('veyviz-prod-b');

    expect(snapshot.mallName).toBe('Veyviz Production B');
    expect(snapshot.workspaceName).toBe('Veyviz Production B');
  });

  it('does not count cameras as online from active stream runtime by default when live state is stale', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            id: 'full_screen_cinemas_ground-Gate-cam-01',
            tenantId: 'demo',
            agentId: 'full_screen_cinemas_ground',
            cameraId: 'Gate-cam-01',
            siteId: 'full_screen_cinemas',
            name: 'Gate Cam 01',
            rtspUrl: 'rtsp://example/stream',
            streamRuntime: {
              sdRunning: true,
              aiHdRunning: true,
              viewerHdRunning: false,
            },
          },
        ]),
      ),
    };

    const liveStateModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            tenantId: 'demo',
            cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
            status: 'online',
            updatedAt: 10_000,
          },
        ]),
      ),
    };

    const occupancyCameraRollupModel: any = {};
    const occupancyService: any = {
      getSnapshot: jest.fn().mockReturnValue({
        peopleCount: 0,
        camerasOnline: 0,
        camerasTotal: 0,
        floors: [
          {
            floorId: 'full_screen_cinemas_ground',
            name: 'Ground Floor',
            peopleCount: 0,
            camerasLive: 0,
            camerasTotal: 0,
            zones: [
              {
                zoneId: 'entrance',
                name: 'Entrance',
                peopleCount: 0,
                cameras: [
                  {
                    cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
                    name: 'Gate Cam 01',
                    peopleCount: 0,
                  },
                ],
              },
            ],
          },
        ],
      }),
    };

    const service = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const snapshot = await service.getSnapshot('demo');

    expect(snapshot.camerasOnline).toBe(0);
    expect(snapshot.camerasTotal).toBe(1);
    expect(snapshot.floors[0]?.camerasLive).toBe(0);
  });

  it('does not count cameras as online from registry health alone', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            id: 'full_screen_cinemas_ground-Gate-cam-01',
            tenantId: 'demo',
            agentId: 'full_screen_cinemas_ground',
            cameraId: 'Gate-cam-01',
            siteId: 'full_screen_cinemas',
            name: 'Gate Cam 01',
            health: { status: 'healthy', lastStreamUp: 10_000 },
          },
        ]),
      ),
    };
    const liveStateModel: any = {
      find: jest.fn().mockReturnValue(mockLeanQuery(() => [])),
    };
    const occupancyCameraRollupModel: any = {};
    const occupancyService: any = {
      getSnapshot: jest.fn().mockReturnValue({
        peopleCount: 0,
        camerasOnline: 0,
        camerasTotal: 0,
        floors: [
          {
            floorId: 'full_screen_cinemas_ground',
            name: 'Ground Floor',
            peopleCount: 0,
            camerasLive: 0,
            camerasTotal: 0,
            zones: [
              {
                zoneId: 'entrance',
                name: 'Entrance',
                peopleCount: 0,
                cameras: [
                  {
                    cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
                    name: 'Gate Cam 01',
                    peopleCount: 0,
                  },
                ],
              },
            ],
          },
        ],
      }),
    };

    const service = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const snapshot = await service.getSnapshot('demo');

    expect(snapshot.camerasOnline).toBe(0);
    expect(snapshot.camerasTotal).toBe(1);
    expect(snapshot.floors[0]?.camerasLive).toBe(0);
  });

  it('can explicitly count active stream runtime as online when configured', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    process.env.DASHBOARD_COUNT_STREAM_RUNTIME_AS_ONLINE = 'true';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            id: 'full_screen_cinemas_ground-Gate-cam-01',
            tenantId: 'demo',
            agentId: 'full_screen_cinemas_ground',
            cameraId: 'Gate-cam-01',
            siteId: 'full_screen_cinemas',
            name: 'Gate Cam 01',
            streamRuntime: {
              sdRunning: true,
              aiHdRunning: false,
              viewerHdRunning: false,
            },
          },
        ]),
      ),
    };
    const liveStateModel: any = {
      find: jest.fn().mockReturnValue(mockLeanQuery(() => [])),
    };
    const occupancyCameraRollupModel: any = {};
    const occupancyService: any = {
      getSnapshot: jest.fn().mockReturnValue({
        peopleCount: 0,
        camerasOnline: 0,
        camerasTotal: 0,
        floors: [
          {
            floorId: 'full_screen_cinemas_ground',
            name: 'Ground Floor',
            peopleCount: 0,
            camerasLive: 0,
            camerasTotal: 0,
            zones: [
              {
                zoneId: 'entrance',
                name: 'Entrance',
                peopleCount: 0,
                cameras: [
                  {
                    cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
                    name: 'Gate Cam 01',
                    peopleCount: 0,
                  },
                ],
              },
            ],
          },
        ],
      }),
    };

    const service = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const snapshot = await service.getSnapshot('demo');

    expect(snapshot.camerasOnline).toBe(1);
    expect(snapshot.camerasTotal).toBe(1);
    expect(snapshot.floors[0]?.camerasLive).toBe(1);
  });

  it('counts cameras as online when live state is fresh', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            id: 'full_screen_cinemas_ground-Gate-cam-01',
            tenantId: 'demo',
            agentId: 'full_screen_cinemas_ground',
            cameraId: 'Gate-cam-01',
            siteId: 'full_screen_cinemas',
            name: 'Gate Cam 01',
            rtspUrl: 'rtsp://example/stream',
            streamRuntime: {
              sdRunning: false,
              aiHdRunning: false,
              viewerHdRunning: false,
            },
          },
        ]),
      ),
    };

    const liveStateModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            tenantId: 'demo',
            cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
            status: 'online',
            updatedAt: 19_000,
          },
        ]),
      ),
    };

    const occupancyCameraRollupModel: any = {};
    const occupancyService: any = {
      getSnapshot: jest.fn().mockReturnValue({
        peopleCount: 0,
        camerasOnline: 0,
        camerasTotal: 0,
        floors: [
          {
            floorId: 'full_screen_cinemas_ground',
            name: 'Ground Floor',
            peopleCount: 0,
            camerasLive: 0,
            camerasTotal: 0,
            zones: [
              {
                zoneId: 'entrance',
                name: 'Entrance',
                peopleCount: 0,
                cameras: [
                  {
                    cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
                    name: 'Gate Cam 01',
                    peopleCount: 0,
                  },
                ],
              },
            ],
          },
        ],
      }),
    };

    const service = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const snapshot = await service.getSnapshot('demo');

    expect(snapshot.camerasOnline).toBe(1);
    expect(snapshot.camerasTotal).toBe(1);
    expect(snapshot.floors[0]?.camerasLive).toBe(1);
  });

  it('keeps DashboardService.snapshotStream compatible with occupancy snapshot$', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const snapshot$ = new ReplaySubject<any>(1);
    snapshot$.next({
      ts: 1_000,
      mallName: 'Veyviz Mall',
      mallCapacity: 100,
      peopleCount: 7,
      camerasOnline: 1,
      camerasTotal: 1,
      floors: [
        {
          floorId: 'floor-1',
          name: 'Ground Floor',
          peopleCount: 7,
          camerasLive: 1,
          camerasTotal: 1,
          zones: [
            {
              zoneId: 'zone-a',
              name: 'Entrance',
              peopleCount: 7,
              cameras: [
                {
                  cameraId: 'cam-1',
                  name: 'Camera 1',
                  peopleCount: 7,
                },
              ],
            },
          ],
        },
      ],
      hourSeries: [],
    });

    const occupancyService: any = {
      getSnapshotStream: jest.fn().mockReturnValue(snapshot$.asObservable()),
    };
    const cameraModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            id: 'cam-1',
            tenantId: 'demo',
            agentId: 'floor-1',
            cameraId: 'cam-1',
            name: 'Camera 1',
          },
        ]),
      ),
    };
    const liveStateModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            tenantId: 'demo',
            cameraId: 'cam-1',
            status: 'online',
            updatedAt: 19_500,
          },
        ]),
      ),
    };
    const occupancyCameraRollupModel: any = {};

    const service = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const event = await firstValueFrom(service.snapshotStream('demo').pipe(take(1)));

    expect(event).toEqual({
      data: expect.objectContaining({
        peopleCount: 7,
        camerasOnline: 1,
        camerasTotal: 1,
      }),
    });
  });

  it('keeps the snapshot API behavior compatible for the current dashboard', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            id: 'full_screen_cinemas_ground-Gate-cam-01',
            tenantId: 'demo',
            agentId: 'full_screen_cinemas_ground',
            cameraId: 'Gate-cam-01',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const liveStateModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            tenantId: 'demo',
            cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
            status: 'online',
            updatedAt: 19_000,
          },
        ]),
      ),
    };
    const occupancyCameraRollupModel: any = {};
    const occupancyService: any = {
      getSnapshot: jest.fn().mockReturnValue({
        ts: 20_000,
        mallName: 'Veyviz Mall',
        mallCapacity: 100,
        peopleCount: 7,
        camerasOnline: 1,
        camerasTotal: 1,
        floors: [
          {
            floorId: 'full_screen_cinemas_ground',
            name: 'Ground Floor',
            peopleCount: 7,
            camerasLive: 1,
            camerasTotal: 1,
            zones: [
              {
                zoneId: 'entrance',
                name: 'Entrance',
                peopleCount: 7,
                cameras: [
                  {
                    cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
                    name: 'Gate Cam 01',
                    peopleCount: 7,
                  },
                ],
              },
            ],
          },
        ],
        hourSeries: [{ ts: 20_000, value: 7 }],
      }),
    };
    const dashboardService = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const snapshot = await dashboardService.getSnapshot('demo');

    expect(snapshot).toEqual(
      expect.objectContaining({
        peopleCount: 7,
        camerasOnline: 1,
        camerasTotal: 1,
        hourSeries: [{ ts: 20_000, value: 7 }],
        floors: expect.any(Array),
      }),
    );
    expect(snapshot.floors[0]).toEqual(
      expect.objectContaining({
        floorId: 'full_screen_cinemas_ground',
        camerasLive: 1,
        camerasTotal: 1,
        peopleCount: 7,
      }),
    );
  });

  it('returns an empty dashboard snapshot when the resolved scope has no cameras', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            id: 'full_screen_cinemas_ground-Gate-cam-01',
            tenantId: 'demo',
            agentId: 'full_screen_cinemas_ground',
            cameraId: 'Gate-cam-01',
            siteId: 'full_screen_cinemas',
            name: 'Gate Cam 01',
          },
        ]),
      ),
    };
    const liveStateModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            tenantId: 'demo',
            cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
            status: 'online',
            updatedAt: 19_000,
          },
        ]),
      ),
    };
    const occupancyCameraRollupModel: any = {};
    const occupancyService: any = {
      getSnapshot: jest.fn().mockReturnValue({
        ts: 20_000,
        mallName: 'Veyviz Mall',
        mallCapacity: 100,
        peopleCount: 7,
        camerasOnline: 1,
        camerasTotal: 1,
        floors: [
          {
            floorId: 'full_screen_cinemas_ground',
            name: 'Ground Floor',
            peopleCount: 7,
            camerasLive: 1,
            camerasTotal: 1,
            zones: [
              {
                zoneId: 'entrance',
                name: 'Entrance',
                peopleCount: 7,
                cameras: [
                  {
                    cameraId: 'full_screen_cinemas_ground-Gate-cam-01',
                    name: 'Gate Cam 01',
                    peopleCount: 7,
                  },
                ],
              },
            ],
          },
        ],
        hourSeries: [{ ts: 20_000, value: 7 }],
      }),
    };
    const service = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const snapshot = await service.getSnapshot('demo', new Set());

    expect(snapshot).toEqual(
      expect.objectContaining({
        peopleCount: 0,
        camerasOnline: 0,
        camerasTotal: 0,
        floors: [],
      }),
    );
  });

  it('includes registry camera identity in dashboard snapshots before occupancy events arrive', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel: any = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery(() => [
          {
            id: 'uat_a_cam_01_online',
            tenantId: 'demo',
            agentId: 'uat_a_floor_01',
            cameraId: 'cam_01_online',
            siteId: 'uat-a-site-01',
            zoneId: 'uat_a_zone_01',
            floorLabel: 'UAT Floor 01',
            zoneLabel: 'UAT Zone 01',
            name: 'UAT Camera 01',
          },
        ]),
      ),
    };
    const liveStateModel: any = {
      find: jest.fn().mockReturnValue(mockLeanQuery(() => [])),
    };
    const occupancyCameraRollupModel: any = {};
    const occupancyService: any = {
      getSnapshot: jest.fn().mockReturnValue({
        ts: 20_000,
        mallName: 'Veyviz Mall',
        mallCapacity: 100,
        peopleCount: 0,
        camerasOnline: 0,
        camerasTotal: 0,
        floors: [],
        hourSeries: [],
      }),
    };
    const service = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const snapshot = await service.getSnapshot('demo');

    expect(snapshot.camerasTotal).toBe(1);
    expect(snapshot.floors[0]).toEqual(
      expect.objectContaining({
        floorId: 'uat_a_floor_01',
        name: 'UAT Floor 01',
        camerasTotal: 1,
        zones: [
          expect.objectContaining({
            zoneId: 'uat_a_zone_01',
            name: 'UAT Zone 01',
            cameras: [
              expect.objectContaining({
                cameraId: 'uat_a_cam_01_online',
                name: 'UAT Camera 01',
              }),
            ],
          }),
        ],
      }),
    );
  });

  it('builds bounded history from per-second camera rollups instead of raw events', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_CACHE_TTL_MS = '0';

    const cameraModel: any = { find: jest.fn().mockReturnValue(mockLeanQuery(() => [])) };
    const liveStateModel: any = { find: jest.fn().mockReturnValue(mockLeanQuery(() => [])) };
    const occupancyCameraRollupModel: any = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([
          {
            tenantId: 'demo',
            cameraId: 'cam-a',
            floorId: 'floor-1',
            zoneId: 'zone-a',
            peopleCount: 3,
            bucketMs: 1000,
            bucketTs: 1_000,
            sampleTs: 1_050,
          },
          {
            tenantId: 'demo',
            cameraId: 'cam-a',
            floorId: 'floor-1',
            zoneId: 'zone-a',
            peopleCount: 4,
            bucketMs: 1000,
            bucketTs: 1_000,
            sampleTs: 1_090,
          },
          {
            tenantId: 'demo',
            cameraId: 'cam-b',
            floorId: 'floor-1',
            zoneId: 'zone-b',
            peopleCount: 2,
            bucketMs: 1000,
            bucketTs: 2_000,
            sampleTs: 2_020,
          },
        ]),
      }),
    };
    const occupancyService: any = {
      getSnapshot: jest.fn(),
    };

    const service = new DashboardService(
      cameraModel,
      liveStateModel,
      occupancyCameraRollupModel,
      occupancyService,
    );

    const history = await service.getHistory('demo');

    expect(history.cameras['cam-a']).toEqual([{ ts: 1000, value: 4 }]);
    expect(history.cameras['cam-b']).toEqual([{ ts: 2000, value: 2 }]);
    expect(history.mall.at(-1)).toEqual({ ts: 0, value: 6 });
    expect(history.floors['floor-1'].at(-1)).toEqual({ ts: 0, value: 6 });
    expect(history.zones['zone-a']).toEqual([{ ts: 0, value: 4 }]);
    expect(history.zones['zone-b']).toEqual([{ ts: 0, value: 2 }]);
  });

  it('bounds dashboard history scans by camera count and caches the result for fan-out', async () => {
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    process.env.DASHBOARD_HISTORY_CACHE_TTL_MS = '30000';
    process.env.DASHBOARD_HISTORY_MAX_ROLLUPS = '120';
    jest.spyOn(Date, 'now').mockReturnValue(1_000_000);

    const { data, dashboardService, occupancyCameraRollupModel } = createIntegrationFixture();
    data.cameras.push(
      { tenantId: 'demo', id: 'cam-a', agentId: 'floor-1', cameraId: 'cam-a' },
      { tenantId: 'demo', id: 'cam-b', agentId: 'floor-1', cameraId: 'cam-b' },
      { tenantId: 'demo', id: 'cam-c', agentId: 'floor-1', cameraId: 'cam-c' },
    );

    await dashboardService.getHistory('demo');
    await dashboardService.getHistory('demo');

    expect(occupancyCameraRollupModel.find).toHaveBeenCalledTimes(1);
    expect(occupancyCameraRollupModel.find).toHaveBeenCalledWith({
      tenantId: 'demo',
      bucketMs: 1000,
      bucketTs: { $gte: 960_000 },
    });
  });

  it('reads history correctly from rollups flushed in batch by OccupancyService', async () => {
    process.env.DASHBOARD_CACHE_TTL_MS = '0';
    jest.spyOn(Date, 'now').mockReturnValue(3_000);

    const { data, occupancyService, dashboardService, occupancyCameraRollupModel } =
      createIntegrationFixture();
    data.cameras.push(
      {
        id: 'cam-a',
        tenantId: 'demo',
        agentId: 'floor-1',
        cameraId: 'cam-a',
        name: 'Camera A',
      },
      {
        id: 'cam-b',
        tenantId: 'demo',
        agentId: 'floor-1',
        cameraId: 'cam-b',
        name: 'Camera B',
      },
    );

    await (occupancyService as any).refreshRegistry({ publish: false });

    emitOccupancy(occupancyService, {
      tenant_id: 'demo',
      agent_id: 'floor-1',
      camera_id: 'cam-a',
      people_count: 3,
      ts: 1_050,
    });
    emitOccupancy(occupancyService, {
      tenant_id: 'demo',
      agent_id: 'floor-1',
      camera_id: 'cam-a',
      people_count: 4,
      ts: 1_090,
    });
    emitOccupancy(occupancyService, {
      tenant_id: 'demo',
      agent_id: 'floor-1',
      camera_id: 'cam-b',
      people_count: 2,
      ts: 2_020,
    });

    await flush(occupancyService);

    const history = await dashboardService.getHistory('demo');

    expect(occupancyCameraRollupModel.bulkWrite).toHaveBeenCalledTimes(1);
    expect(history.cameras['cam-a']).toEqual([{ ts: 1000, value: 4 }]);
    expect(history.cameras['cam-b']).toEqual([{ ts: 2000, value: 2 }]);
    expect(history.mall.at(-1)).toEqual({ ts: 0, value: 6 });
    expect(history.floors['floor-1'].at(-1)).toEqual({ ts: 0, value: 6 });
  });
});
