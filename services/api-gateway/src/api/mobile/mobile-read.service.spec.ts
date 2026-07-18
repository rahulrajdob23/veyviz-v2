import { MobileReadService } from './mobile-read.service';

describe('MobileReadService', () => {
  it('delegates mobile DTO composition to the mobile-experience owner', async () => {
    const experience = {
      cameras: jest.fn().mockResolvedValue({
        rows: [{ id: 'camera-1', status: 'offline' }],
        meta: { total: 1 },
      }),
    };
    const service = new MobileReadService(experience as never);

    await expect(
      service.cameras(
        'tenant-a',
        { page: 1, limit: 20 },
        undefined,
        '127.0.0.1',
        'request-1',
      ),
    ).resolves.toEqual({
      rows: [{ id: 'camera-1', status: 'offline' }],
      meta: { total: 1 },
    });
    expect(experience.cameras).toHaveBeenCalledWith(
      'tenant-a',
      { page: 1, limit: 20 },
      undefined,
      '127.0.0.1',
      'request-1',
    );
  });
});
