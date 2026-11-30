import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import type { RequestUser } from '../../auth/types';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import { getOrCreateRequestId, resolveRequestSourceIp } from '../../common/request-audit';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { LiveHdLeaseService } from './live-hd-lease.service';
import { LiveSdTranscodeLeaseService } from './live-sd-transcode-lease.service';
import { LiveService } from './live.service';

const HdForwardRequestSchema = z.object({
  agentId: z.string().trim().min(1).max(128),
  cameraId: z.string().trim().min(1).max(128),
  hdForward: z.boolean(),
  ttlSec: z.coerce.number().int().nonnegative().optional(),
  reason: z.string().trim().min(1).max(256).optional(),
});

type HdForwardRequest = z.infer<typeof HdForwardRequestSchema>;

const HdLeaseCreateRequestSchema = z.object({
  agentId: z.string().trim().min(1).max(128),
  cameraId: z.string().trim().min(1).max(128),
  ttlSec: z.coerce.number().int().positive().optional(),
  surfaceId: z.string().trim().min(1).max(256).optional(),
  tabId: z.string().trim().min(1).max(128).optional(),
  idempotencyKey: z.string().trim().min(1).max(320).optional(),
  purpose: z
    .enum([
      'active_playback',
      'warm_visible',
      'warm_focused',
      'warm_fullscreen',
      'legacy',
    ])
    .default('active_playback'),
  targetWarmLevel: z.enum(['source', 'hevc']).default('hevc'),
  reason: z.string().trim().min(1).max(256).optional(),
});

type HdLeaseCreateRequest = z.infer<typeof HdLeaseCreateRequestSchema>;

const HdLeaseRenewRequestSchema = z.object({
  ttlSec: z.coerce.number().int().positive().optional(),
  reason: z.string().trim().min(1).max(256).optional(),
});

type HdLeaseRenewRequest = z.infer<typeof HdLeaseRenewRequestSchema>;

const HdLeaseReleaseRequestSchema = z.object({
  reason: z
    .enum([
      'user_selected_sd',
      'camera_changed',
      'fullscreen_closed',
      'route_changed',
      'page_unload',
      'tab_hidden_timeout',
      'playback_failed',
      'lease_owner_replaced',
    ])
    .optional(),
});

type HdLeaseReleaseRequest = z.infer<typeof HdLeaseReleaseRequestSchema>;

const SdH264LeaseCreateRequestSchema = z.object({
  agentId: z.string().trim().min(1).max(128),
  cameraId: z.string().trim().min(1).max(128),
  ttlSec: z.coerce.number().int().positive().optional(),
  surfaceId: z.string().trim().min(1).max(256).optional(),
  tabId: z.string().trim().min(1).max(128).optional(),
  idempotencyKey: z.string().trim().min(1).max(320).optional(),
  reason: z.string().trim().min(1).max(256).optional(),
});

type SdH264LeaseCreateRequest = z.infer<typeof SdH264LeaseCreateRequestSchema>;

const SdH264LeaseRenewRequestSchema = z.object({
  ttlSec: z.coerce.number().int().positive().optional(),
  reason: z.string().trim().min(1).max(256).optional(),
});

type SdH264LeaseRenewRequest = z.infer<typeof SdH264LeaseRenewRequestSchema>;

const SdH264LeaseReleaseRequestSchema = z.object({
  reason: z
    .enum([
      'camera_changed',
      'route_changed',
      'page_unload',
      'tab_hidden_timeout',
      'playback_failed',
      'lease_owner_replaced',
    ])
    .optional(),
});

type SdH264LeaseReleaseRequest = z.infer<
  typeof SdH264LeaseReleaseRequestSchema
>;

const HdStatusQuerySchema = z.object({
  agentId: z.string().trim().min(1),
  cameraId: z.string().trim().min(1),
});

type HdStatusQuery = z.infer<typeof HdStatusQuerySchema>;

