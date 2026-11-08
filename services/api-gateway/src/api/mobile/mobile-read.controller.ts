import {
  Body,
  Controller,
  Delete,
  Get,
  Head,
  Header,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  MobileV1ListQuery,
  MobileV1ListQuerySchema,
  MobileV1AnalyticsQuery,
  MobileV1AnalyticsQuerySchema,
  MobileV1AlertQuery,
  MobileV1AlertQueryHttpSchema,
  MobileV1AlertAggregateQuery,
  MobileV1AlertAggregateQueryHttpSchema,
  MobileV1LprQuery,
  MobileV1LprQuerySchema,
  MobileV1LprSearchInput,
  MobileV1LprSearchSchema,
  MobileV1LprHistoryInput,
  MobileV1LprHistorySchema,
  MobileV1LprPlateHistoryInput,
  MobileV1LprPlateHistorySchema,
  MobileV1LprTriageInput,
  MobileV1LprTriageSchema,
  MobileV1NotificationListQuery,
  MobileV1NotificationListQuerySchema,
  MobileV1NotificationResolveInput,
  MobileV1NotificationResolveSchema,
  MobileV1NotificationsReadAllInput,
  MobileV1NotificationsReadAllSchema,
  MobileV1NotificationsReadInput,
  MobileV1NotificationsReadSchema,
  MobileV1AlertAcknowledgeInput,
  MobileV1AlertAcknowledgeSchema,
  MobileV1RecordingExportInput,
  MobileV1RecordingExportSchema,
  MobileV1RecordingQuery,
  MobileV1RecordingQuerySchema,
  MobileV1PushDeviceInput,
  MobileV1PushDeviceSchema,
  MobileV1DeviceListQuery,
  MobileV1DeviceListQuerySchema,
  MobileV1PreferencesUpdateInput,
  MobileV1PreferencesUpdateSchema,
  MobileV1SelectedSiteUpdateInput,
  MobileV1SelectedSiteUpdateSchema,
} from '@veyviz/contracts';
import type { Response } from 'express';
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
import { MobileReadService } from './mobile-read.service';
import { MobileRecordingExportProxyService } from './mobile-recording-export-proxy.service';

@ApiTags('mobile')
@Controller('api/mobile/v1')
@UseGuards(MobileAvailabilityGuard)
export class MobileReadController {
  constructor(
    private readonly mobileRead: MobileReadService,
    private readonly recordingExportProxy: MobileRecordingExportProxyService,
  ) {}

  @Get('me')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async me(@Req() req: MobileRequest) {
    return mobileEnvelope(
      await this.mobileRead.me(req.user, requestIp(req), req.id),
      req,
    );
  }

