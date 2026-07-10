import { ForbiddenException } from '@nestjs/common';
import { MobileCoreService } from './mobile-core.service';

describe('MobileCoreService selected site', () => {
  const user = {
    sub: 'operator-1',
    tenantId: 'tenant-a',
    roles: ['viewer'],
  } as never;

  it('denies an explicit inaccessible site without reading or persisting a fallback preference', async () => {
    const sites = {
      list: jest.fn().mockResolvedValue({
        data: [{ id: 'site-allowed', name: 'Allowed site' }],
      }),
    };
    const service = new MobileCoreService(sites as never, {} as never);
    const sendTopology = jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValue({ data: {} });

    await expect(
      service.selectedSite('tenant-a', 'site-inaccessible', user, '10.0.0.5', {
        requestId: 'req-explicit-denied',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(sendTopology).not.toHaveBeenCalled();
  });

  it('uses the first accessible site as fallback only when no site id was requested', async () => {
    const sites = {
      list: jest.fn().mockResolvedValue({
        data: [
          { id: 'site-default', name: 'Default site' },
          { id: 'site-other', name: 'Other site' },
        ],
      }),
    };
    const service = new MobileCoreService(sites as never, {} as never);
    const sendTopology = jest
      .spyOn(service as any, 'sendTopology')
      .mockResolvedValueOnce({
        data: { selectedSiteId: 'site-no-longer-accessible' },
      });

    const result = await service.selectedSite(
      'tenant-a',
      undefined,
      user,
      '10.0.0.5',
      { requestId: 'req-fallback' },
    );

    expect(result.data).toEqual(
      expect.objectContaining({ id: 'site-default', name: 'Default site' }),
    );
    expect(sendTopology).toHaveBeenCalledTimes(1);
    expect(sendTopology).toHaveBeenCalledWith(
      'mobile.preference.get',
      'tenant-a',
      expect.any(Object),
    );
  });
});
