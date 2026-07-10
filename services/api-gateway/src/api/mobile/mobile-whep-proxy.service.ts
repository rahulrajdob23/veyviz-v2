import {
  BadGatewayException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestUser } from '../../auth/types';
import { getRequestAuditMetadata } from '../../common/request-audit';
import { LiveService } from '../live/live.service';
import {
  streamTokenSecret,
  verifyMobileStreamToken,
} from './mobile-stream-token.service';

const STREAM_TOKEN_HEADER = 'x-veyviz-stream-token';
const DELETE_TOKEN_GRACE_SEC = 24 * 60 * 60;
const DEFAULT_WHEP_REQUEST_MAX_BYTES = 64 * 1024;
const DEFAULT_WHEP_RESPONSE_MAX_BYTES = 64 * 1024;
const ABSOLUTE_WHEP_BODY_MAX_BYTES = 1024 * 1024;
type MobileWhepProxyInput = {
  cameraId: string;
  sessionId?: string;
  tenantId: string;
  user?: RequestUser;
  sourceIp?: string;
  req: Request;
};

export type MobileWhepProxyResult = {
  statusCode: number;
  headers: Record<string, string>;
  body: Buffer;
};

@Injectable()
export class MobileWhepProxyService {
  constructor(private readonly live: LiveService) {}

  async proxy(input: MobileWhepProxyInput): Promise<MobileWhepProxyResult> {
    const claims = this.verifyHandoff(input);
    const access = await this.live.issueRtspReadAccess(
      input.tenantId,
      input.user,
      input.sourceIp,
      {
        agentId: claims.agentId,
        cameraId: claims.cameraId,
        variant: claims.variant,
      },
    );
    const upstreamUrl = this.buildUpstreamUrl(
      access.path,
      access.password,
      input.sessionId,
      input.req,
    );
    const upstream = await this.fetchUpstream(upstreamUrl, input.req);
    return this.buildProxyResult(input, upstream);
  }

  private verifyHandoff(input: MobileWhepProxyInput) {
    const secret = streamTokenSecret();
    if (!secret) {
      throw new BadGatewayException('Mobile stream token signing is not configured.');
    }

    const token = headerValue(input.req.headers[STREAM_TOKEN_HEADER]);
    if (!token) {
      throw new UnauthorizedException('missing mobile stream token');
    }
    const claims = verifyMobileStreamToken(
      token,
      secret,
      input.req.method === 'DELETE'
        ? { expirationLeewaySec: cleanupTokenGraceSec() }
        : undefined,
    );
    if (!claims) {
      throw new UnauthorizedException('invalid mobile stream token');
    }

    const subject = normalize(input.user?.sub);
    if (!subject) {
      throw new UnauthorizedException('authenticated mobile subject is required');
    }
    if (claims.sub !== subject || claims.tenant !== normalize(input.tenantId)) {
      throw new ForbiddenException('mobile stream token mismatch');
    }
    if (claims.cameraId !== normalize(input.cameraId)) {
      throw new ForbiddenException('mobile stream token does not match requested camera');
    }
    return claims;
  }

  private buildUpstreamUrl(
    streamPath: string,
    ticket: string,
    sessionId: string | undefined,
    req: Request,
  ) {
    const base = mediaMtxWhepBase();
    const encodedPath = encodePath(streamPath);
    const encodedSession = sessionId ? `/${encodeURIComponent(sessionId)}` : '';
    const upstream = new URL(`${base}/${encodedPath}${encodedSession}`);
    upstream.searchParams.set('jwt', ticket);
    return upstream;
  }

  private async fetchUpstream(upstreamUrl: URL, req: Request) {
    const body =
      req.method === 'GET' || req.method === 'HEAD'
        ? undefined
        : new Uint8Array(await readBody(req, whepRequestBodyMaxBytes()));
    let upstream: Response;
    try {
      upstream = await fetch(upstreamUrl, {
        method: req.method,
        headers: this.forwardHeaders(req),
        body,
        redirect: 'manual',
      });
    } catch {
      throw new BadGatewayException('Unable to reach mobile WHEP upstream.');
    }
    return upstream;
  }

  private forwardHeaders(req: Request) {
    const headers = new Headers();
    const accept = headerValue(req.headers.accept);
    const contentType = headerValue(req.headers['content-type']);
    const ifMatch = headerValue(req.headers['if-match']);
    if (accept) headers.set('accept', accept);
    if (contentType) headers.set('content-type', contentType);
    if (ifMatch) headers.set('if-match', ifMatch);
    return headers;
  }

  private async buildProxyResult(
    input: MobileWhepProxyInput,
    upstream: Response,
  ): Promise<MobileWhepProxyResult> {
    const payload = await readUpstreamBody(upstream, whepResponseBodyMaxBytes(), input.req);
    const headers: Record<string, string> = {
      'cache-control': 'no-store',
    };
    const contentType = resolveContentType(input.req, upstream, payload.byteLength);
    if (contentType) {
      headers['content-type'] = contentType;
    }
    const etag = upstream.headers.get('etag');
    if (etag) {
      headers.etag = etag;
    }
    const acceptPatch = upstream.headers.get('accept-patch');
    if (acceptPatch) {
      headers['accept-patch'] = acceptPatch;
    }
    const upstreamLocation = upstream.headers.get('location');
    if (upstreamLocation) {
      const proxied = toMobileLocation(
        input.tenantId,
        input.cameraId,
        upstreamLocation,
        mediaMtxWhepBase(),
      );
      if (proxied) {
        headers.location = proxied;
      }
    }
    if (
      input.req.method === 'DELETE' &&
      (upstream.status === 401 || upstream.status === 404)
    ) {
      return {
        statusCode: 204,
        headers,
        body: Buffer.alloc(0),
      };
    }
    return {
      statusCode: upstream.status,
      headers,
      body: payload,
    };
  }
}

