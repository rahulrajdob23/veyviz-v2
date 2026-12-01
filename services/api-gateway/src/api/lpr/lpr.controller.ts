import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { LprSnapshotUploadRequestSchema, type LprSnapshotUploadRequest } from '@veyviz/contracts';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import { asRpcBody } from '../../common/internal-payload';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { InternalOrServiceClientMediaIngestGuard, consumeLprIngestCamera } from '../../auth/internal-or-service-client-media-ingest.guard';
import { LprAuthorityRoutingService } from './lpr-authority-routing.service';
import {
  observeLprIngestLag,
  observeLprSessionizationLag,
} from '../../common/production-observability';
import {
  LprAuthorityFlagInput,
  LprAuthorityFlagSchema,
  LprRecognitionIngestInput,
  LprRecognitionIngestSchema,
  LprVisitSessionRebuildInput,
  LprVisitSessionRebuildSchema,
  LprVisitDecisionCreateInput,
  LprVisitDecisionCreateSchema,
  LprPurposeReplaceInput,
  LprPurposeReplaceSchema,
  LprVisitSessionsQuery,
  LprVisitSessionsQuerySchema,
  LprVisitSummaryQuery,
  LprVisitSummaryQuerySchema,
  LprVehiclePolicyBody,
  LprVehiclePolicyBodySchema,
  LprVehiclePolicyQuery,
  LprVehiclePolicyQuerySchema,
  LprVehiclePolicyUpdate,
  LprVehiclePolicyUpdateSchema,
  LprVisitorLogCreateInput,
  LprVisitorLogCreateSchema,
} from '../../dto/lpr.dto';

@ApiTags('lpr')
@Controller('api/lpr')
export class LprController {
  constructor(
    private readonly lprAuthorityRouting: LprAuthorityRoutingService,
  ) {}

