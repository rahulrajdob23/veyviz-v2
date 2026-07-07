import { LiveStateService } from './live-state.service';

type LeanQuery<T> = {
  limit: jest.Mock;
  lean: jest.Mock;
  exec: jest.Mock<Promise<T>, []>;
};

function mockLeanQuery<T>(value: T) {
  return {
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  } satisfies LeanQuery<T>;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('LiveStateService mapping decision cache', () => {
  const originalTtl = process.env.DEVICE_MAPPING_DECISION_CACHE_TTL_MS;
  const originalMaxEntries = process.env.DEVICE_MAPPING_DECISION_CACHE_MAX_ENTRIES;

  afterEach(() => {
    process.env.DEVICE_MAPPING_DECISION_CACHE_TTL_MS = originalTtl;
    process.env.DEVICE_MAPPING_DECISION_CACHE_MAX_ENTRIES = originalMaxEntries;
    jest.clearAllMocks();
  });

  function createService(ttlMs: number) {
    process.env.DEVICE_MAPPING_DECISION_CACHE_TTL_MS = String(ttlMs);
    process.env.DEVICE_MAPPING_DECISION_CACHE_MAX_ENTRIES = '1000';

    const cameraDoc = {
      tenantId: 'demo',
      id: 'floor-1-cam-entrance',
      cameraId: 'cam-entrance',
      agentId: 'floor-1',
      name: 'Entrance',
      siteId: 'site-a',
      rtspUrl: 'rtsp://example/stream',
    };

    const cameraModel = {
      find: jest.fn().mockReturnValue(mockLeanQuery([cameraDoc])),
    };

    const liveStateModel = {
      findOneAndUpdate: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(undefined),
      }),
    };

    const devices = {
      evaluateLiveIngestMapping: jest.fn().mockResolvedValue({
        allowed: true,
        normalizedDeviceId: 'raspberry-pi',
        resolvedBy: 'camera_binding',
      }),
    };

    const audit = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    const runtimeConfigRefresh = {
      getState: jest.fn().mockResolvedValue({
        id: 'global',
        aclPending: false,
        processorPending: false,
        transcoderPending: false,
        requestedByActions: [],
        generation: 0,
        appliedGeneration: 0,
        inProgress: false,
      }),
    };

    const service = new LiveStateService(
      cameraModel as never,
      liveStateModel as never,
      devices as never,
      audit as never,
      runtimeConfigRefresh as never,
    );

    return { service, devices, runtimeConfigRefresh };
  }

  it('reuses mapping decision inside cache TTL for identical ingest input', async () => {
    const { service, devices } = createService(10_000);

    const payload = {
      tenantId: 'demo',
      cameraId: 'cam-entrance',
      agentId: 'floor-1',
      status: 'online' as const,
      fps: 12,
      deviceId: 'raspberry-pi',
      userPropertyDeviceId: 'raspberry-pi',
    };

    await service.upsert(payload);
    await service.upsert(payload);

    expect(devices.evaluateLiveIngestMapping).toHaveBeenCalledTimes(1);
  });

  it('refreshes mapping decision after cache TTL expiry', async () => {
    const { service, devices } = createService(30);

    const payload = {
      tenantId: 'demo',
      cameraId: 'cam-entrance',
      agentId: 'floor-1',
      status: 'online' as const,
      fps: 12,
      deviceId: 'raspberry-pi',
      userPropertyDeviceId: 'raspberry-pi',
    };

    await service.upsert(payload);
    await sleep(40);
    await service.upsert(payload);

    expect(devices.evaluateLiveIngestMapping).toHaveBeenCalledTimes(2);
  });

  it('recomputes mapping decisions after ACL generation changes', async () => {
    const { service, devices, runtimeConfigRefresh } = createService(10_000);
    runtimeConfigRefresh.getState
      .mockResolvedValueOnce({
        id: 'global',
        aclPending: false,
        processorPending: false,
        transcoderPending: false,
        requestedByActions: [],
        generation: 1,
        appliedGeneration: 1,
        inProgress: false,
      })
      .mockResolvedValueOnce({
        id: 'global',
        aclPending: false,
        processorPending: false,
        transcoderPending: false,
        requestedByActions: [],
        generation: 2,
        appliedGeneration: 2,
        inProgress: false,
      });

    const payload = {
      tenantId: 'demo',
      cameraId: 'cam-entrance',
      agentId: 'floor-1',
      status: 'online' as const,
      fps: 12,
      deviceId: 'raspberry-pi',
      userPropertyDeviceId: 'raspberry-pi',
    };

    await service.upsert(payload);
    await service.upsert(payload);

    expect(devices.evaluateLiveIngestMapping).toHaveBeenCalledTimes(2);
  });

  it('skips cache reuse while ACL refresh is pending', async () => {
    const { service, devices, runtimeConfigRefresh } = createService(10_000);
    runtimeConfigRefresh.getState.mockResolvedValue({
      id: 'global',
      aclPending: true,
      processorPending: false,
      transcoderPending: false,
      requestedByActions: ['device.mapping.add_cameras'],
      generation: 3,
      appliedGeneration: 2,
      inProgress: true,
    });

    const payload = {
      tenantId: 'demo',
      cameraId: 'cam-entrance',
      agentId: 'floor-1',
      status: 'online' as const,
      fps: 12,
      deviceId: 'raspberry-pi',
      userPropertyDeviceId: 'raspberry-pi',
    };

    await service.upsert(payload);
    await service.upsert(payload);

    expect(devices.evaluateLiveIngestMapping).toHaveBeenCalledTimes(2);
  });

  it('rejects live-state upsert when tenantId is omitted', async () => {
    const { service, devices } = createService(10_000);

    await expect(
      service.upsert({
        cameraId: 'cam-entrance',
        agentId: 'floor-1',
        status: 'online',
        fps: 12,
        deviceId: 'raspberry-pi',
        userPropertyDeviceId: 'raspberry-pi',
      }),
    ).rejects.toThrow('tenantId is required');

    expect(devices.evaluateLiveIngestMapping).not.toHaveBeenCalled();
  });
});
