import { RecordingsService } from './recordings.service';

describe('RecordingsService list filters', () => {
  it('applies every mobile recording filter within tenant and camera scope', async () => {
    const recording = {
      id: 'recording-1',
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      cameraName: 'Camera 1',
      siteId: 'site-a',
      floorId: 'floor-1',
      zoneId: 'zone-1',
      tStart: 150,
      tEnd: 250,
      vaultKey: 'tenants/tenant-a/recordings/recording-1.mp4',
      meta: { siteId: 'site-a' },
    };
    const countExec = jest.fn().mockResolvedValue(1);
    const findExec = jest.fn().mockResolvedValue([recording]);
    const recordingModel = {
      countDocuments: jest.fn().mockReturnValue({ exec: countExec }),
      find: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({ exec: findExec }),
      }),
    };
    const service = new RecordingsService(
      recordingModel as never,
      {} as never,
      {
        isEnabled: jest.fn().mockReturnValue(false),
      } as never,
    );

    const result = await service.list(
      {
        page: 1,
        limit: 25,
        cameraIds: ['cam-1'],
        siteId: 'site-a',
        floorId: 'floor-1',
        zoneId: 'zone-1',
        from: 100,
        to: 200,
      },
      'tenant-a',
    );

    const expectedFilter = {
      tenantId: 'tenant-a',
      cameraId: { $in: ['cam-1'] },
      siteId: 'site-a',
      floorId: 'floor-1',
      zoneId: 'zone-1',
      tEnd: { $gte: 100 },
      tStart: { $lte: 200 },
    };
    expect(recordingModel.countDocuments).toHaveBeenCalledWith(expectedFilter);
    expect(recordingModel.find).toHaveBeenCalledWith(
      expectedFilter,
      undefined,
      expect.objectContaining({
        skip: 0,
        limit: 25,
        sort: { tStart: -1, id: -1 },
      }),
    );
    expect(result.data[0]).toMatchObject({
      id: 'recording-1',
      floorId: 'floor-1',
      zoneId: 'zone-1',
      meta: { siteId: 'site-a' },
    });
  });

  it('keeps zero-valued time boundaries instead of dropping them', async () => {
    const recordingModel = {
      countDocuments: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue(0),
      }),
      find: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([]),
        }),
      }),
    };
    const service = new RecordingsService(recordingModel as never, {} as never, {} as never);

    await service.list({ page: 1, limit: 25, from: 0, to: 0 }, 'tenant-a');

    expect(recordingModel.countDocuments).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      tEnd: { $gte: 0 },
      tStart: { $lte: 0 },
    });
  });
});
