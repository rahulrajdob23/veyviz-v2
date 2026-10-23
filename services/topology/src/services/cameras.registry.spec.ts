import type { Model } from 'mongoose';
import { CameraEntity } from '../models/camera.model';
import type { AiCameraRegistryService } from './ai-camera-registry.service';
import { CamerasService } from './cameras.service';
import type { PolicyAuditService } from './policy-audit.service';
import type { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
import type { TopologySyncOutboxService } from './topology-sync-outbox.service';

describe('CamerasService registry', () => {
  it('returns inventory without reading live telemetry state', async () => {
    const camera = {
      id: 'agent-a-camera-a',
      tenantId: 'tenant-a',
      agentId: 'agent-a',
      cameraId: 'camera-a',
      siteId: 'site-a',
      name: 'Camera A',
      rtspUrl: 'rtsp://camera-a',
      permitted: true,
      lnprEnabled: true,
      gateControlEnabled: false,
    } as CameraEntity;
    const cameraModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue([camera]),
      }),
    } as unknown as Model<CameraEntity>;
    const service = new CamerasService(
      cameraModel,
      {} as AiCameraRegistryService,
      {} as RuntimeConfigRefreshService,
      {} as PolicyAuditService,
      {} as TopologySyncOutboxService,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    await expect(service.registry('tenant-a')).resolves.toEqual({
      tenantId: 'tenant-a',
      items: [
        expect.objectContaining({
          id: 'agent-a-camera-a',
          cameraId: 'camera-a',
          streamStatus: 'down',
        }),
      ],
    });
    expect(cameraModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
  });
});
