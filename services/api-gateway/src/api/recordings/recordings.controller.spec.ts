import { GoneException } from '@nestjs/common';
import { RecordingsController } from './recordings.controller';

describe('RecordingsController', () => {
  it('uses the scoped owner metadata lookup for exact recording links', async () => {
    const service = {
      getMetadataForForensics: jest
        .fn()
        .mockResolvedValue({ data: { id: 'rec-1' } }),
    };
    const controller = new RecordingsController(service as never);
    const req = { ip: '127.0.0.1', user: { sub: 'viewer-1' } };
    await expect(
      controller.get({ id: 'rec-1' }, 'tenant-a', req as never),
    ).resolves.toEqual({ data: { id: 'rec-1' } });
    expect(service.getMetadataForForensics).toHaveBeenCalledWith(
      'rec-1',
      'tenant-a',
      req.user,
      req.ip,
    );
  });
  it('rejects legacy signed recording URL requests without minting direct GCS links', () => {
    const recordingsService = {
      getSignedUrl: jest.fn().mockResolvedValue({
        id: 'recording-1',
        signedUrl:
          'https://storage.googleapis.com/veyviz-private-media/tenant-a/cam-1/recording.mp4?X-Goog-Signature=secret',
        signedUrlExp: 1780000000,
      }),
    };
    const controller = new RecordingsController(recordingsService as never);
    const callSignedUrl = controller.signedUrl.bind(controller) as (
      ...args: unknown[]
    ) => unknown;

    expect(() =>
      callSignedUrl({ id: 'recording-1' }, { ttl: 300 }, 'tenant-a', {
        ip: '127.0.0.1',
        socket: { remoteAddress: '127.0.0.1' },
        user: {
          sub: 'user-1',
          tenantId: 'tenant-a',
          principalType: 'user',
          roles: ['viewer'],
          permissions: ['recording.signed_urls.export'],
          raw: {},
        },
      }),
    ).toThrow(GoneException);
    expect(recordingsService.getSignedUrl).not.toHaveBeenCalled();
  });
});