const PtzCommandSchema = z.object({
  agentId: z.string().min(1),
  camId: z.string().min(1),
  action: z.enum([
    'up',
    'down',
    'left',
    'right',
    'zoom_in',
    'zoom_out',
    'stop',
  ]),
  speed: z.coerce.number().min(0).max(1).optional(),
  duration: z.coerce.number().int().min(0).max(30_000).optional(),
});

type PtzCommandRequest = z.infer<typeof PtzCommandSchema>;

const StreamAccessQuerySchema = z
  .object({
    agentId: z.string().trim().min(1).optional(),
    cameraId: z.string().trim().min(1).optional(),
  })
  .refine(
    ({ agentId, cameraId }) =>
      (Boolean(agentId) && Boolean(cameraId)) || (!agentId && !cameraId),
    {
      message: 'agentId and cameraId must be provided together',
      path: ['agentId'],
    },
  );

type StreamAccessQuery = z.infer<typeof StreamAccessQuerySchema>;

const ViewerPeerAccessSchema = z.object({
  agentId: z.string().trim().min(1).max(128),
  cameraId: z.string().trim().min(1).max(128),
  resourceId: z.string().trim().min(1).max(256).optional(),
  sessionId: z.string().uuid(),
}).strict();

const AiSessionCreateSchema = z.object({
  agentId: z.string().trim().min(1).max(128), cameraId: z.string().trim().min(1).max(128),
  idempotencyKey: z.string().uuid(),
}).strict();
const AiSessionIdSchema = z.object({ sessionId: z.string().uuid() });

const ConnectorCameraIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/);
export const LiveCamerasQuerySchema = z.object({
  siteId: z.string().trim().min(1).max(160).optional(),
  cursor: z.string().min(1).max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  includeIncidentCounts: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  agentId: ConnectorCameraIdSchema.optional(),
  cameraId: ConnectorCameraIdSchema.optional(),
  resourceId: ConnectorCameraIdSchema.optional(),
}).refine(({ agentId, cameraId, resourceId, cursor, limit, siteId, includeIncidentCounts }) =>
  (!agentId && !cameraId && !resourceId) ||
  Boolean(agentId && cameraId && resourceId && cursor === undefined && limit === undefined &&
    siteId === undefined && includeIncidentCounts === undefined),
{ message: 'Connector camera routing requires agentId, cameraId and resourceId without list filters' });

type LiveCamerasQuery = z.infer<typeof LiveCamerasQuerySchema>;

const RtspAccessQuerySchema = z.object({
  agentId: z.string().trim().min(1),
  cameraId: z.string().trim().min(1),
  variant: z.enum(['sd', 'sd_h264', 'hd_hevc', 'hd_ai']).default('hd_ai'),
  protocol: z.enum(['rtsp', 'webrtc']).optional(),
});

type RtspAccessQuery = z.infer<typeof RtspAccessQuerySchema>;

@ApiTags('live')
@Controller('api/live')
export class LiveController {
  constructor(
    private readonly liveService: LiveService,
    private readonly hdLeases: LiveHdLeaseService,
    private readonly sdH264Leases: LiveSdTranscodeLeaseService,
  ) {}

  @Get('/cameras')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async cameras(
    @Query(new ZodValidationPipe(LiveCamerasQuerySchema))
    query: LiveCamerasQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    if (query.agentId && query.cameraId && query.resourceId) {
      const { agentId, cameraId, resourceId } = query;
      return { data: await this.liveService.resolveConnectorCamera(tenantId, req.user, sourceIp, {
        agentId, cameraId, resourceId,
      }) };
    }
    if (query.cursor !== undefined || query.limit !== undefined) {
      return this.liveService.listCameraPage(tenantId, req.user, sourceIp, {
        siteId: query.siteId,
        cursor: query.cursor,
        limit: query.limit,
        includeIncidentCounts: query.includeIncidentCounts,
      });
    }
    const data = await this.liveService.listCameras(
      tenantId,
      req.user,
      sourceIp,
      { siteId: query.siteId, ...(query.includeIncidentCounts !== undefined
        ? { includeIncidentCounts: query.includeIncidentCounts } : {}) },
    );
    return { data };
  }

