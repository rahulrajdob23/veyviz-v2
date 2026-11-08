import {
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline } from 'node:stream/promises';
import type { ConnectionOptions } from 'node:tls';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';
import { requireMobileUser, unique } from './mobile-api-foundation';

const NOT_FOUND_MESSAGE = 'recording export job not found';
const FORWARDED_HEADERS = [
  'content-length',
  'content-type',
  'content-range',
  'accept-ranges',
  'etag',
] as const;

@Injectable()
export class MobileRecordingExportProxyService {
  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
  ) {}

  async stream(input: {
    tenantId: string;
    jobId: string;
    user?: RequestUser;
    request: Request;
    response: Response;
    headOnly: boolean;
  }) {
    const abort = new AbortController();
    const close = () => abort.abort();
    input.request.once('aborted', close); input.response.once('close', close);
    if (input.request.aborted || input.response.destroyed) close();
    try {
      if (abort.signal.aborted) return;
      setPrivateHeaders(input.response);
      const user = requireMobileUser(input.tenantId, input.user);
      const principalIds = unique(
        user.principalIds?.length ? user.principalIds : [user.sub],
      );
      const allowedCameraIds = unique(
        await this.permissionsResolver.resolveAllowedCameraIds(
          input.tenantId,
          user.principalType ?? 'user',
          principalIds,
          'recording.signed_urls.export',
          input.request.ip ?? input.request.socket?.remoteAddress,
          requestId(input.request),
        ),
      );
      if (
        allowedCameraIds.length === 0 ||
        allowedCameraIds.length > 256 ||
        allowedCameraIds.some((value) => value.length > 256)
      ) {
        throw new NotFoundException(NOT_FOUND_MESSAGE);
      }

      const range = singleRangeHeader(input.request);
      const upstream = await openOwnerStream({
        tenantId: input.tenantId,
        principalId: user.sub,
        allowedCameraIds,
        jobId: input.jobId,
        range,
        headOnly: input.headOnly,
        signal: abort.signal,
      });
      if (abort.signal.aborted || input.response.destroyed) { upstream.destroy(); return; }
      const statusCode = normalizeOwnerStatus(upstream.statusCode);
      input.response.status(statusCode);
      if (statusCode >= 400) {
        if (statusCode === 416) {
          const raw = upstream.headers['content-range'];
          const match = typeof raw === 'string' ? /^bytes \*\/(\d+)$/.exec(raw) : undefined;
          if (match && Number.isSafeInteger(Number(match[1]))) {
            input.response.setHeader('Content-Range', raw!);
            input.response.setHeader('Accept-Ranges', 'bytes');
          } else input.response.status(503);
        }
        upstream.destroy();
        input.response.setHeader('Content-Length', '0');
        input.response.end();
        return;
      }
      for (const name of FORWARDED_HEADERS) {
        const value = upstream.headers[name];
        if (typeof value === 'string') input.response.setHeader(name, value);
      }
      input.response.setHeader(
        'Content-Disposition',
        `attachment; filename="recording-export-${safeFilename(input.jobId)}.mp4"`,
      );

      if (input.headOnly) {
        upstream.destroy();
        input.response.end();
        return;
      }

      try {
        await pipeline(upstream, input.response, { signal: abort.signal });
      } catch {
        upstream.destroy();
        if (!input.response.destroyed) input.response.destroy();
      }
    } catch (error) { if (!abort.signal.aborted) throw error; }
    finally { input.request.off('aborted', close); input.response.off('close', close); }
  }
}

function openOwnerStream(input: {
  tenantId: string;
  principalId: string;
  allowedCameraIds: string[];
  jobId?: string;
  recordingId?: string;
  cameraId?: string;
  range?: string;
  headOnly: boolean;
  signal?: AbortSignal;
}) {
  const tls = recordingsTlsEnabled();
  const host = readHost();
  const port = readPort();
  const requester = tls ? httpsRequest : httpRequest;
  const tlsOptions = tls ? ownerTlsOptions(host) : undefined;
  if (input.signal?.aborted) return Promise.reject(Object.assign(new Error('Media request aborted'), { name: 'AbortError' }));
  return new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const upstreamRequest = requester(
      {
        ...(tlsOptions ?? {}),
        protocol: tls ? 'https:' : 'http:',
        hostname: host,
        port,
        method: input.headOnly ? 'HEAD' : 'GET',
        path: input.recordingId ? `/internal/recordings/${encodeURIComponent(input.recordingId)}/content` : `/internal/mobile/v1/recording-exports/${encodeURIComponent(input.jobId!)}/content`,
        headers: {
          'x-internal-token': readInternalToken(),
          'x-veyviz-tenant-id': input.tenantId,
          'x-veyviz-principal-id': input.principalId,
          'x-veyviz-allowed-camera-ids': JSON.stringify(input.allowedCameraIds),
          ...(input.cameraId ? { 'x-veyviz-camera-id': input.cameraId } : {}),
          ...(input.range ? { range: input.range } : {}),
        },
        timeout: readTimeoutMs(),
        ...(input.signal ? { signal: input.signal } : {}),
      },
      upstream => {
        const abort = () => upstream.destroy();
        const cleanup = () => input.signal?.removeEventListener('abort', abort);
        upstream.on('error', cleanup); // Consume errors even before the HTTP caller attaches its pipeline.
        upstream.once('close', cleanup);
        input.signal?.addEventListener('abort', abort, { once: true });
        if (input.signal?.aborted) { upstream.destroy(); reject(Object.assign(new Error('Media request aborted'), { name: 'AbortError' })); return; }
        resolve(upstream);
      },
    );
    upstreamRequest.once('timeout', () => {
      upstreamRequest.destroy(new Error('recordings owner timeout'));
    });
    upstreamRequest.once('error', () => {
      reject(
        new ServiceUnavailableException(
          'recording export download unavailable',
        ),
      );
    });
    upstreamRequest.end();
  });
}

