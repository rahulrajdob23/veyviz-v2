import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { requireInternalServiceToken } from '../domains/internal-auth';
import { RecordingRetentionConfigureRequestSchema, RecordingRetentionConfigureResponseSchema, type RecordingRetentionConfigureRequest } from '@veyviz/contracts';
import { RecordingRetentionPolicyService } from './recording-retention-policy.service';

@Controller()
export class RecordingRetentionController {
  constructor(private readonly policies: RecordingRetentionPolicyService) {}
  @MessagePattern({ cmd: 'recordings.retention.configure' })
  async configure(@Payload() payload: RecordingRetentionConfigureRequest) {
    requireInternalServiceToken(payload);
    const request = RecordingRetentionConfigureRequestSchema.parse(payload);
    return RecordingRetentionConfigureResponseSchema.parse(await this.policies.configure(request.tenantId, request.cameraId, request.input, request.actor));
  }
}
