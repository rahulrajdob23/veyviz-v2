import { Controller, Get, Head, HttpException, NotFoundException, Optional, Param, Req, Res, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { RecordingsService } from '../../services/recordings.service';
import { PrivateObjectRangeError, StorageService } from '../../services/storage.service';
import { RecordingStorageError, type StoredRecordingObject } from '../../storage/object-storage';
import { RecordingExportInternalHttpGuard } from '../recording-exports/recording-export-internal-http.controller';

@Controller('internal/recordings')
@UseGuards(RecordingExportInternalHttpGuard)
export class RecordingContentInternalHttpController {
  constructor(private readonly recordings: RecordingsService, @Optional() private readonly storage?: StorageService) {}
  @Head(':id/content')
  async head(@Param('id') id: string, @Req() request: Request, @Res() response: Response) {
    const tenant = single(request, 'x-veyviz-tenant-id'), camera = single(request, 'x-veyviz-camera-id');
    if (!tenant || !camera || tenant.length > 256 || camera.length > 256 || !id || id.length > 256) throw new NotFoundException('Recording not found');
    if (request.aborted || response.destroyed) return;
    if (!this.storage) throw new ServiceUnavailableException('Recording source unavailable');
    try {
      const metadata = await this.recordings.getMediaMetadata(id, tenant, [camera]);
      if (metadata.tenantId !== tenant || metadata.cameraId !== camera || !metadata.objectKey) throw new NotFoundException('Recording not found');
      const reference: StoredRecordingObject = 'storedObject' in metadata && metadata.storedObject ? metadata.storedObject : {
        tenantId: tenant, cameraId: camera, owner: 'recordings' as const, bucketName: metadata.bucket, objectKey: metadata.objectKey,
      };
      if (reference.tenantId !== tenant || reference.cameraId !== camera || reference.objectKey !== metadata.objectKey || reference.owner !== 'recordings' ||
        (!reference.bindingId && !reference.bucketName)) throw new NotFoundException('Recording source binding unavailable');
      if (request.aborted || response.destroyed) return;
      const facts = await this.storage.readStoredObjectMetadata(reference);
      if (!Number.isSafeInteger(facts.sizeBytes) || facts.sizeBytes <= 0 || facts.contentType !== 'video/mp4') throw new ServiceUnavailableException('Recording source facts unavailable');
      if (request.aborted || response.destroyed) return;
      response.status(200); response.setHeader('Cache-Control', 'private, no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('Content-Type', facts.contentType);
      response.setHeader('Content-Length', String(facts.sizeBytes)); response.setHeader('Accept-Ranges', 'bytes');
      if (facts.etag) response.setHeader('ETag', facts.etag);
      response.end();
    } catch (error) {
      if (error instanceof RecordingStorageError && error.code === 'STORAGE_OBJECT_MISSING') throw new NotFoundException('Recording media unavailable');
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Recording source unavailable');
    }
  }
  @Get(':id/content')
  async get(@Param('id') id: string, @Req() request: Request, @Res() response: Response) {
    const tenant = single(request, 'x-veyviz-tenant-id');
    const camera = single(request, 'x-veyviz-camera-id');
    if (!tenant || !camera || tenant.length > 256 || camera.length > 256 || !id || id.length > 256) throw new NotFoundException('Recording not found');
    const range = single(request, 'range');
    if (range && range.length > 256) throw new NotFoundException('Recording range unavailable');
    if (request.aborted || response.destroyed) return;
    const abort = new AbortController();
    const close = () => abort.abort();
    request.once('aborted', close); response.once('close', close);
    try {
      const media = await this.recordings.openOwnedMedia(id, tenant, [camera], range, abort.signal);
      if (abort.signal.aborted || response.destroyed) { media.stream.destroy(); return; }
      response.status(media.statusCode);
      response.setHeader('Cache-Control', 'private, no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Content-Type', media.contentType);
      response.setHeader('Content-Length', String(media.contentLength));
      response.setHeader('Accept-Ranges', media.acceptRanges);
      if (media.contentRange) response.setHeader('Content-Range', media.contentRange);
      if (media.etag) response.setHeader('ETag', media.etag);
      try { await pipeline(media.stream, response, { signal: abort.signal }); } catch { media.stream.destroy(); if (!response.destroyed) response.destroy(); }
    } catch (error) {
      if (error instanceof PrivateObjectRangeError) { response.status(416); response.setHeader('Content-Range', error.contentRange); response.end(); return; }
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Recording source unavailable');
    } finally { request.off('aborted', close); response.off('close', close); }
  }
}
function single(request: Request, name: string) {
  let count = 0;
  for (let i = 0; i < (request.rawHeaders?.length ?? 0); i += 2) if (request.rawHeaders[i]?.toLowerCase() === name) count++;
  const value = request.headers[name];
  if (count > 1 || Array.isArray(value)) throw new NotFoundException('Recording request unavailable');
  return typeof value === 'string' ? value.trim() : undefined;
}
