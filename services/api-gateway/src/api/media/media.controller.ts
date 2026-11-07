import {
  BadRequestException,
  ForbiddenException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { InternalOrServiceClientMediaIngestGuard,consumeAlertIngestMode } from '../../auth/internal-or-service-client-media-ingest.guard';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Roles } from '../../auth/roles.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  AlertIngestDto,
  AlertIngestSchema,
  AlertMediaUploadUrlDto,
  AlertMediaUploadUrlSchema,
  RecordingIngestDto,
  RecordingIngestSchema,
  RecordingMediaUploadUrlDto,
  RecordingMediaUploadUrlSchema,
} from '../../dto/media.dto';
import { MediaService } from './media.service';
import { ForensicsMediaPathSchema } from '@veyviz/contracts';

type MediaResult = Awaited<ReturnType<MediaService['streamAlertMedia']>>;

@ApiTags('media')
@Controller('api/media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get('forensics/:searchId/evidence')
  @Roles('admin', 'viewer')
  @RequirePermission('forensics.searches.read')
  async streamForensicsEvidence(@Param('searchId') searchId: string, @Query('path') path: string,
    @Tenant() tenantId: string, @Req() req: Request & {user?:RequestUser}, @Res() res:Response) {
    let parsed: unknown;
    try { parsed = JSON.parse(path); } catch { throw new BadRequestException('Invalid Forensics evidence path'); }
    const mediaPath = ForensicsMediaPathSchema.safeParse(parsed);
    if (!mediaPath.success) throw new BadRequestException('Invalid Forensics evidence path');
    const result = await this.mediaService.streamForensicsEvidence({searchId, mediaPath:mediaPath.data,
      tenantId, user:req.user, sourceIp:req.ip ?? req.socket?.remoteAddress, rangeHeader:req.headers.range});
    this.pipeMediaResult(res, result);
  }

  @Get('alerts/:alertId/preview')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @ApiOperation({
    summary: 'Stream an alert snapshot through the app media proxy',
  })
  async streamAlertPreview(
    @Param('alertId') alertId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    const result = await this.mediaService.streamAlertMedia({
      alertId,
      kind: 'preview',
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
      rangeHeader: req.headers.range,
    });
    this.pipeMediaResult(res, result);
  }

  @Get('alerts/:alertId/download')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @ApiOperation({ summary: 'Download alert media through the app media proxy' })
  async downloadAlertMedia(
    @Param('alertId') alertId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    const result = await this.mediaService.streamAlertMedia({
      alertId,
      kind: 'download',
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
      rangeHeader: req.headers.range,
    });
    this.pipeMediaResult(res, result);
  }

  @Get('alerts/:alertId/clip')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.alerts.read')
  @ApiOperation({
    summary: 'Stream an alert recording clip through the app media proxy',
  })
  async streamAlertRecordingClip(
    @Param('alertId') alertId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    const result = await this.mediaService.streamAlertMedia({
      alertId,
      kind: 'clip',
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
      rangeHeader: req.headers.range,
    });
    this.pipeMediaResult(res, result);
  }

  @Get('recordings/:recordingId/clip')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  @ApiOperation({
    summary: 'Stream a recording clip through the app media proxy',
  })
  async streamRecordingClip(
    @Param('recordingId') recordingId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    const result = await this.mediaService.streamRecordingClip({
      recordingId,
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
      rangeHeader: req.headers.range,
    });
    this.pipeMediaResult(res, result);
  }

  @Get('recordings/:recordingId/thumbnail')
  @Roles('admin', 'viewer')
  @RequirePermission('recording.files.read')
  @ApiOperation({
    summary:
      'Stream a generated recording thumbnail through the app media proxy',
  })
  async streamRecordingThumbnail(
    @Param('recordingId') recordingId: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    const result = await this.mediaService.streamRecordingThumbnail({
      recordingId,
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
    });
    this.pipeMediaResult(res, result);
  }

  @Get('lpr/visits/:visitId/snapshot')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Stream an LPR visit snapshot through the app media proxy',
  })
  async streamLprVisitSnapshot(
    @Param('visitId') visitId: string,
    @Query('kind') kind: string,
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Res() res: Response,
  ) {
    if (kind !== 'entry' && kind !== 'exit') {
      throw new BadRequestException('kind must be entry or exit');
    }
    res.setHeader('Cache-Control', 'no-store');
    const result = await this.mediaService.streamLprVisitSnapshot({
      visitId,
      kind,
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
    });
    this.pipeMediaResult(res, result);
  }
  @Post('recordings')
  @ApiOperation({ summary: 'Ingest recording metadata and storage pointers' })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestRecording(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(RecordingIngestSchema))
    body: RecordingIngestDto,
  ) {
    return this.mediaService.ingestRecording(body, tenantId);
  }

  @Post('alerts')
  @ApiOperation({ summary: 'Ingest alert snapshot/recording metadata' })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestAlert(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(AlertIngestSchema))
    body: AlertIngestDto,
    @Req() req: Request & {user?:RequestUser},
  ) {
    const mode=consumeAlertIngestMode(req);if(!mode)throw new ForbiddenException('alert_ingest_forbidden');
    if(mode.kind==='client'&&(mode.tenantId!==tenantId||req.user?.tenantId!==mode.tenantId||req.user?.sub!==mode.principalId))throw new ForbiddenException('alert_ingest_forbidden');
    return this.mediaService.ingestAlert(body,tenantId,mode.kind==='client'?{user:req.user,sourceIp:req.ip??req.socket?.remoteAddress}:undefined);
  }

  @Post('alerts/upload-url')
  @ApiOperation({
    summary: 'Issue a short-lived tenant-scoped alert media upload URL',
  })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  createAlertMediaUploadUrl(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(AlertMediaUploadUrlSchema))
    body: AlertMediaUploadUrlDto,
  ) {
    return this.mediaService.createAlertMediaUploadUrl(body, tenantId);
  }

  @Post('recordings/upload-url')
  @ApiOperation({
    summary: 'Issue a short-lived tenant-scoped recording media upload URL',
  })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  createRecordingMediaUploadUrl(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(RecordingMediaUploadUrlSchema))
    body: RecordingMediaUploadUrlDto,
  ) {
    return this.mediaService.createRecordingMediaUploadUrl(body, tenantId);
  }

  private pipeMediaResult(res: Response, result: MediaResult) {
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
}