function setPrivateHeaders(response: Response) {
  response.setHeader('Cache-Control', 'private, no-store, max-age=0');
  response.setHeader('Pragma', 'no-cache');
  response.setHeader('X-Content-Type-Options', 'nosniff');
}

function singleRangeHeader(request: Request) {
  const rawHeaders = request.rawHeaders ?? [];
  let count = 0;
  for (let index = 0; index < rawHeaders.length; index += 2) {
    if (rawHeaders[index]?.toLowerCase() === 'range') count += 1;
  }
  const raw = request.headers.range;
  const value = Array.isArray(raw) ? raw.join(',') : raw;
  if (count > 1 || value?.includes(',')) return 'bytes=invalid-multiple-range';
  return value;
}

function normalizeOwnerStatus(statusCode?: number) {
  if (
    statusCode === 200 ||
    statusCode === 206 ||
    statusCode === 404 ||
    statusCode === 416
  ) {
    return statusCode;
  }
  return 503;
}

function recordingsTlsEnabled() {
  const value =
    process.env.RECORDINGS_INTERNAL_HTTP_TLS_ENABLED?.trim().toLowerCase() ||
    process.env.RECORDINGS_SERVICE_TLS_ENABLED?.trim().toLowerCase() ||
    process.env.INTERNAL_SERVICE_TLS_ENABLED?.trim().toLowerCase();
  return !value || !['false', '0', 'off'].includes(value);
}

function ownerTlsOptions(host: string): ConnectionOptions {
  const caPath =
    process.env.INTERNAL_SERVICE_CA_CERT_FILE?.trim() ||
    '/run/internal-http-pki/internal-http-ca.crt';
  if (!existsSync(caPath)) {
    if (process.env.NODE_ENV === 'test') {
      return { rejectUnauthorized: false, minVersion: 'TLSv1.2' };
    }
    throw new ServiceUnavailableException(
      'recording export download unavailable',
    );
  }
  return {
    ca: [readFileSync(caPath)],
    rejectUnauthorized: true,
    minVersion: 'TLSv1.2',
    servername: host,
  };
}

function readInternalToken() {
  const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
  const token = filePath
    ? existsSync(filePath)
      ? readFileSync(filePath, 'utf8').trim()
      : ''
    : process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!token) {
    throw new ServiceUnavailableException(
      'recording export download unavailable',
    );
  }
  return token;
}

function readHost() {
  return (
    process.env.RECORDINGS_INTERNAL_HTTP_HOST?.trim() ||
    process.env.RECORDINGS_SERVICE_HOST?.trim() ||
    'recordings-service'
  );
}

function readPort() {
  const parsed = Number(process.env.RECORDINGS_INTERNAL_HTTP_PORT ?? 3000);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65_535
    ? parsed
    : 3000;
}

function readTimeoutMs() {
  const parsed = Number(
    process.env.RECORDINGS_INTERNAL_HTTP_TIMEOUT_MS ?? 15_000,
  );
  return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 120_000
    ? parsed
    : 15_000;
}

function requestId(request: Request) {
  return (request as Request & { id?: string }).id;
}

function safeFilename(value: string) {
  const safe = value.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return safe || 'export';
}

export function openRecordingOwnerMediaStream(input: { tenantId: string; recordingId: string; cameraId: string; range?: string; signal?: AbortSignal; headOnly?: boolean }) {
  return openOwnerStream({ ...input, principalId: 'gateway-recording-reader', allowedCameraIds: [input.cameraId], headOnly: input.headOnly ?? false });
}
