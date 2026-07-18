import { NotFoundException } from '@nestjs/common';
import { RecordingsDomainService } from './recordings.service';

describe('RecordingsDomainService', () => {
  const internalToken = 'test-internal-token';

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = internalToken;
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('serializes unavailable thumbnails as structured RPC not found errors', async () => {
    const recordings = {
      getThumbnailMetadata: jest
        .fn()
        .mockRejectedValue(new NotFoundException('Recording rec-1 thumbnail unavailable')),
    };
    const service = new RecordingsDomainService(recordings as never);

    await expect(
      service.thumbnailMetadata({
        internalToken,
        tenantId: 'kgf-studio',
        id: 'rec-1',
        allowedCameraIds: ['cam-1'],
      }),
    ).rejects.toMatchObject({
      error: {
        statusCode: 404,
        message: 'Recording rec-1 thumbnail unavailable',
      },
    });
    expect(recordings.getThumbnailMetadata).toHaveBeenCalledWith('rec-1', 'kgf-studio', ['cam-1']);
  });
});
