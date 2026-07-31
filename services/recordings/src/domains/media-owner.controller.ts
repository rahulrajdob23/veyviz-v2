import { BadRequestException, Controller, HttpException } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import type { RecordingMediaUploadRequest } from '@veyviz/contracts';
import { requireInternalServiceToken, type InternalMessage } from './internal-auth';
import { RecordingsMediaOwnerService } from '../services/media-owner.service';

type UploadMessage = InternalMessage & { body: RecordingMediaUploadRequest };

@Controller()
export class RecordingsMediaOwnerController {
  constructor(private readonly media: RecordingsMediaOwnerService) {}

  @MessagePattern({ cmd: 'recordings.media_upload_url' })
  async createUploadUrl(@Payload() payload: UploadMessage) {
    try {
      requireInternalServiceToken(payload);
      const tenantId = payload.tenantId?.trim();
      if (!tenantId || !payload.body) {
        throw new BadRequestException('tenantId and body are required');
      }
      return await this.media.createUploadUrl(payload.body, tenantId);
    } catch (error) {
      if (error instanceof HttpException) {
        const response = error.getResponse();
        const detail =
          typeof response === 'object' && response !== null
            ? (response as { message?: unknown }).message
            : undefined;
        const message =
          typeof response === 'string'
            ? response
            : Array.isArray(detail)
              ? detail.join('; ')
              : String(detail ?? error.message);
        throw new RpcException({
          statusCode: error.getStatus(),
          message,
          error: error.name,
        });
      }
      throw error;
    }
  }
}