function mediaMtxWhepBase() {
  return (
    process.env.MOBILE_MEDIA_MTX_WHEP_BASE?.trim() ||
    process.env.MEDIA_MTX_WHEP_BASE?.trim() ||
    'http://mediamtx:8889'
  ).replace(/\/+$/, '');
}

function cleanupTokenGraceSec() {
  const configured = Number(process.env.MOBILE_STREAM_DELETE_TOKEN_GRACE_SEC);
  if (!Number.isFinite(configured)) {
    return DELETE_TOKEN_GRACE_SEC;
  }
  return Math.max(0, Math.floor(configured));
}

function whepRequestBodyMaxBytes() {
  return boundedBytes(
    process.env.MOBILE_WHEP_REQUEST_MAX_BYTES,
    DEFAULT_WHEP_REQUEST_MAX_BYTES,
  );
}

function whepResponseBodyMaxBytes() {
  return boundedBytes(
    process.env.MOBILE_WHEP_RESPONSE_MAX_BYTES,
    DEFAULT_WHEP_RESPONSE_MAX_BYTES,
  );
}

function boundedBytes(value: string | undefined, fallback: number) {
  const configured = Number(value);
  if (!Number.isFinite(configured)) {
    return fallback;
  }
  return Math.max(1024, Math.min(Math.floor(configured), ABSOLUTE_WHEP_BODY_MAX_BYTES));
}

function headerValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function normalize(value?: string) {
  return value?.trim() ?? '';
}

function encodePath(path: string) {
  return path
    .split('/')
    .map((part) => encodeURIComponent(part.trim()))
    .filter(Boolean)
    .join('/');
}

function toMobileLocation(
  tenantId: string,
  cameraId: string,
  upstreamLocation: string,
  upstreamBase: string,
) {
  try {
    const base = new URL(`${upstreamBase}/`);
    const loc = new URL(upstreamLocation, base);
    if (loc.origin !== base.origin || !loc.pathname.startsWith(base.pathname)) {
      return null;
    }
    const segments = loc.pathname.split('/').filter(Boolean);
    if (!segments.includes(tenantId) || !segments.includes(cameraId)) return null;
    const sessionId = segments.at(-1);
    if (!sessionId || sessionId === cameraId) return null;
    return `/api/mobile/v1/cameras/${encodeURIComponent(
      cameraId,
    )}/whep/sessions/${encodeURIComponent(sessionId)}`;
  } catch {
    return null;
  }
}

function resolveContentType(req: Request, upstream: Response, payloadSize: number) {
  const upstreamType = upstream.headers.get('content-type');
  if (upstreamType) {
    return upstreamType;
  }
  if (payloadSize === 0) {
    return undefined;
  }
  if (req.method === 'POST' || req.method === 'PATCH') {
    return 'application/sdp; charset=utf-8';
  }
  return 'application/octet-stream';
}

async function readBody(req: Request, maxBytes: number): Promise<Buffer> {
  const contentLength = Number(headerValue(req.headers['content-length']));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throwWhepRequestTooLarge(req, maxBytes);
  }

  const body = (req as Request & { body?: unknown }).body;
  if (Buffer.isBuffer(body)) {
    assertWhepRequestSize(req, body.byteLength, maxBytes);
    return body;
  }
  if (typeof body === 'string') {
    const payload = Buffer.from(body);
    assertWhepRequestSize(req, payload.byteLength, maxBytes);
    return payload;
  }
  if (body && typeof body === 'object' && Object.keys(body).length > 0) {
    const payload = Buffer.from(JSON.stringify(body));
    assertWhepRequestSize(req, payload.byteLength, maxBytes);
    return payload;
  }
  if (typeof req.on !== 'function') {
    return Buffer.alloc(0);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer | string) => {
      const payload = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += payload.byteLength;
      if (total > maxBytes) {
        reject(whepRequestTooLarge(req, maxBytes));
        return;
      }
      chunks.push(payload);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readUpstreamBody(
  upstream: Response,
  maxBytes: number,
  req: Request,
): Promise<Buffer> {
  const contentLength = Number(upstream.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throwWhepUpstreamTooLarge(req, maxBytes);
  }
  if (!upstream.body) {
    return Buffer.alloc(0);
  }
  const reader = upstream.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      const payload = Buffer.from(value);
      total += payload.byteLength;
      if (total > maxBytes) {
        throwWhepUpstreamTooLarge(req, maxBytes);
      }
      chunks.push(payload);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

function assertWhepRequestSize(req: Request, size: number, maxBytes: number) {
  if (size > maxBytes) {
    throwWhepRequestTooLarge(req, maxBytes);
  }
}

function throwWhepRequestTooLarge(req: Request, maxBytes: number): never {
  throw whepRequestTooLarge(req, maxBytes);
}

function whepRequestTooLarge(req: Request, maxBytes: number) {
  const audit = getRequestAuditMetadata(req);
  return new HttpException(
    {
      error: {
        code: 'MOBILE_VALIDATION_FAILED',
        message: 'Mobile WHEP payload is too large.',
        requestId: audit.requestId,
        retryable: false,
      },
      meta: { maxBytes },
    },
    HttpStatus.PAYLOAD_TOO_LARGE,
  );
}

function throwWhepUpstreamTooLarge(req: Request, maxBytes: number): never {
  const audit = getRequestAuditMetadata(req);
  throw new HttpException(
    {
      error: {
        code: 'MOBILE_UPSTREAM_UNAVAILABLE',
        message: 'Mobile WHEP upstream response is too large.',
        requestId: audit.requestId,
        retryable: true,
      },
      meta: { maxBytes },
    },
    HttpStatus.BAD_GATEWAY,
  );
}