  @Post('recognitions')
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestRecognition(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(LprRecognitionIngestSchema))
    body: LprRecognitionIngestInput,
    @Req() req?: Request & { user?: RequestUser },
  ) {
    observeLprIngestLag(body.timestamp);
    const admittedCamera = req ? consumeLprIngestCamera(req) : undefined;
    const input = admittedCamera && body.snapshot?.objectKey?.includes('/lpr/snapshots/')
      ? { ...body, camera: { ...body.camera, id: admittedCamera } } : body;
    const uploader = req?.user?.authnMethod === 'service-client-mtls' && req.user.principalType === 'client'
      ? { principalId: req.user.sub } : undefined;
    return uploader ? this.lprAuthorityRouting.ingestLprRecognition(tenantId, asRpcBody(input), uploader)
      : this.lprAuthorityRouting.ingestLprRecognition(tenantId, asRpcBody(input));
  }

  @Post('snapshot-uploads')
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  issueSnapshotUpload(@Tenant() tenantId: string,
    @Body(new ZodValidationPipe(LprSnapshotUploadRequestSchema)) body: LprSnapshotUploadRequest,
    @Req() req: Request & { user?: RequestUser }) {
    if (req.user?.principalType !== 'client' || req.user.authnMethod !== 'service-client-mtls') throw new BadRequestException('Current service-client authority required');
    return this.lprAuthorityRouting.issueSnapshotUpload(tenantId, body, { principalId: req.user.sub });
  }

  @Get('lnpr-events')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  getLnprEvents(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(LprVisitSessionsQuerySchema))
    query: LprVisitSessionsQuery,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLnprEvents(
      tenantId,
      stringifyLprQuery(query),
      req.user,
      sourceIp,
    );
  }

  @Get('lnpr-stats')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  getLnprStats(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(LprVisitSummaryQuerySchema))
    query: LprVisitSummaryQuery,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLnprStats(
      tenantId,
      stringifyLprQuery(query),
      req.user,
      sourceIp,
    );
  }

  @Get('visit-sessions')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  getVisitSessions(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(LprVisitSessionsQuerySchema))
    query: LprVisitSessionsQuery,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLprVisitSessions(
      tenantId,
      stringifyLprQuery(query),
      req.user,
      sourceIp,
    );
  }

  @Get('visit-summary')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  getVisitSummary(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(LprVisitSummaryQuerySchema))
    query: LprVisitSummaryQuery,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLprVisitSummary(
      tenantId,
      stringifyLprQuery(query),
      req.user,
      sourceIp,
    );
  }

  @Get('visit-sessions/:id')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  getVisitSession(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.getLprVisitSession(
      tenantId,
      id,
      req.user,
      sourceIp,
    );
  }

  @Get('vehicle-policies')
  @Roles('admin', 'viewer')
  @RequirePermission('lpr.policies.read')
  listVehiclePolicies(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(LprVehiclePolicyQuerySchema))
    query: LprVehiclePolicyQuery,
  ) {
    return this.lprAuthorityRouting.listLprVehiclePolicies(tenantId, query);
  }

  @Post('vehicle-policies')
  @Roles('admin')
  @RequirePermission('lpr.policies.write')
  createVehiclePolicy(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(LprVehiclePolicyBodySchema))
    body: LprVehiclePolicyBody,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.lprAuthorityRouting.upsertLprVehiclePolicy(tenantId, {
      ...body,
      actorId: req.user?.sub,
      actorDisplayName: req.user?.email ?? req.user?.sub,
    });
  }

  @Put('vehicle-policies/:id')
  @Roles('admin')
  @RequirePermission('lpr.policies.write')
  updateVehiclePolicy(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(LprVehiclePolicyUpdateSchema))
    body: LprVehiclePolicyUpdate,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return this.lprAuthorityRouting.upsertLprVehiclePolicy(tenantId, {
      ...body,
      id,
      actorId: req.user?.sub,
      actorDisplayName: req.user?.email ?? req.user?.sub,
    });
  }

  @Delete('vehicle-policies/:id')
  @Roles('admin')
  @RequirePermission('lpr.policies.write')
  deleteVehiclePolicy(@Tenant() tenantId: string, @Param('id') id: string) {
    return this.lprAuthorityRouting.deleteLprVehiclePolicy(tenantId, id);
  }

  @Get('purposes')
  @Roles('admin', 'viewer')
  @RequirePermission('lpr.purposes.read')
  listPurposes(@Tenant() tenantId: string) {
    return this.lprAuthorityRouting.listLprPurposes(tenantId);
  }

  @Put('purposes')
  @Roles('admin')
  @RequirePermission('lpr.purposes.write')
  replacePurposes(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(LprPurposeReplaceSchema))
    body: LprPurposeReplaceInput,
  ) {
    return this.lprAuthorityRouting.replaceLprPurposes(tenantId, body.items);
  }

  @Post('visit-sessions/rebuild')
  @Roles('admin')
  @RequirePermission('lpr.settings.configure')
  rebuildVisitSessions(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(LprVisitSessionRebuildSchema))
    body: LprVisitSessionRebuildInput,
  ) {
    observeLprSessionizationLag(body.toTs ?? body.fromTs);
    return this.lprAuthorityRouting.rebuildLprVisitSessions(
      tenantId,
      asRpcBody(body),
    );
  }

  @Post('visit-sessions/:id/visitor-log')
  @Roles('admin', 'viewer')
  @RequirePermission('lpr.visits.annotate')
  appendVisitorLog(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(LprVisitorLogCreateSchema))
    body: LprVisitorLogCreateInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.appendLprVisitorLog(
      tenantId,
      id,
      {
        ...body,
        actorId: req.user?.sub,
        actorDisplayName: req.user?.email ?? req.user?.sub,
      },
      req.user,
      sourceIp,
    );
  }

  @Post('visit-sessions/:id/authority-flag')
  @Roles('admin', 'viewer')
  @RequirePermission('lpr.authorities.notify')
  flagToAuthorities(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(LprAuthorityFlagSchema))
    body: LprAuthorityFlagInput,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    return this.lprAuthorityRouting.flagLprVisitToAuthorities(
      tenantId,
      id,
      {
        ...body,
        actorId: req.user?.sub,
        actorDisplayName: req.user?.email ?? req.user?.sub,
      },
      req.user,
      sourceIp,
    );
  }

  @Post('visit-sessions/:id/decision')
  @Roles('admin', 'viewer')
  @RequirePermission('lpr.visits.annotate')
  recordVisitDecision(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(LprVisitDecisionCreateSchema))
    body: LprVisitDecisionCreateInput,
    @Req() req: Request & { user?: RequestUser },
    @Headers('idempotency-key') idempotencyKeyHeader?: string,
  ) {
    const sourceIp = req.ip ?? req.socket?.remoteAddress;
    const idempotencyKey = normalizeIdempotencyKey(idempotencyKeyHeader);
    return this.lprAuthorityRouting.recordLprVisitDecision(
      tenantId,
      id,
      {
        ...body,
        actorId: req.user?.sub,
        actorDisplayName: req.user?.email ?? req.user?.sub,
      },
      req.user,
      sourceIp,
      idempotencyKey,
    );
  }
}

function normalizeIdempotencyKey(value?: string) {
  if (value === undefined) return undefined;
  const normalized = value.trim();
  if (normalized.length < 8 || normalized.length > 200) {
    throw new BadRequestException(
      'Idempotency-Key must be 8 to 200 characters',
    );
  }
  return normalized;
}

function stringifyLprQuery<T extends Record<string, unknown>>(query: T) {
  return Object.fromEntries(
    Object.entries(query)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, String(value)]),
  );
}
