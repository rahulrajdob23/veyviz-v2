import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import crypto from 'node:crypto';
import type { RequestUser } from '../../auth/types';
import { LiveService } from '../live/live.service';

type MobileStreamEnvelope<T = Record<string, unknown> | null> = {
  data: T;
  meta: Record<string, unknown>;
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
};

export type StreamTokenPayload = {
  aud: 'mobile-stream';
  sub: string;
  tenant: string;
  agentId: string;
  cameraId: string;
  variant: 'sd' | 'hd_hevc';
  iat: number;
  exp: number;
  jti: string;
};

type LiveCameraRow = {
  id?: string;
  agentId?: string;
  cameraId?: string;
};

const TOKEN_HEADER = {
  alg: 'HS256',
  typ: 'JWT',
} as const;

@Injectable()
export class MobileStreamTokenService {
  constructor(private readonly live: LiveService) {}

  async issue(
    cameraIdOrId: string,
    body: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<MobileStreamEnvelope> {
    const secret = streamTokenSecret();
    if (!secret) {
      return mobileError(
        'MOBILE_UPSTREAM_UNAVAILABLE',
        'Mobile stream token signing is not configured.',
      );
    }

    const target = await this.resolveTarget(cameraIdOrId, body, tenantId, user, sourceIp);
    if (!target) {
      return mobileError(
        'MOBILE_NOT_FOUND',
        'Camera is not available for mobile stream access.',
      );
    }

    let access: { subject?: string; tenantId?: string };
    try {
      access = await this.live.authorizeStreamAccess(
        tenantId,
        user,
        sourceIp,
        target,
      );
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return mobileError(
          'MOBILE_PERMISSION_DENIED',
          'Camera stream access denied.',
        );
      }
      if (error instanceof UnauthorizedException) {
        return mobileError(
          'MOBILE_UNAUTHENTICATED',
          'Authentication is required for camera stream access.',
        );
      }
      throw error;
    }

    const ttlSec = streamTokenTtlSec();
    const subject = normalize(access.subject) || normalize(user?.sub) || 'mobile-stream';
    const accessTenant = normalize(access.tenantId);
    const requestTenant = normalize(tenantId);
    if (accessTenant && accessTenant !== requestTenant) {
      return mobileError(
        'MOBILE_TENANT_MISMATCH',
        'Camera stream authorization tenant does not match the request tenant.',
      );
    }
    const quality = normalizeQuality(body.quality);
    const variant = quality === 'hd' ? 'hd_hevc' : 'sd';
    const token = issueSignedToken({
      sub: subject,
      tenant: normalize(access.tenantId) || normalize(tenantId),
      agentId: target.agentId,
      cameraId: target.cameraId,
      variant,
      ttlSec,
      secret,
    });

    return {
      data: {
        token: token.token,
        tokenType: 'veyviz-mobile-stream',
        transport: 'whep',
        agentId: target.agentId,
        cameraId: target.cameraId,
        quality,
        playbackVariant: variant,
        playbackStatus: 'ready',
        expiresAt: new Date(token.exp * 1000).toISOString(),
        expiresInSec: Math.max(0, token.exp - Math.floor(Date.now() / 1000)),
      },
      meta: {
        action: 'stream_token_issued',
      },
    };
  }

  private async resolveTarget(
    cameraIdOrId: string,
    body: Record<string, unknown>,
    tenantId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const requestedCameraId = normalize(cameraIdOrId);
    const requestedAgentId = stringField(body, 'agentId');
    if (!requestedCameraId) {
      return null;
    }

    const cameras = await this.live.listCameras(tenantId, user, sourceIp);
    if (!Array.isArray(cameras)) {
      return null;
    }

    const target = cameras.find((row) =>
      cameraMatches(row as LiveCameraRow, requestedCameraId, requestedAgentId),
    ) as LiveCameraRow | undefined;
    const agentId = normalize(target?.agentId);
    const cameraId = normalize(target?.cameraId);
    if (!agentId || !cameraId) {
      return null;
    }
    return { agentId, cameraId };
  }
}

