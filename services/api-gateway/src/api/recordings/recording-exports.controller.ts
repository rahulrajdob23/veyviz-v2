import { Body, Controller, ForbiddenException, Get, Head, Param, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { RecordingExportSelectedIntervalSchema } from '@veyviz/contracts';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { RecordingsService } from './recordings.service';
import { MobileRecordingExportProxyService } from '../mobile/mobile-recording-export-proxy.service';
import { requireMobileUser, requestIp, type MobileRequest } from '../mobile/mobile-api-foundation';

export const RecordingExportRequestHttpSchema = z.object({
  idempotencyKey: z.string().trim().min(1).max(128), selectedInterval: RecordingExportSelectedIntervalSchema.optional(),
}).strict();
const recordingParams = z.object({ id: z.string().trim().min(1).max(256) }).strict();
const jobParams = z.object({ jobId: z.string().uuid() }).strict();
function requireExportUser(tenantId: string, user: MobileRequest['user']) {
  const actor = requireMobileUser(tenantId, user);
  if (actor.principalType !== 'user' || actor.authnMethod !== 'bearer') throw new ForbiddenException('Human recording export authority required');
  return actor;
}
@Controller('api/recordings')
export class RecordingExportsController {
  constructor(private readonly recordings: RecordingsService, private readonly content: MobileRecordingExportProxyService) {}
  @Post(':id/exports')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  request(@Param(new ZodValidationPipe(recordingParams)) params: { id: string }, @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(RecordingExportRequestHttpSchema)) input: z.infer<typeof RecordingExportRequestHttpSchema>, @Req() req: MobileRequest) {
    const user = requireExportUser(tenantId, req.user);
    return this.recordings.requestExport(params.id, input.idempotencyKey, tenantId, user, requestIp(req), input.selectedInterval);
  }
  @Get('exports/:jobId')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  status(@Param(new ZodValidationPipe(jobParams)) params: { jobId: string }, @Tenant() tenantId: string, @Req() req: MobileRequest) {
    return this.recordings.readExport(params.jobId, tenantId, requireExportUser(tenantId, req.user), requestIp(req));
  }
  @Get('exports/:jobId/content')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  download(@Param(new ZodValidationPipe(jobParams)) params: { jobId: string }, @Tenant() tenantId: string, @Req() req: MobileRequest, @Res() res: Response) {
    return this.content.stream({ tenantId, jobId: params.jobId, user: requireExportUser(tenantId, req.user), request: req, response: res, headOnly: false });
  }
  @Head('exports/:jobId/content')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  head(@Param(new ZodValidationPipe(jobParams)) params: { jobId: string }, @Tenant() tenantId: string, @Req() req: MobileRequest, @Res() res: Response) {
    return this.content.stream({ tenantId, jobId: params.jobId, user: requireExportUser(tenantId, req.user), request: req, response: res, headOnly: true });
  }
}
