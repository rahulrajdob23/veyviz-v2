/* eslint-disable @typescript-eslint/no-explicit-any */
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

function mockLeanQuery<T>(resolver: () => T) {
  return {
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockImplementation(async () => resolver()),
  };
}

function mockSortedLeanQuery<T>(resolver: () => T) {
  return {
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockImplementation(async () => resolver()),
  };
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function createService(
  options: {
    cameras?: Array<Record<string, unknown>>;
    zones?: Array<Record<string, unknown>>;
    agents?: Array<Record<string, unknown>>;
    liveStates?: Array<Record<string, unknown>>;
    rollups?: RollupDoc[];
    bulkWriteImpl?: (operations: any[]) => Promise<unknown>;
  } = {},
) {
  const data = {
    cameras: clone(options.cameras ?? []),
    zones: clone(options.zones ?? []),
    agents: clone(options.agents ?? []),
    liveStates: clone(options.liveStates ?? []),
    rollups: clone(options.rollups ?? []),
  };

  const cameraModel: any = {
    find: jest.fn().mockImplementation(() => mockLeanQuery(() => clone(data.cameras))),
  };
  const zoneModel: any = {
    find: jest.fn().mockImplementation(() => mockLeanQuery(() => clone(data.zones))),
  };
  const agentModel: any = {
    find: jest.fn().mockImplementation(() => mockLeanQuery(() => clone(data.agents))),
  };
  const liveStateModel: any = {
    find: jest.fn().mockImplementation(() => mockLeanQuery(() => clone(data.liveStates))),
  };
  const occupancyEventModel: any = {
    insertMany: jest.fn().mockResolvedValue(undefined),
  };
  const occupancyCameraRollupModel: any = {
    bulkWrite: jest.fn().mockImplementation(async (operations: any[]) => {
      if (options.bulkWriteImpl) {
        return options.bulkWriteImpl(operations);
      }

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
    find: jest.fn().mockImplementation(() => mockSortedLeanQuery(() => clone(data.rollups))),
  };
  const realtimeWs: any = {
    broadcast: jest.fn(),
  };

  const service = new OccupancyService(
    cameraModel,
    zoneModel,
    occupancyEventModel,
    occupancyCameraRollupModel,
    agentModel,
    liveStateModel,
    realtimeWs,
  );

  return {
    service,
    data,
    realtimeWs,
    occupancyCameraRollupModel,
  };
}

async function refreshRegistry(service: OccupancyService) {
  await (service as any).refreshRegistry({ publish: false });
}

async function flush(service: OccupancyService, reason = 'test') {
  await (service as any).flushPendingStates(reason);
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

describe('OccupancyService hardening', () => {
  const envKeys = [
    'CAMERA_ONLINE_THRESHOLD_MS',
    'OCCUPANCY_BOOTSTRAP_HISTORY_WINDOW_MS',
    'OCCUPANCY_FLUSH_INTERVAL_MS',
    'OCCUPANCY_ROLLUP_FLUSH_BATCH_SIZE',
    'OCCUPANCY_MAX_PENDING_CAMERAS',
    'OCCUPANCY_OVERWRITE_OLDER_PENDING_BY_TS',
    'OCCUPANCY_METRICS_ENABLED',
    'DASHBOARD_COUNT_STREAM_RUNTIME_AS_ONLINE',
    'TENANT_WORKSPACE_CATALOG_JSON',
  ] as const;
  const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]])) as Record<
    string,
    string | undefined
  >;

  const demoCamera = {
    tenantId: 'demo',
    id: 'agent-1-cam-1',
    agentId: 'agent-1',
    cameraId: 'cam-1',
    zoneId: 'zone-a',
    zoneLabel: 'Entrance',
    floorLabel: 'Ground Floor',
    name: 'Entrance Cam',
  };

  it('uses tenant workspace display name for the tenant snapshot title', () => {
    process.env.TENANT_WORKSPACE_CATALOG_JSON = JSON.stringify({
      'veyviz-prod-b': {
        displayName: 'Veyviz Production B',
        siteName: 'Veyviz Production B Site',
      },
    });
    const { service } = createService();

    const snapshot = service.getSnapshot('veyviz-prod-b');

    expect(snapshot.mallName).toBe('Veyviz Production B');
    expect(snapshot.workspaceName).toBe('Veyviz Production B');
  });

  it('rejects occupancy snapshots without tenant context', () => {
    const { service } = createService();

    expect(() => service.getSnapshot('')).toThrow('tenantId is required');
    expect(() => service.getSnapshotStream('')).toThrow('tenantId is required');
  });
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

  it('buffers canonical camera_id updates until flush and preserves websocket compatibility', async () => {
    const { service, realtimeWs } = createService({
      cameras: [demoCamera],
    });

    await refreshRegistry(service);

    const streamCounts: number[] = [];
    const internalCounts: number[] = [];
    const streamSub = service
      .getSnapshotStream('demo')
      .subscribe((snapshot) => streamCounts.push(snapshot.peopleCount));
    const internalSub = (service as any)
      .getTenantState('demo')
      .snapshot$.subscribe((snapshot: any) => internalCounts.push(snapshot.peopleCount));

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 5,
      ts: 1_000,
    });

    expect(service.getSnapshot('demo').peopleCount).toBe(0);
    expect(realtimeWs.broadcast).not.toHaveBeenCalled();

    await flush(service);

    expect(service.getSnapshot('demo').peopleCount).toBe(5);
    expect(streamCounts).toEqual([0, 5]);
    expect(internalCounts).toEqual([0, 5]);
    expect(realtimeWs.broadcast).toHaveBeenCalledTimes(1);
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      {
        kind: 'occupancy',
        snapshot: expect.objectContaining({
          peopleCount: 5,
          camerasTotal: 1,
          floors: expect.any(Array),
        }),
      },
      'demo',
    );

    streamSub.unsubscribe();
    internalSub.unsubscribe();
  });

  it('keeps registered camera zone counts when vendors send zones_now as a display label', async () => {
    const { service, occupancyCameraRollupModel } = createService({
      cameras: [demoCamera],
      zones: [
        {
          tenantId: 'demo',
          id: 'zone-a',
          floorId: 'agent-1',
          name: 'Entrance',
        },
      ],
    });

    await refreshRegistry(service);
    await (service as any).refreshZones({ publish: false });

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 7,
      zones_now: 'Entrance lobby',
      ts: 2_000,
    });

    await flush(service);

    const snapshot = service.getSnapshot('demo');
    expect(snapshot.peopleCount).toBe(7);
    expect(snapshot.floors[0]?.peopleCount).toBe(7);
    expect(snapshot.floors[0]?.zones[0]).toEqual(
      expect.objectContaining({
        zoneId: 'zone-a',
        peopleCount: 7,
        cameras: [
          expect.objectContaining({
            cameraId: 'agent-1-cam-1',
            peopleCount: 7,
          }),
        ],
      }),
    );
    expect(occupancyCameraRollupModel.bulkWrite.mock.calls[0][0][0].updateOne.update.$set).toEqual(
      expect.objectContaining({
        zoneId: 'zone-a',
        zoneName: 'Entrance lobby',
        peopleCount: 7,
      }),
    );
  });

  it('falls back to the registered camera zone when a vendor sends a label-like zone_id', async () => {
    const { service } = createService({
      cameras: [demoCamera],
      zones: [
        {
          tenantId: 'demo',
          id: 'zone-a',
          floorId: 'agent-1',
          name: 'Entrance',
        },
      ],
    });

    await refreshRegistry(service);
    await (service as any).refreshZones({ publish: false });

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      zone_id: 'Entrance lobby',
      people_count: 4,
      ts: 3_000,
    });

    await flush(service);

    const snapshot = service.getSnapshot('demo');
    expect(snapshot.peopleCount).toBe(4);
    expect(snapshot.floors[0]?.zones[0]?.zoneId).toBe('zone-a');
    expect(snapshot.floors[0]?.zones[0]?.peopleCount).toBe(4);
    expect(snapshot.floors[0]?.zones[0]?.cameras[0]).toEqual(
      expect.objectContaining({
        cameraId: 'agent-1-cam-1',
        peopleCount: 4,
      }),
    );
  });

  it('rejects Redis occupancy events without explicit tenant even when the camera key is unique', async () => {
    const { service, realtimeWs, occupancyCameraRollupModel } = createService({
      cameras: [demoCamera],
    });

    await refreshRegistry(service);

    emitOccupancy(service, {
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 5,
      ts: 1_000,
    });

    await flush(service);

    expect(service.getSnapshot('demo').peopleCount).toBe(0);
    expect((service as any).pendingCameraStates.size).toBe(0);
    expect(realtimeWs.broadcast).not.toHaveBeenCalled();
    expect(occupancyCameraRollupModel.bulkWrite).not.toHaveBeenCalled();
  });

  it.each([
    ['cam_index', 'cam-1'],
    ['cam_id', 'cam-1'],
  ])('accepts legacy %s aliases', async (aliasKey, aliasValue) => {
    const { service } = createService({
      cameras: [demoCamera],
    });

    await refreshRegistry(service);

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      [aliasKey]: aliasValue,
      people_count: 4,
      ts: 2_000,
    });

    await flush(service);

    expect(service.getSnapshot('demo').peopleCount).toBe(4);
  });

  it('skips ambiguous shared external camera keys without an explicit tenant to avoid leakage', async () => {
    const { service, realtimeWs, occupancyCameraRollupModel } = createService({
      cameras: [
        {
          tenantId: 'demo',
          id: 'demo-agent-1-cam-1',
          agentId: 'agent-1',
          cameraId: 'cam-1',
          floorLabel: 'Ground Floor',
          name: 'Demo Entrance Cam',
        },
        {
          tenantId: 'other',
          id: 'other-agent-1-cam-1',
          agentId: 'agent-1',
          cameraId: 'cam-1',
          floorLabel: 'Upper Floor',
          name: 'Other Entrance Cam',
        },
      ],
    });

    await refreshRegistry(service);

    emitOccupancy(service, {
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 4,
      ts: 2_500,
    });

    await flush(service);

    expect(service.getSnapshot('demo').peopleCount).toBe(0);
    expect(service.getSnapshot('other').peopleCount).toBe(0);
    expect((service as any).getTenantState('demo').cameraStates.size).toBe(0);
    expect((service as any).getTenantState('other').cameraStates.size).toBe(0);
    expect((service as any).pendingCameraStates.size).toBe(0);
    expect(realtimeWs.broadcast).not.toHaveBeenCalled();
    expect(occupancyCameraRollupModel.bulkWrite).not.toHaveBeenCalled();
  });

  it.each([
    ['camera_id', 'cam-1'],
    ['cam_id', 'cam-1'],
    ['cam_index', 'cam-1'],
  ])(
    'routes ambiguous shared external %s updates only to the explicit tenant without cross-tenant leakage',
    async (cameraField, cameraValue) => {
      const { service, realtimeWs, occupancyCameraRollupModel } = createService({
        cameras: [
          {
            tenantId: 'demo',
            id: 'demo-agent-1-cam-1',
            agentId: 'agent-1',
            cameraId: 'cam-1',
            floorLabel: 'Ground Floor',
            name: 'Demo Entrance Cam',
          },
          {
            tenantId: 'other',
            id: 'other-agent-1-cam-1',
            agentId: 'agent-1',
            cameraId: 'cam-1',
            floorLabel: 'Upper Floor',
            name: 'Other Entrance Cam',
          },
        ],
      });

      await refreshRegistry(service);

      emitOccupancy(service, {
        tenant_id: 'other',
        agent_id: 'agent-1',
        [cameraField]: cameraValue,
        people_count: 4,
        ts: 2_000,
      });

      await flush(service);

      expect(service.getSnapshot('demo').peopleCount).toBe(0);
      expect(service.getSnapshot('other').peopleCount).toBe(4);
      expect((service as any).getTenantState('demo').cameraStates.has('demo-agent-1-cam-1')).toBe(
        false,
      );
      expect(
        (service as any).getTenantState('other').cameraStates.get('other-agent-1-cam-1'),
      ).toEqual(
        expect.objectContaining({
          cameraId: 'other-agent-1-cam-1',
          floorId: 'agent-1',
          peopleCount: 4,
          updatedAt: 2_000,
        }),
      );
      expect(realtimeWs.broadcast).toHaveBeenCalledTimes(1);
      expect(realtimeWs.broadcast).toHaveBeenCalledWith(
        {
          kind: 'occupancy',
          snapshot: expect.objectContaining({
            peopleCount: 4,
            camerasTotal: 1,
          }),
        },
        'other',
      );
      expect(occupancyCameraRollupModel.bulkWrite).toHaveBeenCalledTimes(1);
      expect(occupancyCameraRollupModel.bulkWrite.mock.calls[0][0]).toEqual([
        expect.objectContaining({
          updateOne: expect.objectContaining({
            filter: expect.objectContaining({
              tenantId: 'other',
              cameraId: 'other-agent-1-cam-1',
            }),
            update: expect.objectContaining({
              $set: expect.objectContaining({
                peopleCount: 4,
                sampleTs: 2_000,
              }),
            }),
          }),
        }),
      ]);
    },
  );

  it('coalesces multiple updates for one camera to the newest pending state', async () => {
    const { service, occupancyCameraRollupModel } = createService({
      cameras: [demoCamera],
    });

    await refreshRegistry(service);

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 2,
      ts: 1_000,
    });
    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 9,
      ts: 1_500,
    });

    await flush(service);

    expect(service.getSnapshot('demo').peopleCount).toBe(9);
    expect(occupancyCameraRollupModel.bulkWrite).toHaveBeenCalledTimes(1);
    expect(occupancyCameraRollupModel.bulkWrite.mock.calls[0][0]).toHaveLength(1);
    expect(occupancyCameraRollupModel.bulkWrite.mock.calls[0][0][0].updateOne.update.$set).toEqual(
      expect.objectContaining({
        peopleCount: 9,
        sampleTs: 1_500,
      }),
    );
  });

  it('does not let older timestamps overwrite newer pending state', async () => {
    const { service, occupancyCameraRollupModel } = createService({
      cameras: [demoCamera],
    });

    await refreshRegistry(service);

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 8,
      ts: 3_000,
    });
    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 1,
      ts: 2_000,
    });

    await flush(service);

    expect(service.getSnapshot('demo').peopleCount).toBe(8);
    expect(occupancyCameraRollupModel.bulkWrite.mock.calls[0][0][0].updateOne.update.$set).toEqual(
      expect.objectContaining({
        peopleCount: 8,
        sampleTs: 3_000,
      }),
    );
  });

  it('treats equal timestamps deterministically with last-write-wins', async () => {
    const { service } = createService({
      cameras: [demoCamera],
    });

    await refreshRegistry(service);

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 3,
      ts: 4_000,
    });
    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 7,
      ts: 4_000,
    });

    await flush(service);

    expect(service.getSnapshot('demo').peopleCount).toBe(7);
  });

  it('rebuilds and publishes once per changed tenant per flush', async () => {
    const { service, realtimeWs } = createService({
      cameras: [
        demoCamera,
        {
          tenantId: 'demo',
          id: 'agent-1-cam-2',
          agentId: 'agent-1',
          cameraId: 'cam-2',
          name: 'Food Court Cam',
        },
        {
          tenantId: 'other',
          id: 'agent-2-cam-1',
          agentId: 'agent-2',
          cameraId: 'cam-1',
          name: 'Other Tenant Cam',
        },
      ],
    });

    await refreshRegistry(service);

    const rebuildSpy = jest.spyOn(service as any, 'rebuildSnapshot');

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 2,
      ts: 1_000,
    });
    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-2',
      people_count: 5,
      ts: 1_200,
    });
    emitOccupancy(service, {
      tenant_id: 'other',
      agent_id: 'agent-2',
      camera_id: 'cam-1',
      people_count: 3,
      ts: 1_400,
    });

    await flush(service);

    expect(rebuildSpy).toHaveBeenCalledTimes(2);
    expect(rebuildSpy.mock.calls.map((call) => call[0]).sort()).toEqual(['demo', 'other']);
    expect(realtimeWs.broadcast).toHaveBeenCalledTimes(2);
    expect(realtimeWs.broadcast.mock.calls.map((call: any[]) => call[1]).sort()).toEqual([
      'demo',
      'other',
    ]);
  });

  it('preserves 1000 distinct cameras in one interval and bulk-writes them in batches', async () => {
    process.env.OCCUPANCY_ROLLUP_FLUSH_BATCH_SIZE = '128';

    const cameras = Array.from({ length: 1_000 }, (_, index) => ({
      tenantId: 'demo',
      id: `agent-1-cam-${index}`,
      agentId: 'agent-1',
      cameraId: `cam-${index}`,
      name: `Camera ${index}`,
    }));
    const { service, occupancyCameraRollupModel } = createService({
      cameras,
    });

    await refreshRegistry(service);

    cameras.forEach((camera, index) => {
      emitOccupancy(service, {
        tenant_id: 'demo',
        agent_id: 'agent-1',
        camera_id: camera.cameraId,
        people_count: 1,
        ts: 10_000 + index,
      });
    });

    await flush(service);

    expect(service.getSnapshot('demo').peopleCount).toBe(1_000);
    expect((service as any).getTenantState('demo').cameraStates.size).toBe(1_000);
    expect(occupancyCameraRollupModel.bulkWrite).toHaveBeenCalledTimes(8);
    expect(
      occupancyCameraRollupModel.bulkWrite.mock.calls.every(
        ([operations]) => operations.length <= 128,
      ),
    ).toBe(true);
  });

  it('does not recreate rebuild or publish noise on unchanged background refreshes', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const { service, realtimeWs } = createService({
      cameras: [demoCamera],
      zones: [
        {
          tenantId: 'demo',
          id: 'zone-a',
          floorId: 'agent-1',
          name: 'Entrance',
          bounds: { x: 0, y: 0, width: 10, height: 10 },
        },
      ],
      agents: [
        {
          tenantId: 'demo',
          id: 'agent-1',
          capacity: 250,
        },
      ],
      liveStates: [
        {
          tenantId: 'demo',
          cameraId: 'agent-1-cam-1',
          status: 'online',
          updatedAt: 19_000,
        },
      ],
    });

    const rebuildSpy = jest.spyOn(service as any, 'rebuildSnapshot');

    await (service as any).refreshRegistry();
    await (service as any).refreshZones();
    await (service as any).refreshAgents();
    await (service as any).refreshLiveStates();

    rebuildSpy.mockClear();
    realtimeWs.broadcast.mockClear();

    await (service as any).refreshRegistry();
    await (service as any).refreshZones();
    await (service as any).refreshAgents();
    await (service as any).refreshLiveStates();

    expect(rebuildSpy).not.toHaveBeenCalled();
    expect(realtimeWs.broadcast).not.toHaveBeenCalled();
  });

  it('keeps published camera counts online from stream runtime only when fallback is enabled', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.DASHBOARD_COUNT_STREAM_RUNTIME_AS_ONLINE = 'true';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const { service, realtimeWs } = createService({
      cameras: [
        {
          ...demoCamera,
          id: 'agent-1-Cam-1',
          cameraId: 'Cam-1',
          streamRuntime: {
            sdRunning: true,
            aiHdRunning: false,
            viewerHdRunning: false,
          },
        },
        {
          tenantId: 'demo',
          id: 'agent-1-cam-2',
          agentId: 'agent-1',
          cameraId: 'cam-2',
          floorLabel: 'Ground Floor',
          name: 'Food Court Cam',
          streamRuntime: {
            sdRunning: false,
            aiHdRunning: false,
            viewerHdRunning: false,
          },
        },
      ],
      liveStates: [
        {
          tenantId: 'demo',
          cameraId: 'agent-1-Cam-1',
          status: 'offline',
          updatedAt: 19_000,
        },
        {
          tenantId: 'demo',
          cameraId: 'agent-1-cam-2',
          status: 'online',
          updatedAt: 10_000,
        },
      ],
    });

    await refreshRegistry(service);
    realtimeWs.broadcast.mockClear();

    await (service as any).refreshLiveStates();

    expect(service.getSnapshot('demo')).toEqual(
      expect.objectContaining({
        camerasOnline: 1,
        camerasTotal: 2,
      }),
    );
    expect(service.getSnapshot('demo').floors[0]).toEqual(
      expect.objectContaining({
        camerasLive: 1,
        camerasTotal: 2,
      }),
    );
    expect(realtimeWs.broadcast).toHaveBeenCalledWith(
      {
        kind: 'occupancy',
        snapshot: expect.objectContaining({
          camerasOnline: 1,
          camerasTotal: 2,
        }),
      },
      'demo',
    );
  });

  it('does not publish stale stream runtime as online by default', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const { service } = createService({
      cameras: [
        {
          ...demoCamera,
          id: 'agent-1-Cam-1',
          cameraId: 'Cam-1',
          streamRuntime: {
            sdRunning: true,
            aiHdRunning: false,
            viewerHdRunning: false,
          },
        },
      ],
      liveStates: [
        {
          tenantId: 'demo',
          cameraId: 'agent-1-Cam-1',
          status: 'offline',
          updatedAt: 19_000,
        },
      ],
    });

    await refreshRegistry(service);
    await (service as any).refreshLiveStates();

    expect(service.getSnapshot('demo')).toEqual(
      expect.objectContaining({
        camerasOnline: 0,
        camerasTotal: 1,
      }),
    );
  });

  it('preloads only a bounded recent rollup window on startup', async () => {
    process.env.OCCUPANCY_BOOTSTRAP_HISTORY_WINDOW_MS = '60000';
    jest.spyOn(Date, 'now').mockReturnValue(120_000);

    const { service, occupancyCameraRollupModel } = createService({
      cameras: [demoCamera],
      rollups: [
        {
          tenantId: 'demo',
          cameraId: 'agent-1-cam-1',
          floorId: 'agent-1',
          zoneId: 'zone-a',
          peopleCount: 2,
          bucketMs: 1000,
          bucketTs: 20_000,
          sampleTs: 20_500,
        },
        {
          tenantId: 'demo',
          cameraId: 'agent-1-cam-1',
          floorId: 'agent-1',
          zoneId: 'zone-a',
          peopleCount: 5,
          bucketMs: 1000,
          bucketTs: 80_000,
          sampleTs: 80_500,
        },
      ],
    });

    await refreshRegistry(service);
    await (service as any).bootstrapHistory();

    expect(occupancyCameraRollupModel.find).toHaveBeenCalledWith({
      bucketMs: 1000,
      bucketTs: { $gte: 60_000 },
    });
    expect(service.getSnapshot('demo').peopleCount).toBe(5);
  });

  it('requeues rollup writes on bulkWrite failure so pending data is not silently lost', async () => {
    const { service } = createService({
      cameras: [demoCamera],
      bulkWriteImpl: async () => {
        throw new Error('mongo unavailable');
      },
    });

    await refreshRegistry(service);

    emitOccupancy(service, {
      tenant_id: 'demo',
      agent_id: 'agent-1',
      camera_id: 'cam-1',
      people_count: 6,
      ts: 5_000,
    });

    await flush(service, 'failure-test');

    expect(service.getSnapshot('demo').peopleCount).toBe(6);
    expect((service as any).pendingRollupRetries.size).toBe(1);
  });
});
