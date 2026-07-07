import type { Model } from 'mongoose';
import { CameraEntity } from '../models/camera.model';
import { LiveStateEntity } from '../models/livestate.model';
import type { AiCameraRegistryService } from './ai-camera-registry.service';
import { CamerasService } from './cameras.service';
import type { PolicyAuditService } from './policy-audit.service';
import type { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
import type { TopologySyncOutboxService } from './topology-sync-outbox.service';

function mockLeanQuery<T>(value: T) {
  return {
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

describe('CamerasService registry', () => {
  const topologySyncOutbox = {
    withTransaction: jest
      .fn()
      .mockImplementation(async (_label, operation) => operation(undefined)),
    appendCameraUpsert: jest.fn().mockResolvedValue(undefined),
    appendCameraDelete: jest.fn().mockResolvedValue(undefined),
  } as unknown as TopologySyncOutboxService;

  function createService(cameraModel: Model<CameraEntity>, liveStateModel: Model<LiveStateEntity>) {
    return new CamerasService(
      cameraModel,
      liveStateModel,
      {
        upsert: jest.fn(),
        remove: jest.fn(),
      } as unknown as AiCameraRegistryService,
      undefined as unknown as RuntimeConfigRefreshService,
      {
        record: jest.fn().mockResolvedValue(undefined),
      } as unknown as PolicyAuditService,
      topologySyncOutbox,
    );
  }

  const originalThreshold = process.env.CAMERA_ONLINE_THRESHOLD_MS;
  const originalStreamRuntimeFallback = process.env.CAMERA_COUNT_STREAM_RUNTIME_AS_ONLINE;

  afterEach(() => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = originalThreshold;
    process.env.CAMERA_COUNT_STREAM_RUNTIME_AS_ONLINE = originalStreamRuntimeFallback;
    jest.restoreAllMocks();
  });

  it('prefers fresh live state over stale camera health for registry status', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '15000';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery([
          {
            id: 'veyviz_mall_floor3-cam-01',
            tenantId: 'demo',
            agentId: 'veyviz_mall_floor3',
            cameraId: 'cam-01',
            siteId: 'veyviz-mall',
            name: 'Veyviz Mall Floor 3 Camera 01',
            rtspUrl: 'rtsp://example/stream',
            permitted: true,
            lnprEnabled: true,
            gateControlEnabled: true,
            lnprConfig: {
              enabled: true,
              updatedAt: 1_700_000_000_000,
              updatedBy: 'admin',
              updatedBySubject: 'admin-subject',
            },
            gateControlConfig: {
              enabled: true,
              updatedAt: 1_700_000_000_000,
              updatedBy: 'admin',
              updatedBySubject: 'admin-subject',
            },
            health: { status: 'critical' },
          },
        ]),
      ),
    } as unknown as Model<CameraEntity>;

    const liveStateModel = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery([
          {
            tenantId: 'demo',
            cameraId: 'veyviz_mall_floor3-cam-01',
            status: 'online',
            updatedAt: 15_000,
          },
        ]),
      ),
    } as unknown as Model<LiveStateEntity>;

    const service = createService(cameraModel, liveStateModel);

    const result = await service.registry('demo');

    expect(result).toEqual(expect.objectContaining({ tenantId: 'demo' }));
    expect(result.items).toEqual([
      expect.objectContaining({
        tenantId: 'demo',
        id: 'veyviz_mall_floor3-cam-01',
        streamStatus: 'up',
        lnprEnabled: true,
        gateControlEnabled: true,
        lnprConfig: expect.objectContaining({
          updatedBy: 'admin',
          updatedBySubject: 'admin-subject',
        }),
        gateControlConfig: expect.objectContaining({
          updatedBy: 'admin',
          updatedBySubject: 'admin-subject',
        }),
      }),
    ]);
  });

  it('falls back to fresh camera health when live state is stale', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery([
          {
            id: 'veyviz_mall_floor3-cam-01',
            tenantId: 'demo',
            agentId: 'veyviz_mall_floor3',
            cameraId: 'cam-01',
            siteId: 'veyviz-mall',
            name: 'Veyviz Mall Floor 3 Camera 01',
            rtspUrl: 'rtsp://example/stream',
            permitted: true,
            health: { status: 'healthy', lastStreamUp: 18_000 },
          },
        ]),
      ),
    } as unknown as Model<CameraEntity>;

    const liveStateModel = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery([
          {
            tenantId: 'demo',
            cameraId: 'veyviz_mall_floor3-cam-01',
            status: 'online',
            updatedAt: 10_000,
          },
        ]),
      ),
    } as unknown as Model<LiveStateEntity>;

    const service = createService(cameraModel, liveStateModel);

    const result = await service.registry('demo');

    expect(result.items).toEqual([
      expect.objectContaining({
        id: 'veyviz_mall_floor3-cam-01',
        streamStatus: 'up',
        lnprEnabled: false,
        gateControlEnabled: false,
      }),
    ]);
  });

  it('treats cameras with active stream runtime as up when live state is stale', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    process.env.CAMERA_COUNT_STREAM_RUNTIME_AS_ONLINE = 'true';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery([
          {
            id: 'veyviz_mall_floor3-cam-01',
            tenantId: 'demo',
            agentId: 'veyviz_mall_floor3',
            cameraId: 'cam-01',
            siteId: 'veyviz-mall',
            name: 'Veyviz Mall Floor 3 Camera 01',
            rtspUrl: 'rtsp://example/stream',
            permitted: true,
            health: { status: 'critical' },
            streamRuntime: { sdRunning: true, aiHdRunning: false, viewerHdRunning: false },
          },
        ]),
      ),
    } as unknown as Model<CameraEntity>;

    const liveStateModel = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery([
          {
            tenantId: 'demo',
            cameraId: 'veyviz_mall_floor3-cam-01',
            status: 'online',
            updatedAt: 10_000,
          },
        ]),
      ),
    } as unknown as Model<LiveStateEntity>;

    const service = createService(cameraModel, liveStateModel);

    const result = await service.registry('demo');

    expect(result.items).toEqual([
      expect.objectContaining({
        id: 'veyviz_mall_floor3-cam-01',
        streamStatus: 'up',
        lnprEnabled: false,
        gateControlEnabled: false,
      }),
    ]);
  });

  it('does not let stale camera health or stream runtime keep the registry up by default', async () => {
    process.env.CAMERA_ONLINE_THRESHOLD_MS = '5000';
    jest.spyOn(Date, 'now').mockReturnValue(20_000);

    const cameraModel = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery([
          {
            id: 'veyviz_mall_floor3-cam-01',
            tenantId: 'demo',
            agentId: 'veyviz_mall_floor3',
            cameraId: 'cam-01',
            siteId: 'veyviz-mall',
            name: 'Veyviz Mall Floor 3 Camera 01',
            rtspUrl: 'rtsp://example/stream',
            permitted: true,
            health: { status: 'healthy', lastStreamUp: 10_000 },
            streamRuntime: { sdRunning: true, aiHdRunning: false, viewerHdRunning: false },
          },
        ]),
      ),
    } as unknown as Model<CameraEntity>;

    const liveStateModel = {
      find: jest.fn().mockReturnValue(
        mockLeanQuery([
          {
            tenantId: 'demo',
            cameraId: 'veyviz_mall_floor3-cam-01',
            status: 'online',
            updatedAt: 10_000,
          },
        ]),
      ),
    } as unknown as Model<LiveStateEntity>;

    const service = createService(cameraModel, liveStateModel);

    const result = await service.registry('demo');

    expect(result.items).toEqual([
      expect.objectContaining({
        id: 'veyviz_mall_floor3-cam-01',
        streamStatus: 'down',
      }),
    ]);
  });
});
