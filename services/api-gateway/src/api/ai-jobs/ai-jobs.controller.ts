import { Body, Controller, ForbiddenException, Optional, Param, Post, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import {
  AiInboxResultSchema,
  AiJobClaimRequestSchema,
  AiJobLeaseRequestSchema,
  AiJobRejectRequestSchema,
  AiRouteIdSchema,
  PhotoSubjectFetchGrantSchema,
} from '@veyviz/contracts';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import type { RequestUser } from '../../auth/types';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { AiJobsService } from './ai-jobs.service';
import { StorageService } from '../../services/storage.service';
type MachineRequest = Request & { user?: RequestUser };

@Controller('api/ai-jobs')
@RequirePermission('ai.jobs.execute')
export class AiJobsController {
  constructor(private readonly jobs: AiJobsService, @Optional() private readonly storage?: StorageService) {}
  @Post('claim')
  claim(
    @Body(new ZodValidationPipe(AiJobClaimRequestSchema))
    body: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: MachineRequest,
  ) {
    return this.jobs.execute('claim', body, tenantId, req.user);
  }
  @Post(':id/accept')
  accept(
    @Param('id', new ZodValidationPipe(AiRouteIdSchema)) id: string,
    @Body(new ZodValidationPipe(AiJobLeaseRequestSchema))
    body: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: MachineRequest,
  ) {
    return this.jobs.execute('accept', body, tenantId, req.user, id);
  }
  @Post(':id/photo')
  async photo(@Param('id', new ZodValidationPipe(AiRouteIdSchema)) id: string,
    @Body(new ZodValidationPipe(AiJobLeaseRequestSchema)) body: Record<string, unknown>,
    @Tenant() tenantId: string, @Req() req: MachineRequest, @Res() res: Response) {
    if (!this.storage) throw new ServiceUnavailableException('Photo storage unavailable');
    const grant = PhotoSubjectFetchGrantSchema.parse(await this.jobs.execute('photo-fetch-authorize', body, tenantId, req.user, id));
    if (grant.tenantId !== tenantId || !grant.objectKey.startsWith(`tenants/${tenantId}/forensics/uploads/subjects/${grant.subjectRef}/`))
      throw new ForbiddenException('Photo fetch binding denied');
    const remaining = Date.parse(grant.leaseUntil) - Date.now();
    if (remaining <= 0) throw new ForbiddenException('Photo lease expired');
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), remaining);
    const abort = () => { if (!res.writableFinished) controller.abort(); };
    req.once('aborted', abort); res.once('close', abort);
    try {
      const read = await this.storage.openStoredObjectRead({ owner: 'forensics', tenantId, cameraId: grant.cameraId,
        bindingId: grant.storageBindingId, bindingRevision: grant.storageBindingRevision, bucketName: grant.bucket,
        objectKey: grant.objectKey, version: grant.version },
        { expectedContentType: grant.contentType, expectedSizeBytes: grant.byteLength, signal: controller.signal });
      if (controller.signal.aborted || read.statusCode !== 200 || read.contentLength !== grant.byteLength) {
        read.stream.destroy(); throw new ServiceUnavailableException('Photo content unavailable');
      }
      res.setHeader('Content-Type', grant.contentType); res.setHeader('Content-Length', String(grant.byteLength));
      res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
      let count = 0;
      const bounded = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          count += chunk.length;
          if (count > grant.byteLength) return done(new Error('Photo stream exceeded its authorized size'));
          done(null, chunk);
        },
        flush(done) { done(count === grant.byteLength ? undefined : new Error('Photo stream was incomplete')); },
      });
      await pipeline(read.stream, bounded, res, { signal: controller.signal });
    } finally { clearTimeout(deadline); req.off('aborted', abort); res.off('close', abort); }
  }
  @Post(':id/renew')
  renew(
    @Param('id', new ZodValidationPipe(AiRouteIdSchema)) id: string,
    @Body(new ZodValidationPipe(AiJobLeaseRequestSchema))
    body: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: MachineRequest,
  ) {
    return this.jobs.execute('renew', body, tenantId, req.user, id);
  }
  @Post(':id/result')
  result(
    @Param('id', new ZodValidationPipe(AiRouteIdSchema)) id: string,
    @Body(new ZodValidationPipe(AiInboxResultSchema))
    body: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: MachineRequest,
  ) {
    return this.jobs.execute('result', body, tenantId, req.user, id);
  }
  @Post(':id/reject')
  reject(
    @Param('id', new ZodValidationPipe(AiRouteIdSchema)) id: string,
    @Body(new ZodValidationPipe(AiJobRejectRequestSchema))
    body: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: MachineRequest,
  ) {
    return this.jobs.execute('reject', body, tenantId, req.user, id);
  }
}