  @Get('preferences')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async preferences(@Tenant() tenantId: string, @Req() req: MobileRequest) {
    return mobileEnvelope(
      await this.mobileRead.preferences(
        tenantId,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('preferences')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async updatePreferences(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MobileV1PreferencesUpdateSchema))
    input: MobileV1PreferencesUpdateInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.updatePreferences(
        tenantId,
        input,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('preferences/site')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async selectPreferenceSite(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MobileV1SelectedSiteUpdateSchema))
    input: MobileV1SelectedSiteUpdateInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.selectPreferenceSite(
        tenantId,
        input,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Get('sites')
  @Roles('admin', 'viewer')
  @RequirePermission('topology.sites.read')
  @Header('Cache-Control', 'private, max-age=30')
  async sites(@Tenant() tenantId: string, @Req() req: MobileRequest) {
    return mobileEnvelope(
      await this.mobileRead.sites(tenantId, req.user, requestIp(req), req.id),
      req,
    );
  }

  @Get('notifications')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  async notifications(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1NotificationListQuerySchema))
    query: MobileV1NotificationListQuery,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.notifications(
        tenantId,
        query,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('notifications/read')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  async markNotificationsRead(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MobileV1NotificationsReadSchema))
    input: MobileV1NotificationsReadInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.markNotificationsRead(
        tenantId,
        input,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('notifications/read-all')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  async markAllNotificationsRead(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MobileV1NotificationsReadAllSchema))
    input: MobileV1NotificationsReadAllInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.markAllNotificationsRead(
        tenantId,
        input,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('notifications/resolve')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  async resolveNotification(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MobileV1NotificationResolveSchema))
    input: MobileV1NotificationResolveInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.resolveNotification(
        tenantId,
        input,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Get('devices')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  async devices(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1DeviceListQuerySchema))
    query: MobileV1DeviceListQuery,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.listPushDevices(
        tenantId,
        query.limit,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('devices')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  async registerDevice(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MobileV1PushDeviceSchema))
    device: MobileV1PushDeviceInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.registerPushDevice(
        tenantId,
        device,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('devices/:deviceId/unregister')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  async unregisterDevice(
    @Tenant() tenantId: string,
    @Param('deviceId') deviceId: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.unregisterPushDevice(
        tenantId,
        deviceId,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Get('dashboard')
  @Roles('admin', 'viewer')
  @RequirePermission('dashboard.snapshots.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async dashboard(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1ListQuerySchema))
    query: MobileV1ListQuery,
    @Req() req: MobileRequest,
  ) {
    const data = await this.mobileRead.dashboard(
      tenantId,
      query,
      req.user,
      requestIp(req),
      req.id,
    );
    return mobileEnvelope(data, req, { warnings: data.warnings });
  }

  @Get('analytics')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.kpis.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async analytics(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1AnalyticsQuerySchema))
    query: MobileV1AnalyticsQuery,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.analytics(
        tenantId,
        query,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Get('cameras')
  @Roles('admin', 'viewer')
  @RequirePermission('camera.registry.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async cameras(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1ListQuerySchema))
    query: MobileV1ListQuery,
    @Req() req: MobileRequest,
  ) {
    const result = await this.mobileRead.cameras(
      tenantId,
      query,
      req.user,
      requestIp(req),
      req.id,
    );
    return mobileEnvelope(result.rows, req, pageMeta(query, result.meta));
  }

  @Get('alerts')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async alerts(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1AlertQueryHttpSchema))
    query: MobileV1AlertQuery,
    @Req() req: MobileRequest,
  ) {
    const result = await this.mobileRead.alerts(
      tenantId,
      query,
      req.user,
      requestIp(req),
      req.id,
    );
    return mobileEnvelope(result.rows, req, pageMeta(query, result.meta));
  }

  @Get('alerts/aggregate')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async alertAggregate(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1AlertAggregateQueryHttpSchema))
    query: MobileV1AlertAggregateQuery,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.alertAggregate(
        tenantId,
        query,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Get('alerts/:id')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async alertDetail(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.alertDetail(
        tenantId,
        id,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('alerts/:id/acknowledge')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.write')
  @Header('Cache-Control', 'no-store')
  async acknowledgeAlert(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MobileV1AlertAcknowledgeSchema))
    input: MobileV1AlertAcknowledgeInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.acknowledgeAlert(tenantId, id, input, req.user, {
        sourceIp: requestIp(req),
        requestId: req.id,
        userAgent: req.get('user-agent'),
      }),
      req,
    );
  }

  @Get('recordings')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async recordings(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1RecordingQuerySchema))
    query: MobileV1RecordingQuery,
    @Req() req: MobileRequest,
  ) {
    const result = await this.mobileRead.recordings(
      tenantId,
      query,
      req.user,
      requestIp(req),
      req.id,
    );
    return mobileEnvelope(result.rows, req, pageMeta(query, result.meta));
  }

  @Delete('recordings/:id')
  @Roles('admin')
  @RequirePermission('recording.files.delete')
  @Header('Cache-Control', 'no-store')
  async deleteRecording(@Tenant() tenantId: string, @Param('id') id: string, @Req() req: MobileRequest) {
    return mobileEnvelope(await this.mobileRead.deleteRecording(tenantId, id, req.user, requestIp(req),
      typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : undefined), req);
  }

