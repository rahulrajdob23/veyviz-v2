import { BadRequestException } from '@nestjs/common';
import { RecordingsMediaOwnerController } from './media-owner.controller';

describe('RecordingsMediaOwnerController', () => {
  it('preserves owner validation as an RPC-safe 400 response', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const media = {
      createUploadUrl: jest
        .fn()
        .mockRejectedValue(
          new BadRequestException(
            'floor.id is required when recording upload uses a short camera.id',
          ),
        ),
    };
    const controller = new RecordingsMediaOwnerController(media as never);

    await expect(
      controller.createUploadUrl({
        tenantId: 'pukalakkatt-builders',
        internalToken: 'test-token',
        body: { recordingId: 'recording-1' } as never,
      }),
    ).rejects.toMatchObject({
      error: {
        statusCode: 400,
        message: 'floor.id is required when recording upload uses a short camera.id',
      },
    });
  });
});
