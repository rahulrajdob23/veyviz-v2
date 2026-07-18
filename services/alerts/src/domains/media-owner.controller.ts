import { BadRequestException, Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import type { AlertMediaUploadRequest } from '@veyviz/contracts';
import {
  requireInternalServiceToken,
  type InternalMessage,
} from './internal-auth';
import { AlertsMediaOwnerService } from '../services/media-owner.service';

type UploadMessage = InternalMessage & { body: AlertMediaUploadRequest };

@Controller()
export class AlertsMediaOwnerController {
  constructor(private readonly media: AlertsMediaOwnerService) {}

  @MessagePattern({ cmd: 'alerts.media_upload_url' })
  createUploadUrl(@Payload() payload: UploadMessage) {
    requireInternalServiceToken(payload);
    const tenantId = payload.tenantId?.trim();
    if (!tenantId || !payload.body) {
      throw new BadRequestException('tenantId and body are required');
    }
    return this.media.createUploadUrl(payload.body, tenantId);
  }
}