function issueSignedToken(input: {
  sub: string;
  tenant: string;
  agentId: string;
  cameraId: string;
  variant: 'sd' | 'hd_hevc';
  ttlSec: number;
  secret: string;
}) {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + input.ttlSec;
  const payload: StreamTokenPayload = {
    aud: 'mobile-stream',
    sub: input.sub,
    tenant: input.tenant,
    agentId: input.agentId,
    cameraId: input.cameraId,
    variant: input.variant,
    iat,
    exp,
    jti: crypto.randomUUID(),
  };
  const encodedHeader = base64Url(JSON.stringify(TOKEN_HEADER));
  const encodedPayload = base64Url(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = base64Url(
    crypto.createHmac('sha256', input.secret).update(signingInput).digest(),
  );
  return {
    token: `${signingInput}.${signature}`,
    exp,
  };
}

function cameraMatches(
  row: LiveCameraRow,
  requestedCameraId: string,
  requestedAgentId?: string,
) {
  const rowAgentId = normalize(row.agentId);
  const rowCameraId = normalize(row.cameraId);
  const rowId = normalize(row.id);
  if (requestedAgentId && rowAgentId !== requestedAgentId) {
    return false;
  }
  return (
    rowCameraId === requestedCameraId ||
    rowId === requestedCameraId ||
    (rowAgentId && rowId === `${rowAgentId}-${requestedCameraId}`)
  );
}

export function streamTokenSecret() {
  return (
    process.env.MOBILE_STREAM_TOKEN_SECRET?.trim() ||
    process.env.LIVE_STREAM_TOKEN_SECRET?.trim() ||
    ''
  );
}

function streamTokenTtlSec() {
  const configured = Number(
    process.env.MOBILE_STREAM_TOKEN_TTL_SEC ??
      process.env.LIVE_STREAM_TOKEN_TTL_SEC,
  );
  if (!Number.isFinite(configured)) {
    return 60;
  }
  return Math.max(5, Math.min(300, Math.floor(configured)));
}

function normalizeQuality(value: unknown) {
  const quality = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return quality === 'hd' || quality === 'sd' ? quality : 'auto';
}

function stringField(row: Record<string, unknown>, key: string) {
  const value = row[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function normalize(value?: string) {
  return value?.trim() ?? '';
}

function base64Url(input: Buffer | string) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64');
}

export function verifyMobileStreamToken(
  token: string,
  secret: string,
  options?: {
    expirationLeewaySec?: number;
  },
): StreamTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [encodedHeader, encodedPayload, signature] = parts;
  if (!encodedHeader || !encodedPayload || !signature) return null;

  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSignature = base64Url(
    crypto.createHmac('sha256', secret).update(signingInput).digest(),
  );
  const expected = Buffer.from(expectedSignature);
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length) return null;
  if (!crypto.timingSafeEqual(expected, actual)) return null;

  try {
    const header = JSON.parse(fromBase64Url(encodedHeader).toString('utf8')) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== TOKEN_HEADER.alg || header.typ !== TOKEN_HEADER.typ) {
      return null;
    }

    const payload = JSON.parse(fromBase64Url(encodedPayload).toString('utf8')) as
      Partial<StreamTokenPayload>;
    const now = Math.floor(Date.now() / 1000);
    const expirationLeewaySec = Math.max(
      0,
      Math.floor(options?.expirationLeewaySec ?? 0),
    );
    if (
      payload.aud !== 'mobile-stream' ||
      typeof payload.sub !== 'string' ||
      typeof payload.tenant !== 'string' ||
      typeof payload.agentId !== 'string' ||
      typeof payload.cameraId !== 'string' ||
      (payload.variant !== 'sd' && payload.variant !== 'hd_hevc') ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number' ||
      typeof payload.jti !== 'string'
    ) {
      return null;
    }
    if (payload.exp + expirationLeewaySec <= now) {
      return null;
    }
    return payload as StreamTokenPayload;
  } catch {
    return null;
  }
}

function mobileError(code: string, message: string): MobileStreamEnvelope<null> {
  return {
    data: null,
    error: {
      code,
      message,
      retryable: false,
    },
    meta: {},
  };
}
