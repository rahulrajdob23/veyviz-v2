import {
  All,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  Inject,
  PayloadTooLargeException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  mobileEnvelope,
  requestIp,
  type MobileRequest,
} from './mobile-api-foundation';
import { MobileAvailabilityGuard } from './mobile-availability.guard';
import {
  MOBILE_LIVE_PREVIEW_TICKET_ISSUER,
  type MobileLivePreviewTicketIssuer,
} from './mobile-live-preview-ticket.contract';
import { MobileLiveService } from './mobile-live.service';

const MobileWhepSessionSchema = z
  .object({
    prepareOnly: z.boolean().optional(),
    cameraId: z.string().trim().min(1).max(255),
    agentId: z.string().trim().min(1).max(160).optional(),
    resourceId: z.string().trim().min(1).max(255).optional(),
    surfaceId: z.string().trim().min(1).max(160).optional(),
    quality: z.enum(['auto', 'sd']).optional(),
    playbackCapabilities: z
      .object({
        transport: z.literal('webrtc'),
        videoCodecs: z
          .array(z.enum(['h265', 'h264', 'vp9', 'vp8', 'av1']))
          .min(1)
          .max(8),
        adaptiveDecoderFallback: z.boolean(),
        hardwareVideoCodecs: z
          .array(z.enum(['h265', 'h264', 'vp9', 'vp8', 'av1']))
          .max(8)
          .optional(),
        softwareVideoCodecs: z
          .array(z.enum(['h265', 'h264', 'vp9', 'vp8', 'av1']))
          .max(8)
          .optional(),
        maxDecodeWidth: z.number().int().positive().max(16384).optional(),
        maxDecodeHeight: z.number().int().positive().max(16384).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

type MobileWhepSessionInput = z.infer<typeof MobileWhepSessionSchema>;
const MobileViewerDemandSchema = MobileWhepSessionSchema.pick({
  cameraId: true,
  agentId: true,
  resourceId: true,
  surfaceId: true,
})
  .extend({ idempotencyKey: z.string().trim().min(1).max(320).optional() })
  .strict();

const MobileSdPreviewTicketSchema = z
  .object({
    agentId: z.string().trim().min(1).max(128),
    cameraId: z.string().trim().min(1).max(128),
  })
  .strict();
type MobileSdPreviewTicketInput = z.infer<typeof MobileSdPreviewTicketSchema>;
const MobileCompatibilityLeaseParamSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{1,160}$/);
const MobileCompatibilityLeaseReleaseSchema = z
  .object({
    reason: z
      .enum([
        'camera_changed',
        'route_changed',
        'page_unload',
        'tab_hidden_timeout',
        'playback_failed',
      ])
      .default('route_changed'),
  })
  .strict();
type MobileCompatibilityLeaseReleaseInput = z.infer<
  typeof MobileCompatibilityLeaseReleaseSchema
>;
const MobileLiveCamerasQuerySchema = z
  .object({ siteId: z.string().trim().min(1).max(160).optional() })
  .strict();
type MobileLiveCamerasQuery = z.infer<typeof MobileLiveCamerasQuerySchema>;
const MobileLivePeerQuerySchema = z
  .object({
    cameraId: z.string().trim().min(1).max(255),
    agentId: z.string().trim().min(1).max(160).optional(),
    resourceId: z.string().trim().min(1).max(255).optional(),
  })
  .strict();
type MobileLivePeerQuery = z.infer<typeof MobileLivePeerQuerySchema>;
@ApiTags('mobile')
@Controller('api/mobile/v1/live')
@UseGuards(MobileAvailabilityGuard)
export class MobileLiveController {
  constructor(
    private readonly mobileLive: MobileLiveService,
    @Inject(MOBILE_LIVE_PREVIEW_TICKET_ISSUER)
    private readonly wsTickets: MobileLivePreviewTicketIssuer,
  ) {}

  @Get('cameras')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  @Header('Cache-Control', 'private, max-age=5')
  @Header('Vary', 'x-veyviz-camera-health-version, x-veyviz-last-frame-version')
  async cameras(
    @Query(new ZodValidationPipe(MobileLiveCamerasQuerySchema))
    query: MobileLiveCamerasQuery,
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileLive.listCameras(
        tenantId,
        req.user,
        requestIp(req),
        query.siteId,
        req.headers?.['x-veyviz-camera-health-version'] === '1',
        req.headers?.['x-veyviz-last-frame-version'] === '1',
      ),
      req,
    );
  }

  /**
   * Which peer to play this camera from, and what is needed to reach it.
   *
   * Not cacheable: it carries a TURN credential that expires in five minutes,
   * and a cached "no connector" answer would keep a site on the relay after its
   * box came back.
   */
  @Get('peer')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  @Header('Cache-Control', 'no-store')
  async peer(
    @Query(new ZodValidationPipe(MobileLivePeerQuerySchema))
    query: MobileLivePeerQuery,
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileLive.resolveLivePeer(
        tenantId,
        req.user,
        requestIp(req),
        {
          cameraId: query.cameraId,
          agentId: query.agentId,
          resourceId: query.resourceId,
        },
      ),
      req,
    );
  }

  @Post('sessions')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  @Header('Cache-Control', 'no-store')
  async createSession(
    @Body(new ZodValidationPipe(MobileWhepSessionSchema))
    input: MobileWhepSessionInput,
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileLive.issueWhepSession(
        tenantId,
        req.user,
        requestIp(req),
        {
          cameraId: input.cameraId,
          agentId: input.agentId,
          resourceId: input.resourceId,
          surfaceId: input.surfaceId,
          playbackCapabilities: input.playbackCapabilities,
        },
      ),
      req,
    );
  }

  @Post('preview-tickets')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  @Header('Cache-Control', 'no-store')
  async createPreviewTicket(
    @Body(new ZodValidationPipe(MobileSdPreviewTicketSchema))
    input: MobileSdPreviewTicketInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.wsTickets.issue(
        req.user,
        'sd',
        undefined,
        requestIp(req),
        input,
      ),
      req,
    );
  }

  @Post('sd-demand-leases')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async createViewerDemand(
    @Body(new ZodValidationPipe(MobileViewerDemandSchema))
    input: z.infer<typeof MobileViewerDemandSchema>,
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileLive.createViewerDemand(
        tenantId,
        req.user,
        requestIp(req),
        input,
        input.idempotencyKey,
      ),
      req,
    );
  }

  @Patch('sd-demand-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async renewViewerDemand(
    @Param(
      'leaseId',
      new ZodValidationPipe(MobileCompatibilityLeaseParamSchema),
    )
    leaseId: string,
    @Body(
      new ZodValidationPipe(
        z.object({ cloudActive: z.boolean().optional() }).strict(),
      ),
    )
    input: { cloudActive?: boolean },
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileLive.renewViewerDemand(
        tenantId,
        req.user,
        requestIp(req),
        leaseId,
        input.cloudActive,
      ),
      req,
    );
  }

  @Delete('sd-demand-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async releaseViewerDemand(
    @Param(
      'leaseId',
      new ZodValidationPipe(MobileCompatibilityLeaseParamSchema),
    )
    leaseId: string,
    @Body(new ZodValidationPipe(MobileCompatibilityLeaseReleaseSchema))
    input: MobileCompatibilityLeaseReleaseInput,
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileLive.releaseViewerDemand(
        tenantId,
        req.user,
        requestIp(req),
        leaseId,
        input.reason,
      ),
      req,
    );
  }

  @Patch('compatibility-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async renewCompatibilityLease(
    @Param(
      'leaseId',
      new ZodValidationPipe(MobileCompatibilityLeaseParamSchema),
    )
    leaseId: string,
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileLive.renewCompatibilityLease(
        tenantId,
        req.user,
        requestIp(req),
        leaseId,
      ),
      req,
    );
  }

  @Delete('compatibility-leases/:leaseId')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async releaseCompatibilityLease(
    @Param(
      'leaseId',
      new ZodValidationPipe(MobileCompatibilityLeaseParamSchema),
    )
    leaseId: string,
    @Body(new ZodValidationPipe(MobileCompatibilityLeaseReleaseSchema))
    input: MobileCompatibilityLeaseReleaseInput,
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileLive.releaseCompatibilityLease(
        tenantId,
        req.user,
        requestIp(req),
        leaseId,
        input.reason,
      ),
      req,
    );
  }

  @All('whep/*')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async proxyWhep(
    @Tenant() tenantId: string,
    @Req() req: MobileRequest,
    @Res() res: Response,
    @Headers('x-veyviz-stream-token') streamToken: string | undefined,
  ) {
    const method = req.method.toUpperCase();
    if (method !== 'POST' && method !== 'PATCH' && method !== 'DELETE') {
      res.status(405).set('allow', 'POST, PATCH, DELETE').end();
      return;
    }
    const whepMethod = method as 'POST' | 'PATCH' | 'DELETE';
    const result = await this.mobileLive.proxyWhep(
      tenantId,
      req.user,
      requestIp(req),
      req.params[0] ?? '',
      streamToken,
      {
        method: whepMethod,
        body: whepMethod === 'DELETE' ? undefined : await readWhepBody(req),
        accept: req.header('accept') ?? undefined,
        contentType: req.header('content-type') ?? undefined,
        ifMatch: req.header('if-match') ?? undefined,
      },
    );
    res.status(result.status).set('cache-control', 'no-store');
    if (result.contentType) res.set('content-type', result.contentType);
    if (result.etag) res.set('etag', result.etag);
    if (result.location) res.set('location', result.location);
    res.send(result.body);
  }
}

async function readWhepBody(req: Request) {
  if (Buffer.isBuffer(req.body)) return boundedBody(req.body);
  if (typeof req.body === 'string') return boundedBody(Buffer.from(req.body));
  if (
    req.body &&
    typeof req.body === 'object' &&
    Object.keys(req.body).length > 0
  ) {
    throw new BadRequestException('mobile WHEP body must be SDP text');
  }

  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of req) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += value.length;
    if (length > 1_000_000) {
      throw new PayloadTooLargeException(
        'mobile WHEP SDP payload is too large',
      );
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

function boundedBody(value: Buffer) {
  if (value.length > 1_000_000) {
    throw new PayloadTooLargeException('mobile WHEP SDP payload is too large');
  }
  return value;
}
