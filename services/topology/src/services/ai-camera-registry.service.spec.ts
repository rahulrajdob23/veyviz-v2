import { AiCameraRegistryService } from './ai-camera-registry.service';
import type { CameraEntity } from '../models/camera.model';

function createPipeline() {
  return {
    hset: jest.fn().mockReturnThis(),
    sadd: jest.fn().mockReturnThis(),
    xadd: jest.fn().mockReturnThis(),
    del: jest.fn().mockReturnThis(),
    srem: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue([]),
  };
}

function createReadyService(pipeline = createPipeline()) {
  const service = new AiCameraRegistryService();
  (service as unknown as { ready: boolean }).ready = true;
  (service as unknown as { redis: { multi: jest.Mock } }).redis = {
    multi: jest.fn().mockReturnValue(pipeline),
  };
  return { service, pipeline };
}

describe('AiCameraRegistryService tenant isolation', () => {
  it('writes tenant-qualified Redis keys, set members, and events', async () => {
    const { service, pipeline } = createReadyService();

    await service.upsert({
      tenantId: 'tenant-a',
      id: 'cam-01',
      agentId: 'agent-1',
      cameraId: 'cam-01',
      siteId: 'site-1',
      permitted: true,
      streamPolicy: { aiHdEnabled: true },
    } as CameraEntity);

    expect(pipeline.hset).toHaveBeenCalledWith(
      'ai:camera:tenant-a:cam-01',
      expect.arrayContaining(['tenantId', 'tenant-a']),
    );
    expect(pipeline.sadd).toHaveBeenCalledWith('ai:cameras', 'tenant-a:cam-01');
    const hsetArgs = pipeline.hset.mock.calls[0][1];
    expect(hsetArgs).not.toContain('aiHdEnabled');
    expect(hsetArgs).not.toContain('aiHdPath');
    expect(hsetArgs).not.toContain('aiHdUrl');
    const eventArgs = pipeline.xadd.mock.calls[0];
    expect(eventArgs).toContain('tenantId');
    expect(eventArgs).toContain('tenant-a');
    expect(eventArgs).toContain('cameraRegistryKey');
    expect(eventArgs).toContain('tenant-a:cam-01');
    expect(eventArgs).toContain('aiHdEnabled');
    expect(pipeline.exec).toHaveBeenCalledTimes(1);
  });

  it('removes tenant-qualified Redis entries only', async () => {
    const { service, pipeline } = createReadyService();

    await service.remove({ tenantId: 'tenant-a', id: 'cam-01' } as CameraEntity);

    expect(pipeline.del).toHaveBeenCalledWith('ai:camera:tenant-a:cam-01');
    expect(pipeline.srem).toHaveBeenCalledWith('ai:cameras', 'tenant-a:cam-01');
    expect(pipeline.xadd).toHaveBeenCalledWith(
      'ai:camera:events',
      '*',
      'op',
      'delete',
      'tenantId',
      'tenant-a',
      'cameraRegistryKey',
      'tenant-a:cam-01',
      'cameraId',
      'cam-01',
    );
  });
});

/**
 * The defect these pin: `upsert` and `remove` used to `return` silently when the
 * Redis connection had failed at boot, so a camera saved during that outage was
 * reported to the operator as saved, never reached the AI pipeline, and left no
 * trace anywhere for the life of the pod. `cameras.service.ts` logs it per
 * camera, which it can only do if these reject.
 */
describe('AiCameraRegistryService when the registry connection failed at boot', () => {
  function createFailedService() {
    const service = new AiCameraRegistryService();
    (service as unknown as { connectFailed: boolean }).connectFailed = true;
    return service;
  }

  it('rejects an upsert rather than silently discarding it', async () => {
    await expect(
      createFailedService().upsert({
        tenantId: 'tenant-a',
        id: 'cam-01',
      } as CameraEntity),
    ).rejects.toThrow('AI camera registry Redis is unavailable');
  });

  it('rejects a remove rather than silently discarding it', async () => {
    await expect(
      createFailedService().remove({
        tenantId: 'tenant-a',
        id: 'cam-01',
      } as CameraEntity),
    ).rejects.toThrow('AI camera registry Redis is unavailable');
  });

  it('stays silent when the runtime never attempted a connection', async () => {
    // Not a failure: a runtime with this registry switched off has `ready`
    // false and `connectFailed` false, and must keep returning quietly.
    await expect(
      new AiCameraRegistryService().upsert({
        tenantId: 'tenant-a',
        id: 'cam-01',
      } as CameraEntity),
    ).resolves.toBeUndefined();
  });
});
