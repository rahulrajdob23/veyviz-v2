import {GenericObservationSignedRequestSchema} from '@veyviz/contracts/dist/generic-observation-checkpoint-v1';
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
import { pipeline } from 'node:stream/promises';
import { ForensicsMediaPathSchema } from '@veyviz/contracts';

type MediaResult = Awaited<ReturnType<MediaService['streamAlertMedia']>> & { headOnly?: boolean };

@ApiTags('media')
@Controller('api/media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) {}

  @Get('lpr/recognitions/:eventId/snapshot')
  @Roles('admin', 'viewer')
  @RequirePermission('analytics.lnpr.read')
  async streamLprRecognitionSnapshot(@Param('eventId') eventId: string, @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser }, @Res() res: Response) {
    return this.serveMedia(req, res, signal => this.mediaService.streamLprRecognitionSnapshot({ eventId, tenantId,
      user: req.user, sourceIp: req.ip ?? req.socket?.remoteAddress, rangeHeader: req.headers.range, signal }));
  }

  @Get('forensics/:searchId/evidence')
  @Roles('admin', 'viewer')
  @RequirePermission('forensics.searches.read')
  async streamForensicsEvidence(@Param('searchId') searchId: string, @Query('path') path: string,
    @Tenant() tenantId: string, @Req() req: Request & {user?:RequestUser}, @Res() res:Response) {
    let parsed: unknown;
    try { parsed = JSON.parse(path); } catch { throw new BadRequestException('Invalid Forensics evidence path'); }
    const mediaPath = ForensicsMediaPathSchema.safeParse(parsed);
    if (!mediaPath.success) throw new BadRequestException('Invalid Forensics evidence path');
    return this.serveMedia(req, res, signal => this.mediaService.streamForensicsEvidence({searchId, mediaPath:mediaPath.data,
      tenantId, user:req.user, sourceIp:req.ip ?? req.socket?.remoteAddress, rangeHeader:req.headers.range, signal }));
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
    return this.serveMedia(req, res, signal => this.mediaService.streamAlertMedia({
      alertId,
      kind: 'preview',
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
      rangeHeader: req.headers.range, signal }));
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
    return this.serveMedia(req, res, signal => this.mediaService.streamAlertMedia({
      alertId,
      kind: 'download',
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
      rangeHeader: req.headers.range, signal }));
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
    return this.serveMedia(req, res, signal => this.mediaService.streamAlertMedia({
      alertId,
      kind: 'clip',
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
      rangeHeader: req.headers.range, signal }));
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
    return this.serveMedia(req, res, signal => this.mediaService.streamRecordingClip({
      recordingId,
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress,
      rangeHeader: req.headers.range, ...(req.method === 'HEAD' ? { headOnly: true } : {}), signal }));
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
    return this.serveMedia(req, res, signal => this.mediaService.streamRecordingThumbnail({
      recordingId,
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress, signal }));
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
    return this.serveMedia(req, res, signal => this.mediaService.streamLprVisitSnapshot({
      visitId,
      kind,
      tenantId,
      user: req.user,
      sourceIp: req.ip ?? req.socket?.remoteAddress, signal }));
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

  @Post('alerts/observations')
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingestObservation(@Tenant() tenantId:string,@Body(new ZodValidationPipe(GenericObservationSignedRequestSchema)) body:unknown,@Req() req:Request & {user?:RequestUser}){
    const mode=consumeAlertIngestMode(req);if(!mode||mode.kind!=='client'||mode.tenantId!==tenantId||req.user?.tenantId!==tenantId||req.user?.sub!==mode.principalId)throw new ForbiddenException('generic_observation_forbidden');
    return this.mediaService.ingestObservation(body,tenantId,{user:req.user,sourceIp:req.ip??req.socket?.remoteAddress});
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

  private async serveMedia(req: Request, res: Response, open: (signal: AbortSignal) => Promise<MediaResult>) {
    const abort = new AbortController();
    let stream: MediaResult['stream'] | undefined;
    const close = () => { abort.abort(); stream?.destroy(); };
    req.once('aborted', close); res.once('close', close);
    if (req.aborted || res.destroyed) close();
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (abort.signal.aborted) return;
      const result = await open(abort.signal);
      stream = result.stream;
      if (abort.signal.aborted || res.destroyed) { stream.destroy(); return; }
      res.status(result.statusCode);
      res.setHeader('Content-Type', result.contentType);
      if (result.contentLength !== undefined) res.setHeader('Content-Length', String(result.contentLength));
      res.setHeader('Content-Disposition', result.contentDisposition);
      for (const [name, value] of Object.entries(result.headers)) res.setHeader(name, value);
      if (result.headOnly) { stream.destroy(); res.end(); return; }
      try { await pipeline(stream, res, { signal: abort.signal }); }
      catch { stream.destroy(); if (!res.destroyed) res.destroy(); }
    } catch (error) { if (!abort.signal.aborted) throw error; }
    finally { req.off('aborted', close); res.off('close', close); }
  }
}
