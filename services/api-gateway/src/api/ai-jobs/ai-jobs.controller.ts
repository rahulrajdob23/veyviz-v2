import { Body, Controller, Param, Post, Req } from '@nestjs/common';
import {
  AiInboxResultSchema,
  AiJobClaimRequestSchema,
  AiJobLeaseRequestSchema,
  AiJobRejectRequestSchema,
  AiRouteIdSchema,
} from '@veyviz/contracts';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { AiJobsService } from './ai-jobs.service';
type MachineRequest = Request & { user?: RequestUser };

@Controller('api/ai-jobs')
@RequirePermission('ai.jobs.execute')
export class AiJobsController {
  constructor(private readonly jobs: AiJobsService) {}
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
