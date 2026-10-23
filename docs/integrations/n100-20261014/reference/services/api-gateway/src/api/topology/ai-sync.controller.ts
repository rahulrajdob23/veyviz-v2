import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AiAssignmentReadinessSchema,
  AiConfigurationAppliedRequestSchema,
} from '@veyviz/contracts';
import type { Request } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import { ServiceClientPrincipalGuard } from '../../auth/service-client-principal.guard';
import type { RequestUser } from '../../auth/types';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { AiSyncService } from './ai-sync.service';

@ApiTags('ai-sync')
@Controller('api/topology/ai-sync')
@UseGuards(ServiceClientPrincipalGuard)
export class AiSyncController {
  constructor(private readonly aiSync: AiSyncService) {}

  @Get('association')
  @RequirePermission(
    'topology.sync.read',
    'topology.calibration_readiness.write',
  )
  getAssociation(
    @Tenant() tenantId: string,
    @Req() request: Request & { user?: RequestUser },
  ) {
    return this.aiSync.getAssociation(tenantId, request.user);
  }

  @Post('applied')
  @RequirePermission('topology.sync.read')
  acknowledgeApplied(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(AiConfigurationAppliedRequestSchema))
    body: ReturnType<typeof AiConfigurationAppliedRequestSchema.parse>,
    @Req() request: Request & { user?: RequestUser },
  ) {
    return this.aiSync.acknowledgeApplied(tenantId, request.user, body);
  }

  @Post('readiness')
  @RequirePermission('topology.calibration_readiness.write')
  reportReadiness(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(AiAssignmentReadinessSchema))
    body: ReturnType<typeof AiAssignmentReadinessSchema.parse>,
    @Req() request: Request & { user?: RequestUser },
  ) {
    return this.aiSync.reportReadiness(tenantId, request.user, body);
  }
}
