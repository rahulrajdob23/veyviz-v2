import { AppService } from './app.service';

describe('AppService alert list filters', () => {
  it('applies site, severity, status, time, and permission camera filters with stable ordering', async () => {
    const chain = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };
    const alertModel = {
      countDocuments: jest.fn().mockResolvedValue(0),
      find: jest.fn().mockReturnValue(chain),
    };
    const service = new AppService(
      alertModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.list(
      {
        page: 1,
        limit: 25,
        cameraIds: ['cam-1', 'cam-2'],
        siteId: 'site-a',
        severity: 'high',
        status: 'open',
        floorId: 'floor-1',
        zoneId: 'zone-1',
        from: 100,
        to: 200,
      },
      'tenant-a',
    );

    const expectedFilter = {
      tenantId: 'tenant-a',
      cameraId: { $in: ['cam-1', 'cam-2'] },
      siteId: 'site-a',
      severity: 'high',
      status: 'open',
      floorId: 'floor-1',
      zoneId: 'zone-1',
      ts: { $gte: 100, $lte: 200 },
    };
    expect(alertModel.countDocuments).toHaveBeenCalledWith(expectedFilter);
    expect(alertModel.find).toHaveBeenCalledWith(expectedFilter);
    expect(chain.sort).toHaveBeenCalledWith({ ts: -1, id: -1, _id: -1 });
  });

  it('keeps the existing unfiltered web defaults', async () => {
    const chain = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([]),
    };
    const alertModel = {
      countDocuments: jest.fn().mockResolvedValue(0),
      find: jest.fn().mockReturnValue(chain),
    };
    const service = new AppService(
      alertModel as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.list({ page: 1, limit: 50 }, 'tenant-a');

    expect(alertModel.find).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(result).toEqual({
      data: [],
      meta: { page: 1, limit: 50, total: 0 },
    });
  });
});
