import { Controller, ForbiddenException, UseFilters } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { requireInternalServiceToken } from '../auth/internal-auth';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
import { LprSnapshotUploadService } from './lpr-snapshot-upload.service';

@Controller()
@UseFilters(HttpRpcExceptionFilter)
export class LprSnapshotUploadController {
  constructor(private readonly uploads: LprSnapshotUploadService) {}

  @MessagePattern({ cmd: 'lpr.snapshot-uploads.issue.v1' })
  issue(@Payload() payload: { tenantId: string; uploader?: { principalId?: string }; body: unknown; internalToken?: string }) {
    requireInternalServiceToken(payload, 'lpr service');
    if (!payload.uploader?.principalId) throw new ForbiddenException('LPR uploader unavailable');
    return this.uploads.issue(payload.tenantId, payload.uploader.principalId, payload.body);
  }
}
