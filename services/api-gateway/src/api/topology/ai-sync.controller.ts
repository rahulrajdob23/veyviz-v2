import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AiAssignmentReadinessSchema,
  AiConfigurationAppliedRequestSchema,
  AiClientProjectionAppliedSchema,
  type AiClientProjectionApplied,
  AiRouteIdSchema,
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

  @Get('cameras/:cameraRef/current-projection')
  @RequirePermission('topology.sync.read')
  getCurrentProjection(
    @Tenant() tenantId: string,
    @Param('cameraRef', new ZodValidationPipe(AiRouteIdSchema)) cameraRef: string,
    @Req() request: Request & { user?: RequestUser },
    @Query('includeReadinessContext') includeReadinessContext?: string,
  ) {
    return this.aiSync.getCurrentProjection(tenantId, cameraRef, request.user, includeReadinessContext === 'true');
  }

  @Post('cameras/:cameraRef/current-projection/applied')
  @RequirePermission('topology.sync.read')
  recordProjectionApplied(@Tenant() tenantId: string,
    @Param('cameraRef', new ZodValidationPipe(AiRouteIdSchema)) cameraRef: string,
    @Body(new ZodValidationPipe(AiClientProjectionAppliedSchema)) report: AiClientProjectionApplied,
    @Req() request: Request & { user?: RequestUser },
  ) {
    return this.aiSync.recordProjectionApplied(tenantId, cameraRef, report, request.user);
  }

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
