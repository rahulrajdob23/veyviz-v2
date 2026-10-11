/* eslint-disable @typescript-eslint/no-explicit-any */
import { CamerasService } from './cameras.service';

function createLeanExec<T>(value: T) {
  const exec = jest.fn().mockResolvedValue(value);
  const lean = jest.fn().mockReturnValue({ exec });
  return { lean, exec };
}

describe('CamerasService capability settings', () => {
  it('keeps name order with unique tie-breakers for scoped camera pagination', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const query: any = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnValue({ exec }) };
    const find = jest.fn().mockReturnValue(query);
    const service = new CamerasService({ find } as never, undefined as never, undefined as never,
      undefined as never, undefined as never, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    await service.list({ siteId: 'site-a', page: 2, limit: 200 }, 'tenant-a');
    expect(find).toHaveBeenCalledWith({ tenantId: 'tenant-a', siteId: 'site-a' });
    expect(query.sort).toHaveBeenCalledWith({ name: 1, id: 1, _id: 1 });
    expect(query.skip).toHaveBeenCalledWith(200);
    expect(query.limit).toHaveBeenCalledWith(200);
  });
  it('looks up exact canonical or local references with tenant and optional agent scope while preserving the existing local camera filter', async () => {
    const exec = jest.fn().mockResolvedValue([]);
    const chain: any = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnValue({ exec }) };
    const find = jest.fn().mockReturnValue(chain);
    const service = new CamerasService({ find } as never, undefined as never, undefined as never,
      undefined as never, undefined as never, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    for (const agentId of ['agent-a', undefined]) {
      await expect(service.list({ cameraRef: 'exact-ref', agentId, page: 1, limit: 2 }, 'tenant-a'))
        .resolves.toEqual({ data: [], meta: { page: 1, limit: 2 } });
      expect(find).toHaveBeenLastCalledWith({ tenantId: 'tenant-a', ...(agentId ? { agentId } : {}),
        $or: [{ id: 'exact-ref' }, { cameraId: 'exact-ref' }] });
      expect(chain.skip).toHaveBeenLastCalledWith(0);
      expect(chain.limit).toHaveBeenLastCalledWith(2);
    }
    await service.list({ cameraId: 'local-only', agentId: 'agent-a' }, 'tenant-a');
    expect(find).toHaveBeenLastCalledWith({ tenantId: 'tenant-a', agentId: 'agent-a', cameraId: 'local-only' });
  });
  const createTopologySyncOutbox = () => ({
    withTransaction: jest
      .fn()
      .mockImplementation(async (_label, operation) => operation(undefined)),
    appendCameraUpsert: jest.fn().mockResolvedValue(undefined),
    appendCameraDelete: jest.fn().mockResolvedValue(undefined),
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('records LNPR capability audit entries when the flag changes', async () => {
    const existingCamera = {
      id: 'agent-01-cam-01',
      tenantId: 'demo',
      agentId: 'agent-01',
      cameraId: 'cam-01',
      siteId: 'site-1',
      zoneId: 'zone-1',
      name: 'Gate Camera 01',
      permitted: true,
      rtspUrl: 'rtsp://gate',
      lnprEnabled: false,
      gateControlEnabled: false,
    };
    const updatedCamera = {
      ...existingCamera,
      lnprEnabled: true,
      lnprConfig: {
        enabled: true,
        updatedAt: 1_717_171_717_000,
        updatedBy: 'admin@example.com',
        updatedBySubject: 'admin-user',
      },
    };
    const findOne = createLeanExec(existingCamera);
    const findOneAndUpdate = createLeanExec(updatedCamera);
    const cameraModel: any = {
      findOne: jest.fn().mockReturnValue(findOne),
      findOneAndUpdate: jest.fn().mockReturnValue(findOneAndUpdate),
    };
    const aiRegistry = {
      upsert: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const runtimeConfigRefresh = {
      requestProcessorRefresh: jest.fn().mockResolvedValue(undefined),
      requestTranscoderRefresh: jest.fn().mockResolvedValue(undefined),
      requestRefresh: jest.fn().mockResolvedValue(undefined),
    };
    const policyAudit = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    const topologySyncOutbox = createTopologySyncOutbox();
    jest.spyOn(Date, 'now').mockReturnValue(1_717_171_717_000);

    const service = new CamerasService(
      cameraModel,
      aiRegistry as any,
      runtimeConfigRefresh as any,
      policyAudit as any,
      topologySyncOutbox as any,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    const result = await service.upsert(
      {
        id: 'agent-01-cam-01',
        agentId: 'agent-01',
        cameraId: 'cam-01',
        siteId: 'site-1',
        zoneId: 'zone-1',
        name: 'Gate Camera 01',
        rtspUrl: 'rtsp://gate',
        lnprEnabled: true,
      },
      'demo',
      'admin-user',
      {
        requestId: 'req-123',
        sourceIp: '203.0.113.9',
        userAgent: 'jest',
      },
      'admin@example.com',
    );

    expect(cameraModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'demo', id: 'agent-01-cam-01' },
      expect.objectContaining({
        lnprEnabled: true,
        lnprConfig: {
          enabled: true,
          updatedAt: 1_717_171_717_000,
          updatedBy: 'admin@example.com',
          updatedBySubject: 'admin-user',
        },
      }),
      expect.objectContaining({ upsert: true, new: true, setDefaultsOnInsert: true }),
    );
    expect(policyAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        actorId: 'admin-user',
        action: 'camera.lnpr.update',
        decision: 'allow',
        requestId: 'req-123',
        sourceIp: '203.0.113.9',
        userAgent: 'jest',
        context: expect.objectContaining({
          cameraId: 'agent-01-cam-01',
          previousEnabled: false,
          nextEnabled: true,
        }),
      }),
    );
    expect(topologySyncOutbox.appendCameraUpsert).toHaveBeenCalledWith(
      undefined,
      'demo',
      updatedCamera,
    );
    expect(result).toEqual(updatedCamera);
  });

  it('preserves existing LNPR settings when an upsert omits capability flags', async () => {
    const existingCamera = {
      id: 'agent-01-cam-01',
      tenantId: 'demo',
      agentId: 'agent-01',
      cameraId: 'cam-01',
      siteId: 'site-1',
      zoneId: 'zone-1',
      name: 'Gate Camera 01',
      permitted: true,
      rtspUrl: 'rtsp://gate',
      lnprEnabled: true,
      gateControlEnabled: false,
      lnprConfig: {
        enabled: true,
        updatedAt: 1_700_000_000_000,
        updatedBy: 'ops-user',
        updatedBySubject: 'ops-subject',
      },
    };
    const findOne = createLeanExec(existingCamera);
    const findOneAndUpdate = createLeanExec(existingCamera);
    const cameraModel: any = {
      findOne: jest.fn().mockReturnValue(findOne),
      findOneAndUpdate: jest.fn().mockReturnValue(findOneAndUpdate),
    };
    const policyAudit = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    const topologySyncOutbox = createTopologySyncOutbox();

    const service = new CamerasService(
      cameraModel,
      {
        upsert: jest.fn().mockResolvedValue(undefined),
        remove: jest.fn().mockResolvedValue(undefined),
      } as any,
      {
        requestProcessorRefresh: jest.fn().mockResolvedValue(undefined),
        requestTranscoderRefresh: jest.fn().mockResolvedValue(undefined),
        requestRefresh: jest.fn().mockResolvedValue(undefined),
      } as any,
      policyAudit as any,
      topologySyncOutbox as any,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    await service.upsert(
      {
        id: 'agent-01-cam-01',
        agentId: 'agent-01',
        cameraId: 'cam-01',
        siteId: 'site-1',
        zoneId: 'zone-1',
        name: 'Gate Camera 01',
        rtspUrl: 'rtsp://gate',
      },
      'demo',
      'admin-user',
    );

    expect(cameraModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'demo', id: 'agent-01-cam-01' },
      expect.objectContaining({
        lnprEnabled: true,
        gateControlEnabled: false,
        lnprConfig: existingCamera.lnprConfig,
      }),
      expect.objectContaining({ upsert: true }),
    );
    expect(policyAudit.record).not.toHaveBeenCalled();
  });
});