  @Get('/stream-access')
  @RequirePermission('camera.streams.read')
  async streamAccess(
    @Query(new ZodValidationPipe(StreamAccessQuerySchema))
    query: StreamAccessQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    const data = await this.liveService.authorizeStreamAccess(
      tenantId,
      req.user,
      sourceIp,
      query.agentId && query.cameraId
        ? {
            agentId: query.agentId,
            cameraId: query.cameraId,
          }
        : undefined,
    );
    return { data };
  }

  @Post('/ai-sessions')
  @RequirePermission('camera.streams.read')
  async createAiSession(
    @Body(new ZodValidationPipe(AiSessionCreateSchema)) body: z.infer<typeof AiSessionCreateSchema>,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
  ) {
    return { data: await this.liveService.manageAiSession('create', tenantId, req.user, this.resolveSourceIp(req), body) };
  }

  @Patch('/ai-sessions/:sessionId')
  @RequirePermission('camera.streams.read')
  async renewAiSession(
    @Param(new ZodValidationPipe(AiSessionIdSchema)) params: z.infer<typeof AiSessionIdSchema>,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
  ) {
    return { data: await this.liveService.manageAiSession('renew', tenantId, req.user, this.resolveSourceIp(req), params) };
  }

  @Delete('/ai-sessions/:sessionId')
  async closeAiSession(
    @Param(new ZodValidationPipe(AiSessionIdSchema)) params: z.infer<typeof AiSessionIdSchema>,
    @Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
  ) {
    return { data: await this.liveService.manageAiSession('close', tenantId, req.user, this.resolveSourceIp(req), params) };
  }

  @Post('/connector-access')
  @RequirePermission('camera.streams.read')
  async connectorAccess(
    @Body(new ZodValidationPipe(ViewerPeerAccessSchema))
    body: z.infer<typeof ViewerPeerAccessSchema>,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    return { data: await this.liveService.issueViewerPeerAccess(
      tenantId, req.user, this.resolveSourceIp(req), body,
    ) };
  }

  @Get('/rtsp-access')
  @RequirePermission('camera.streams.read')
  async rtspAccess(
    @Query(new ZodValidationPipe(RtspAccessQuerySchema))
    query: RtspAccessQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    const target = {
      ...query,
      protocol: this.resolveReadProtocol(req.user, query.protocol),
    };
    const data = await this.liveService.issueRtspReadAccess(
      tenantId,
      req.user,
      sourceIp,
      target,
    );
    return { data };
  }

  @Post('/rtsp-access')
  @RequirePermission('camera.streams.read')
  async createRtspAccess(
    @Body(new ZodValidationPipe(RtspAccessQuerySchema))
    body: RtspAccessQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    const target = {
      ...body,
      protocol: this.resolveReadProtocol(req.user, body.protocol),
    };
    const data = await this.liveService.issueRtspReadAccess(
      tenantId,
      req.user,
      sourceIp,
      target,
    );
    return { data };
  }

  @Post('/hd')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async hdControl(
    @Body(new ZodValidationPipe(HdForwardRequestSchema))
    body: HdForwardRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.hdLeases.legacyHdControl(body, tenantId, req.user, sourceIp);
  }

  @Post('/hd-leases')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async createHdLease(
    @Body(new ZodValidationPipe(HdLeaseCreateRequestSchema))
    body: HdLeaseCreateRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.hdLeases.createLease(body, tenantId, req.user, sourceIp);
  }

  @Patch('/hd-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async renewHdLease(
    @Param('leaseId') leaseId: string,
    @Body(new ZodValidationPipe(HdLeaseRenewRequestSchema))
    body: HdLeaseRenewRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.hdLeases.renewLease(
      leaseId,
      body,
      tenantId,
      req.user,
      sourceIp,
    );
  }

