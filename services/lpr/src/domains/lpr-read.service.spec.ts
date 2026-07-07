import { LprReadService } from './lpr-read.service';

describe('LprReadService', () => {
  function createFindModel(items: unknown[] = []) {
    return {
      countDocuments: jest.fn().mockResolvedValue(items.length),
      find: jest.fn(() => ({
        sort: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(items),
      })),
      aggregate: jest.fn().mockResolvedValue([]),
    };
  }

  it('persists a tenant-scoped visit summary projection after deriving the read model', async () => {
    const lnprEventModel = createFindModel();
    const visitSessionModel = {
      ...createFindModel(),
      aggregate: jest.fn().mockResolvedValue([
        {
          totalVisits: 3,
          uniqueVehicles: 2,
          monitoredHits: 1,
          restrictedHits: 1,
          averageDwellMinutes: 7.5,
        },
      ]),
    };
    const vehiclePolicyModel = createFindModel();
    const purposeModel = createFindModel();
    const workflowStore = {
      upsertProjection: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const service = new LprReadService(
      lnprEventModel as never,
      visitSessionModel as never,
      vehiclePolicyModel as never,
      purposeModel as never,
      workflowStore as never,
    );

    const summary = await service.getLprVisitSummary({
      tenantId: ' tenant-a ',
      cameraId: 'CAM-1',
      allowedCameraIds: ['cam-1'],
      agentId: 'floor-a',
      from: '2026-06-10T00:00:00.000Z',
      to: '2026-06-10T23:59:59.999Z',
    });

    expect(summary).toEqual({
      totalVisits: 3,
      uniqueVehicles: 2,
      monitoredHits: 1,
      restrictedHits: 1,
      averageDwellMinutes: 7.5,
    });
    expect(workflowStore.upsertProjection).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      projectionKey: 'lpr.visit-summary',
      sourceCursor:
        'tenant-a|agent=floor-a|camera=CAM-1|allowed=cam-1|from=2026-06-10T00:00:00.000Z|to=2026-06-10T23:59:59.999Z',
      payload: summary,
    });
  });

  it('rejects blank tenant ids before querying native LPR read models', async () => {
    const lnprEventModel = createFindModel();
    const visitSessionModel = createFindModel();
    const vehiclePolicyModel = createFindModel();
    const purposeModel = createFindModel();
    const workflowStore = {
      upsertProjection: jest.fn().mockResolvedValue({ acknowledged: true }),
    };
    const service = new LprReadService(
      lnprEventModel as never,
      visitSessionModel as never,
      vehiclePolicyModel as never,
      purposeModel as never,
      workflowStore as never,
    );

    await expect(service.getLnprEvents({ tenantId: '   ' })).rejects.toThrow(
      'tenantId is required',
    );
    await expect(service.listLprPurposes({ tenantId: '' })).rejects.toThrow('tenantId is required');

    expect(lnprEventModel.countDocuments).not.toHaveBeenCalled();
    expect(purposeModel.find).not.toHaveBeenCalled();
    expect(workflowStore.upsertProjection).not.toHaveBeenCalled();
  });
});
