import { ForbiddenException, HttpException, HttpStatus } from '@nestjs/common';
import type { Request, Response } from 'express';
import { getRequestAuditMetadata } from '../../common/request-audit';

export const MOBILE_ERROR_CODES = [
  'MOBILE_UNAUTHENTICATED',
  'MOBILE_SESSION_EXPIRED',
  'MOBILE_PERMISSION_DENIED',
  'MOBILE_TENANT_MISMATCH',
  'MOBILE_NOT_FOUND',
  'MOBILE_CONFLICT',
  'MOBILE_RATE_LIMITED',
  'MOBILE_VALIDATION_FAILED',
  'MOBILE_ACTION_BACKEND_PENDING',
  'MOBILE_UPSTREAM_UNAVAILABLE',
] as const;

export type MobileErrorCode = (typeof MOBILE_ERROR_CODES)[number];

export type MobileEnvelope<T> = {
  data: T;
  meta: Record<string, unknown>;
};

export function mobileEnvelope<T>(
  data: T,
  req: Request,
  meta: Record<string, unknown> = {},
): MobileEnvelope<T> {
  const audit = getRequestAuditMetadata(req);
  return {
    data,
    meta: {
      ...meta,
      requestId: audit.requestId,
      serverTime: new Date().toISOString(),
    },
  };
}

export function mergeMobileMeta<T extends { meta: Record<string, unknown> }>(
  result: T,
  req: Request,
) {
  const audit = getRequestAuditMetadata(req);
  return {
    ...result,
    meta: {
      ...result.meta,
      requestId: audit.requestId,
      serverTime: new Date().toISOString(),
    },
  };
}

export function mobileBackendPending(message: string) {
  return {
    data: null,
    error: {
      code: 'MOBILE_ACTION_BACKEND_PENDING' as const,
      message,
      retryable: false,
    },
    meta: {},
  };
}

export function throwMobileDisabled(requestId?: string) {
  throw new ForbiddenException({
    error: {
      code: 'MOBILE_PERMISSION_DENIED',
      message: 'Mobile API v1 is not enabled for this tenant.',
      requestId,
      retryable: false,
    },
  });
}

export function applyMobileNoStore(res?: Response) {
  res?.setHeader('Cache-Control', 'no-store');
}

export function applyMobileMetadataCache(res: Response | undefined, seconds: number) {
  const safeSeconds = Math.max(0, Math.min(Math.floor(seconds), 300));
  if (safeSeconds <= 0) {
    applyMobileNoStore(res);
    return;
  }
  res?.setHeader('Cache-Control', `private, max-age=${safeSeconds}`);
}

export function parseCursorLimit(query: Record<string, unknown>, fallback = 25) {
  const limit = Number(query.limit ?? fallback);
  return {
    cursor:
      typeof query.cursor === 'string' && query.cursor.trim()
        ? query.cursor.trim()
        : undefined,
    limit: Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 1), 100) : fallback,
  };
}


export type MobileRouteRateLimitPolicy = {
  route: string;
  limit: number;
  windowMs: number;
};

type MobileRouteRateLimitBucket = {
  count: number;
  resetAt: number;
};

export class MobileRouteRateLimiter {
  private readonly buckets = new Map<string, MobileRouteRateLimitBucket>();

  constructor(private readonly maxBuckets = 5000) {}

  assertAllowed(
    policy: MobileRouteRateLimitPolicy,
    req: Request & { user?: { sub?: string; tenantId?: string } },
    _identityParts: Array<string | undefined> = [],
  ) {
    const now = Date.now();
    this.pruneBuckets(now);
    const audit = getRequestAuditMetadata(req);
    const key = [
      policy.route,
      req.user?.tenantId,
      req.user?.sub,
      audit.sourceIp,
    ]
      .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
      .join('|');
    const current = this.buckets.get(key);
    if (!current || current.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + policy.windowMs });
      this.pruneBuckets(now);
      return;
    }
    if (current.count >= policy.limit) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((current.resetAt - now) / 1000),
      );
      throw new HttpException({
        error: {
          code: 'MOBILE_RATE_LIMITED',
          message: 'Too many mobile requests. Please retry shortly.',
          requestId: audit.requestId,
          retryable: true,
        },
        meta: { retryAfterSeconds },
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    current.count += 1;
  }

  private pruneBuckets(now: number) {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
    while (this.buckets.size > this.maxBuckets) {
      const oldestKey = this.buckets.keys().next().value;
      if (typeof oldestKey !== 'string') {
        return;
      }
      this.buckets.delete(oldestKey);
    }
  }
}