  @Delete('/hd-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async releaseHdLease(
    @Param('leaseId') leaseId: string,
    @Body(new ZodValidationPipe(HdLeaseReleaseRequestSchema))
    body: HdLeaseReleaseRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.hdLeases.releaseLease(
      leaseId,
      body,
      tenantId,
      req.user,
      sourceIp,
    );
  }

  @Post('/sd-h264-leases')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async createSdH264Lease(
    @Body(new ZodValidationPipe(SdH264LeaseCreateRequestSchema))
    body: SdH264LeaseCreateRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.sdH264Leases.createLease(body, tenantId, req.user, sourceIp);
  }

  @Patch('/sd-h264-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async renewSdH264Lease(
    @Param('leaseId') leaseId: string,
    @Body(new ZodValidationPipe(SdH264LeaseRenewRequestSchema))
    body: SdH264LeaseRenewRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.sdH264Leases.renewLease(
      leaseId,
      body,
      tenantId,
      req.user,
      sourceIp,
    );
  }

  @Delete('/sd-h264-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async releaseSdH264Lease(
    @Param('leaseId') leaseId: string,
    @Body(new ZodValidationPipe(SdH264LeaseReleaseRequestSchema))
    body: SdH264LeaseReleaseRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.sdH264Leases.releaseLease(
      leaseId,
      body,
      tenantId,
      req.user,
      sourceIp,
    );
  }

  @Post('/sd-demand-leases')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async createSdDemandLease(
    @Body(new ZodValidationPipe(SdH264LeaseCreateRequestSchema))
    body: SdH264LeaseCreateRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.sdH264Leases.createLease(body, tenantId, req.user, sourceIp, true, getOrCreateRequestId(req));
  }

  @Patch('/sd-demand-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async renewSdDemandLease(
    @Param('leaseId') leaseId: string,
    @Body(new ZodValidationPipe(SdH264LeaseRenewRequestSchema.extend({ cloudActive: z.boolean().optional() })))
    body: SdH264LeaseRenewRequest & { cloudActive?: boolean },
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.sdH264Leases.renewLease(
      leaseId,
      body,
      tenantId,
      req.user,
      sourceIp,
      true,
      getOrCreateRequestId(req),
    );
  }

  @Delete('/sd-demand-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async releaseSdDemandLease(
    @Param('leaseId') leaseId: string,
    @Body(new ZodValidationPipe(SdH264LeaseReleaseRequestSchema))
    body: SdH264LeaseReleaseRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.sdH264Leases.releaseLease(
      leaseId,
      body,
      tenantId,
      req.user,
      sourceIp,
      true,
    );
  }

  @Get('/hd-status')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async hdStatus(
    @Query(new ZodValidationPipe(HdStatusQuerySchema))
    query: HdStatusQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.hdLeases.status(
      tenantId,
      query.agentId,
      query.cameraId,
      req.user,
      sourceIp,
    );
  }

  @Post('/ptz')
  @Roles('admin')
  @RequirePermission('camera.ptz.control')
  async ptzControl(
    @Body(new ZodValidationPipe(PtzCommandSchema))
    body: PtzCommandRequest,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const sourceIp = this.resolveSourceIp(req);
    return this.liveService.requestPtz(body, tenantId, req.user, sourceIp);
  }

  private resolveSourceIp(req: Request) {
    return resolveRequestSourceIp(req, 'auth');
  }

  private resolveReadProtocol(
    user: RequestUser | undefined,
    protocol: 'rtsp' | 'webrtc' | undefined,
  ): 'rtsp' | 'webrtc' {
    if (protocol) return protocol;
    if (
      user?.principalType === 'client' &&
      user.authnMethod === 'service-client-mtls'
    ) {
      return 'rtsp';
    }
    throw new BadRequestException('protocol is required');
  }
}