  @Get('recordings/:id')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async recordingDetail(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.recordingDetail(
        tenantId,
        id,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Post('recordings/:id/exports')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  @Header('Cache-Control', 'no-store')
  async requestRecordingExport(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MobileV1RecordingExportSchema))
    input: MobileV1RecordingExportInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.requestRecordingExport(
        tenantId,
        id,
        input.idempotencyKey,
        req.user,
        requestIp(req),
        req.id,
        input.selectedInterval,
      ),
      req,
    );
  }

  @Get('recording-exports/:id')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  @Header('Cache-Control', 'no-store')
  async recordingExport(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.recordingExport(
        tenantId,
        id,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Get('recording-exports/:id/content')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async recordingExportContent(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: MobileRequest,
    @Res() response: Response,
  ) {
    await this.recordingExportProxy.stream({
      tenantId,
      jobId: id,
      user: req.user,
      request: req,
      response,
      headOnly: false,
    });
  }

  @Head('recording-exports/:id/content')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.signed_urls.export')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async recordingExportContentHead(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: MobileRequest,
    @Res() response: Response,
  ) {
    await this.recordingExportProxy.stream({
      tenantId,
      jobId: id,
      user: req.user,
      request: req,
      response,
      headOnly: true,
    });
  }

  @Get('lpr/visits')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async lprVisits(
    @Tenant() tenantId: string,
    @Query(new ZodValidationPipe(MobileV1LprQuerySchema))
    query: MobileV1LprQuery,
    @Req() req: MobileRequest,
  ) {
    const result = await this.mobileRead.lprVisits(
      tenantId,
      query,
      req.user,
      requestIp(req),
      req.id,
    );
    return mobileEnvelope(result.rows, req, pageMeta(query, result.meta));
  }

  @Post('lpr/visits/:id/history')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async lprVisitHistory(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MobileV1LprHistorySchema))
    query: MobileV1LprHistoryInput,
    @Req() req: MobileRequest,
  ) {
    const result = await this.mobileRead.lprVisitHistory(
      tenantId,
      id,
      query,
      req.user,
      requestIp(req),
      req.id,
    );
    return mobileEnvelope(result.rows, req, {
      ...result.meta,
      page: query.page,
      limit: query.limit,
    });
  }

  @Post('lpr/visits/search')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async lprSearch(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MobileV1LprSearchSchema))
    query: MobileV1LprSearchInput,
    @Req() req: MobileRequest,
  ) {
    const result = await this.mobileRead.lprSearch(
      tenantId,
      query,
      req.user,
      requestIp(req),
      req.id,
    );
    return mobileEnvelope(result.rows, req, pageMeta(query, result.meta));
  }

  @Post('lpr/plates/history')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async lprPlateHistory(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(MobileV1LprPlateHistorySchema))
    query: MobileV1LprPlateHistoryInput,
    @Req() req: MobileRequest,
  ) {
    const result = await this.mobileRead.lprPlateHistory(
      tenantId,
      query,
      req.user,
      requestIp(req),
      req.id,
    );
    return mobileEnvelope(result.rows, req, pageMeta(query, result.meta));
  }

  @Post('lpr/hits/:id/triage')
  @Roles('admin', 'viewer')
  @RequirePermission('lpr.visits.annotate')
  @Header('Cache-Control', 'no-store')
  async lprTriage(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MobileV1LprTriageSchema))
    input: MobileV1LprTriageInput,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.lprTriage(
        tenantId,
        id,
        input,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }

  @Get('lpr/visits/:id')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async lprVisit(
    @Tenant() tenantId: string,
    @Param('id') id: string,
    @Req() req: MobileRequest,
  ) {
    return mobileEnvelope(
      await this.mobileRead.lprVisit(
        tenantId,
        id,
        req.user,
        requestIp(req),
        req.id,
      ),
      req,
    );
  }
}

function pageMeta(
  query: { page: number; limit: number },
  meta: Record<string, unknown>,
) {
  return {
    page: query.page,
    limit: query.limit,
    total: typeof meta.total === 'number' ? meta.total : undefined,
    aggregate:
      meta.aggregate && typeof meta.aggregate === 'object'
        ? meta.aggregate
        : undefined,
    contractVersion:
      meta.contractVersion === 'mobile.v1.p0'
        ? meta.contractVersion
        : undefined,
    p0: Array.isArray(meta.p0) ? meta.p0 : undefined,
    p0State:
      meta.p0State && typeof meta.p0State === 'object'
        ? meta.p0State
        : undefined,
  };
}
