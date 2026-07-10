import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Options,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { getRequestAuditMetadata } from '../../common/request-audit';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  MobileRouteRateLimiter,
  mergeMobileMeta,
  mobileBackendPending,
} from './mobile-api-foundation';
import { MobileAnalyticsSummaryService } from './mobile-analytics-summary.service';
import {
  MobileCameraGroupsQuerySchema,
  type MobileCameraGroupsQuery,
} from './mobile-camera-groups.schemas';
import { MobileCameraGroupsService } from './mobile-camera-groups.service';
import { MobileFeatureFlagsService } from './mobile-feature-flags.service';
import { MobileOperationsService } from './mobile-operations.service';
import { MobileRecordingPlaybackService } from './mobile-recording-playback.service';
import { MobileRecordingExportsService } from './mobile-recording-exports.service';
import { MobileStreamTokenService } from './mobile-stream-token.service';
import { MobileWhepProxyService } from './mobile-whep-proxy.service';

type MobileMediaResult = Awaited<
  ReturnType<MobileRecordingPlaybackService['streamPlaybackClip']>
>;

@ApiTags('mobile')
@Controller('api/mobile/v1')
export class MobileOperationsController {
  private readonly sensitiveRouteLimiter = new MobileRouteRateLimiter();

  constructor(
    private readonly mobileOps: MobileOperationsService,
    private readonly mobileCameraGroups: MobileCameraGroupsService,
    private readonly mobileStreamTokens: MobileStreamTokenService,
    private readonly mobileRecordingExports: MobileRecordingExportsService,
    private readonly mobileAnalytics: MobileAnalyticsSummaryService,
    private readonly mobileFlags: MobileFeatureFlagsService,
    private readonly mobileRecordingPlayback?: MobileRecordingPlaybackService,
    private readonly mobileWhepProxy?: MobileWhepProxyService,
  ) {}

