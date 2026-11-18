import {
  Controller,
  Get,
  Header,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { MediaService } from '../media/media.service';
import { MobileAvailabilityGuard } from './mobile-availability.guard';

type MobileMediaRequest = Request & { user?: RequestUser };
type MediaResult = Awaited<ReturnType<MediaService['streamRecordingClip']>>;

@ApiTags('mobile')
@Controller('api/mobile/v1')
@UseGuards(MobileAvailabilityGuard)
export class MobileMediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get('recordings/:recordingId/clip')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  @Header('Cache-Control', 'no-store')
  async recordingClip(
    @Param('recordingId') recordingId: string,
    @Tenant() tenantId: string,
    @Req() req: MobileMediaRequest,
    @Res() res: Response,
  ) {
    this.pipeMediaResult(
      res,
      await this.mediaService.streamRecordingClip({
        recordingId,
        tenantId,
        user: req.user,
        sourceIp: req.ip ?? req.socket?.remoteAddress,
        rangeHeader: req.headers.range,
      }),
    );
  }

  @Get('recordings/:recordingId/thumbnail')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  @Header('Cache-Control', 'no-store')
  async recordingThumbnail(
    @Param('recordingId') recordingId: string,
    @Tenant() tenantId: string,
    @Req() req: MobileMediaRequest,
    @Res() res: Response,
  ) {
    this.pipeMediaResult(
      res,
      await this.mediaService.streamRecordingThumbnail({
        recordingId,
        tenantId,
        user: req.user,
        sourceIp: req.ip ?? req.socket?.remoteAddress,
      }),
    );
  }

  @Get('alerts/:alertId/preview')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  alertPreview(
    @Param('alertId') alertId: string,
    @Tenant() tenantId: string,
    @Req() req: MobileMediaRequest,
    @Res() res: Response,
    @Query('variant') variant?: string,
  ) {
    return this.alertMedia(variant === 'thumbnail' ? 'thumbnail' : 'preview', alertId, tenantId, req, res);
  }

  @Get('alerts/:alertId/clip')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  alertClip(
    @Param('alertId') alertId: string,
    @Tenant() tenantId: string,
    @Req() req: MobileMediaRequest,
    @Res() res: Response,
  ) {
    return this.alertMedia('clip', alertId, tenantId, req, res);
  }

  @Get('alerts/:alertId/download')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @Header('Cache-Control', 'no-store')
  alertDownload(
    @Param('alertId') alertId: string,
    @Tenant() tenantId: string,
    @Req() req: MobileMediaRequest,
    @Res() res: Response,
  ) {
    return this.alertMedia('download', alertId, tenantId, req, res);
  }

  @Get('plates/:visitId/snapshot')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  @Header('Cache-Control', 'no-store')
  async plateSnapshot(
    @Param('visitId') visitId: string,
    @Query('kind') kind: string | undefined,
    @Tenant() tenantId: string,
    @Req() req: MobileMediaRequest,
    @Res() res: Response,
  ) {
    this.pipeMediaResult(
      res,
      await this.mediaService.streamLprVisitSnapshot({
        visitId,
        kind: kind === 'exit' ? 'exit' : 'entry',
        tenantId,
        user: req.user,
        sourceIp: req.ip ?? req.socket?.remoteAddress,
      }),
    );
  }

  private async alertMedia(
    kind: 'preview' | 'thumbnail' | 'clip' | 'download',
    alertId: string,
    tenantId: string,
    req: MobileMediaRequest,
    res: Response,
  ) {
    this.pipeMediaResult(
      res,
      await this.mediaService.streamAlertMedia({
        alertId,
        kind,
        tenantId,
        user: req.user,
        sourceIp: req.ip ?? req.socket?.remoteAddress,
        rangeHeader: req.headers.range,
      }),
    );
  }

  private pipeMediaResult(res: Response, result: MediaResult) {
    res.status(result.statusCode);
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'no-store');
    if (result.contentLength !== undefined) {
      res.setHeader('Content-Length', String(result.contentLength));
    }
    res.setHeader('Content-Disposition', result.contentDisposition);
    for (const [name, value] of Object.entries(result.headers)) {
      res.setHeader(name, value);
    }
    result.stream.pipe(res);
  }
}
