import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Head,
  HttpException,
  Injectable,
  NotFoundException,
  Param,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { PrivateObjectRangeError } from '../../services/storage.service';
import { requireInternalServiceToken } from '../internal-auth';
import { RecordingExportsDomainService } from './recording-exports.service';

const INTERNAL_TOKEN_HEADER = 'x-internal-token';
const TENANT_HEADER = 'x-veyviz-tenant-id';
const PRINCIPAL_HEADER = 'x-veyviz-principal-id';
const CAMERA_SCOPE_HEADER = 'x-veyviz-allowed-camera-ids';
const NOT_FOUND_MESSAGE = 'recording export job not found';

@Injectable()
export class RecordingExportInternalHttpGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    setPrivateResponseHeaders(response);
    const internalToken = singleHeader(request, INTERNAL_TOKEN_HEADER);
    requireInternalServiceToken({ internalToken }, 'recordings service');
    return true;
  }
}

@Controller('internal/mobile/v1/recording-exports')
@UseGuards(RecordingExportInternalHttpGuard)
export class RecordingExportInternalHttpController {
  constructor(private readonly exports: RecordingExportsDomainService) {}

  @Head(':jobId/content')
  head(@Param('jobId') jobId: string, @Req() request: Request, @Res() response: Response) {
    return this.serve(jobId, request, response, true);
  }

  @Get(':jobId/content')
  get(@Param('jobId') jobId: string, @Req() request: Request, @Res() response: Response) {
    return this.serve(jobId, request, response, false);
  }

  private async serve(jobId: string, request: Request, response: Response, headOnly: boolean) {
    setPrivateResponseHeaders(response);
    const rangeHeader = rangeHeaderValue(request);
    try {
      const download = await this.exports.download({
        internalToken: requiredHeader(request, INTERNAL_TOKEN_HEADER),
        tenantId: requiredHeader(request, TENANT_HEADER),
        principalId: requiredHeader(request, PRINCIPAL_HEADER),
        allowedCameraIds: allowedCameraIds(request),
        jobId,
        rangeHeader,
      });
      response.status(download.statusCode);
      response.setHeader('Content-Length', String(download.contentLength));
      response.setHeader('Content-Type', download.contentType);
      response.setHeader('Accept-Ranges', download.acceptRanges);
      if (download.contentRange) response.setHeader('Content-Range', download.contentRange);
      if (download.etag) response.setHeader('ETag', download.etag);

      if (headOnly) {
        download.stream.destroy();
        response.end();
        return;
      }

      try {
        await pipeline(download.stream, response);
      } catch {
        download.stream.destroy();
        if (!response.destroyed) response.destroy();
      }
    } catch (error) {
      if (error instanceof PrivateObjectRangeError) {
        response.status(416);
        response.setHeader('Content-Range', error.contentRange);
        response.setHeader('Accept-Ranges', 'bytes');
        response.end();
        return;
      }
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('recording export download unavailable');
    }
  }
}

function setPrivateResponseHeaders(response: Response) {
  response.setHeader('Cache-Control', 'private, no-store, max-age=0');
  response.setHeader('Pragma', 'no-cache');
  response.setHeader('X-Content-Type-Options', 'nosniff');
}

function requiredHeader(request: Request, name: string) {
  const value = singleHeader(request, name);
  if (!value) throw new NotFoundException(NOT_FOUND_MESSAGE);
  return value;
}

function singleHeader(request: Request, name: string) {
  if (rawHeaderCount(request, name) > 1) return undefined;
  const raw = request.headers[name];
  if (Array.isArray(raw)) return raw.length === 1 ? raw[0]?.trim() || undefined : undefined;
  return typeof raw === 'string' ? raw.trim() || undefined : undefined;
}

function rangeHeaderValue(request: Request) {
  if (rawHeaderCount(request, 'range') > 1) {
    return request.rawHeaders
      .filter(
        (_value, index) =>
          index % 2 === 1 && request.rawHeaders[index - 1]?.toLowerCase() === 'range',
      )
      .join(',');
  }
  const raw = request.headers.range;
  if (Array.isArray(raw)) return raw.join(',');
  return raw;
}

function rawHeaderCount(request: Request, name: string) {
  const headers = request.rawHeaders;
  if (!Array.isArray(headers)) return 0;
  let count = 0;
  for (let index = 0; index < headers.length; index += 2) {
    if (headers[index]?.toLowerCase() === name) count += 1;
  }
  return count;
}

function allowedCameraIds(request: Request) {
  const raw = requiredHeader(request, CAMERA_SCOPE_HEADER);
  if (raw.length > 16_384) throw new NotFoundException(NOT_FOUND_MESSAGE);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new NotFoundException(NOT_FOUND_MESSAGE);
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 256) {
    throw new NotFoundException(NOT_FOUND_MESSAGE);
  }
  const normalized = parsed
    .filter((cameraId): cameraId is string => typeof cameraId === 'string')
    .map((cameraId) => cameraId.trim())
    .filter((cameraId) => cameraId.length > 0 && cameraId.length <= 256);
  if (normalized.length !== parsed.length || normalized.length === 0) {
    throw new NotFoundException(NOT_FOUND_MESSAGE);
  }
  return [...new Set(normalized)];
}