  @Get('alerts')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  async alerts(
    @Query() query: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileOps.listAlerts(
        query,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('alerts/:id')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  async alert(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileOps.alertDetail(id, tenantId, req.user, audit.sourceIp),
      req,
    );
  }

  @Post('alerts/:id/acknowledge')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.write')
  async acknowledgeAlert(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'alerts.acknowledge', limit: 30, windowMs: 60_000 },
      req,
      [tenantId, id],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileOps.acknowledgeAlert(
        id,
        body,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('cameras')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.registry.read')
  async cameras(
    @Query() query: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileOps.listCameras(
        query,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('live/groups')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.registry.read')
  async liveGroups(
    @Query(new ZodValidationPipe(MobileCameraGroupsQuerySchema))
    query: MobileCameraGroupsQuery,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileCameraGroups.liveGroups(
        query,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('cameras/:id')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.registry.read')
  async camera(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileOps.cameraDetail(id, tenantId, req.user, audit.sourceIp),
      req,
    );
  }

  @Post('cameras/:id/stream-token')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async streamToken(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'cameras.streamToken', limit: 60, windowMs: 60_000 },
      req,
      [tenantId, id],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_STREAM_TOKEN_ENABLED')) {
      return mergeMobileMeta(
        {
          data: null,
          error: {
            code: 'MOBILE_ACTION_BACKEND_PENDING',
            message: 'Mobile stream token issuance is disabled.',
            retryable: false,
          },
          meta: {},
        },
        req,
      );
    }
    return mergeMobileMeta(
      await this.mobileStreamTokens.issue(
        id,
        body ?? {},
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Options('cameras/:id/whep')
  @Header('Cache-Control', 'no-store')
  mobileWhepOptions(@Res() res: Response) {
    res
      .status(204)
      .setHeader('Allow', 'OPTIONS, POST, PATCH, DELETE')
      .setHeader('Cache-Control', 'no-store')
      .send();
  }

  @Post('cameras/:id/whep')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async mobileWhepOffer(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    await this.proxyMobileWhep(id, undefined, tenantId, req, res);
  }

  @Patch('cameras/:id/whep/sessions/:sessionId')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async mobileWhepSessionPatch(
    @Param('id') id: string,
    @Param('sessionId') sessionId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    await this.proxyMobileWhep(id, sessionId, tenantId, req, res);
  }

  @Delete('cameras/:id/whep/sessions/:sessionId')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.streams.read')
  async mobileWhepSessionDelete(
    @Param('id') id: string,
    @Param('sessionId') sessionId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    await this.proxyMobileWhep(id, sessionId, tenantId, req, res);
  }

  @Get('recordings')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  async recordings(
    @Query() query: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileOps.listRecordings(
        query,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('recordings/:id')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  async recording(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    return mergeMobileMeta(
      await this.mobileOps.recordingDetail(
        id,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Post('recordings/:id/playback-token')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  async recordingPlaybackToken(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'recordings.playbackToken', limit: 60, windowMs: 60_000 },
      req,
      [tenantId, id],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileRecordingPlayback) {
      return mergeMobileMeta(
        mobileBackendPending('Mobile recording playback is not configured.'),
        req,
      );
    }
    return mergeMobileMeta(
      await this.mobileRecordingPlayback.issuePlaybackToken(
        id,
        body ?? {},
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('recordings/:id/playback/clip')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  async recordingPlaybackClip(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'recordings.playbackClip', limit: 60, windowMs: 60_000 },
      req,
      [tenantId, id],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileRecordingPlayback) {
      const pending = mergeMobileMeta(
        mobileBackendPending('Mobile recording playback is not configured.'),
        req,
      );
      res.status(503).json(pending);
      return;
    }
    const result = await this.mobileRecordingPlayback.streamPlaybackClip({
      recordingId: id,
      tenantId,
      user: req.user,
      sourceIp: audit.sourceIp,
      rangeHeader: req.headers.range,
      playbackToken: headerValue(req.headers['x-veyviz-mobile-playback-token']),
    });
    this.pipeMediaResult(res, result);
  }

  @Post('recordings/:id/export')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  async exportRecording(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'recordings.export', limit: 10, windowMs: 60_000 },
      req,
      [tenantId, id],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_RECORDING_EXPORT_ENABLED')) {
      return mergeMobileMeta(this.mobileOps.exportRecording(id), req);
    }
    return mergeMobileMeta(
      await this.mobileRecordingExports.requestExport(
        id,
        body ?? {},
        tenantId,
        req.user,
        {
          requestId: audit.requestId,
          sourceIp: audit.sourceIp,
          userAgent: audit.userAgent,
        },
      ),
      req,
    );
  }

  @Get('recordings/:id/exports/:jobId')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  async recordingExportStatus(
    @Param('id') id: string,
    @Param('jobId') jobId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_RECORDING_EXPORT_ENABLED')) {
      return mergeMobileMeta(this.mobileOps.exportRecording(id), req);
    }
    return mergeMobileMeta(
      await this.mobileRecordingExports.getExportStatus(
        id,
        jobId,
        tenantId,
        req.user,
        {
          requestId: audit.requestId,
          sourceIp: audit.sourceIp,
          userAgent: audit.userAgent,
        },
      ),
      req,
    );
  }

  @Post('recordings/:id/exports/:jobId/download-token')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  async recordingExportDownloadToken(
    @Param('id') id: string,
    @Param('jobId') jobId: string,
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'recordings.exportDownloadToken', limit: 30, windowMs: 60_000 },
      req,
      [tenantId, id, jobId],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_RECORDING_EXPORT_ENABLED')) {
      return mergeMobileMeta(this.mobileOps.exportRecording(id), req);
    }
    return mergeMobileMeta(
      await this.mobileRecordingExports.issueDownloadToken(
        id,
        jobId,
        body ?? {},
        tenantId,
        req.user,
        {
          requestId: audit.requestId,
          sourceIp: audit.sourceIp,
          userAgent: audit.userAgent,
        },
      ),
      req,
    );
  }

  @Get('recordings/:id/exports/:jobId/download')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  async recordingExportDownload(
    @Param('id') id: string,
    @Param('jobId') jobId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'recordings.exportDownload', limit: 30, windowMs: 60_000 },
      req,
      [tenantId, id, jobId],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_RECORDING_EXPORT_ENABLED')) {
      res
        .status(503)
        .json(mergeMobileMeta(this.mobileOps.exportRecording(id), req));
      return;
    }
    const result = await this.mobileRecordingExports.streamCompletedExport({
      recordingId: id,
      jobId,
      tenantId,
      user: req.user,
      sourceIp: audit.sourceIp,
      userAgent: audit.userAgent,
      requestId: audit.requestId,
      rangeHeader: req.headers.range,
      exportToken: headerValue(
        req.headers['x-veyviz-mobile-export-download-token'],
      ),
    });
    this.pipeMediaResult(res, result);
  }

  @Get('lnpr/visits')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async lnprVisits(
    @Query() query: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_LNPR_ENABLED')) {
      return mergeMobileMeta(
        mobileBackendPending('Mobile LNPR is disabled.'),
        req,
      );
    }
    return mergeMobileMeta(
      await this.mobileOps.listLnprVisits(
        query,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('lnpr/visits/:id')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async lnprVisit(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_LNPR_ENABLED')) {
      return mergeMobileMeta(
        mobileBackendPending('Mobile LNPR is disabled.'),
        req,
      );
    }
    return mergeMobileMeta(
      await this.mobileOps.lnprVisitDetail(
        id,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Post('lnpr/plates/history')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async plateHistoryByBody(
    @Body() body: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_LNPR_ENABLED')) {
      return mergeMobileMeta(
        mobileBackendPending('Mobile LNPR is disabled.'),
        req,
      );
    }
    const plateText =
      typeof body?.plateText === 'string' ? body.plateText.trim() : '';
    if (!plateText) {
      return mergeMobileMeta(
        {
          data: null,
          error: {
            code: 'MOBILE_VALIDATION_FAILED',
            message: 'plateText is required.',
            retryable: false,
          },
          meta: {},
        },
        req,
      );
    }
    return mergeMobileMeta(
      await this.mobileOps.plateHistory(
        plateText,
        body ?? {},
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('occupancy/summary')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.floor_traffic.read')
  async occupancySummary(
    @Query() query: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_OCCUPANCY_ANALYTICS_ENABLED')) {
      return mergeMobileMeta(
        mobileBackendPending('Mobile occupancy analytics are disabled.'),
        req,
      );
    }
    return mergeMobileMeta(
      await this.mobileAnalytics.occupancySummary(
        query,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Get('analytics/overview')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.infrastructure.read')
  async analyticsOverview(
    @Query() query: Record<string, unknown>,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_OPERATIONS_ANALYTICS_ENABLED')) {
      return mergeMobileMeta(
        mobileBackendPending('Mobile operations analytics are disabled.'),
        req,
      );
    }
    return mergeMobileMeta(
      await this.mobileAnalytics.operationsOverview(
        query,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  @Post('lnpr/hits/:id/triage')
  @Header('Cache-Control', 'no-store')
  @Roles('admin', 'viewer')
  @RequirePermission('lpr.visits.annotate')
  async triageLnprHit(
    @Param('id') id: string,
    @Tenant() tenantId: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request & { user?: RequestUser },
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'lnpr.triage', limit: 30, windowMs: 60_000 },
      req,
      [tenantId, id],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_LNPR_ENABLED')) {
      return mergeMobileMeta(
        mobileBackendPending('Mobile LNPR is disabled.'),
        req,
      );
    }
    return mergeMobileMeta(
      await this.mobileOps.triageLnprHit(
        id,
        body,
        tenantId,
        req.user,
        audit.sourceIp,
      ),
      req,
    );
  }

  private pipeMediaResult(res: Response, result: MobileMediaResult) {
    res.status(result.statusCode);
    res.setHeader('Content-Type', result.contentType);
    if (result.contentLength !== undefined) {
      res.setHeader('Content-Length', String(result.contentLength));
    }
    res.setHeader('Content-Disposition', result.contentDisposition);
    for (const [name, value] of Object.entries(result.headers)) {
      res.setHeader(name, value);
    }
    result.stream.pipe(res);
  }

  private async proxyMobileWhep(
    cameraId: string,
    sessionId: string | undefined,
    tenantId: string,
    req: Request & { user?: RequestUser },
    res: Response,
  ) {
    const audit = getRequestAuditMetadata(req);
    this.sensitiveRouteLimiter.assertAllowed(
      { route: 'cameras.whep', limit: 60, windowMs: 60_000 },
      req,
      [tenantId, cameraId, sessionId],
    );
    this.mobileFlags.assertApiEnabled(tenantId, audit.requestId);
    if (!this.mobileFlags.isEnabled('MOBILE_STREAM_TOKEN_ENABLED')) {
      res
        .status(503)
        .json(
          mergeMobileMeta(
            mobileBackendPending('Mobile stream proxy is disabled.'),
            req,
          ),
        );
      return;
    }
    if (!this.mobileWhepProxy) {
      res
        .status(503)
        .json(
          mergeMobileMeta(
            mobileBackendPending('Mobile stream proxy is not configured.'),
            req,
          ),
        );
      return;
    }
    const result = await this.mobileWhepProxy.proxy({
      cameraId,
      sessionId,
      tenantId,
      user: req.user,
      sourceIp: audit.sourceIp,
      req,
    });
    res.status(result.statusCode);
    for (const [name, value] of Object.entries(result.headers)) {
      res.setHeader(name, value);
    }
    res.send(result.body);
  }
}

function headerValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}
