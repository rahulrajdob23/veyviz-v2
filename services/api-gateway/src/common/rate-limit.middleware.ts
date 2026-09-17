import type { NextFunction, Request, Response } from 'express';
import {
  RedisRateLimitService,
  type RateLimitConsumeResult,
} from './rate-limit.service';

type RateLimitService = {
  consume(input: {
    scope: string;
    identifiers: string[];
    limit: number;
    windowMs: number;
  }): Promise<RateLimitConsumeResult>;
};

export type RateLimitMiddlewareOptions = {
  service?: RateLimitService;
  limit?: number;
  windowMs?: number;
};

const DEFAULT_LIMIT = 120;
const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_TRUSTED_PROXY_HOPS = 1;

export function createRateLimitMiddleware(
  options: RateLimitMiddlewareOptions = {},
) {
  const service = options.service ?? new RedisRateLimitService();
  const enabled = parseEnabled(process.env.API_RATE_LIMIT_ENABLED);
  const limit =
    options.limit ??
    parsePositiveInteger(process.env.API_RATE_LIMIT_LIMIT, DEFAULT_LIMIT);
  const windowMs =
    options.windowMs ??
    parsePositiveInteger(process.env.API_RATE_LIMIT_TTL_MS, DEFAULT_WINDOW_MS);

  return async function apiRateLimit(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    if (!enabled || isExemptPath(req.path || req.originalUrl || '')) {
      next();
      return;
    }

    const result = await service.consume({
      scope: `${req.method}:${routeScope(req)}`,
      identifiers: rateLimitIdentifiers(req),
      limit,
      windowMs,
    });

    setRateLimitHeaders(res, result);
    if (result.allowed) {
      next();
      return;
    }

    const retryAfter = String(
      result.retryAfterSeconds ?? Math.max(1, Math.ceil(result.resetMs / 1000)),
    );
    res.setHeader('Retry-After', retryAfter);
    res.status(429).json({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many requests. Try again later.',
    });
  };
}

export function createMobileAuthRateLimitMiddleware(
  options: RateLimitMiddlewareOptions = {},
) {
  const service = options.service ?? new RedisRateLimitService();
  const limit = options.limit ?? 10;
  const windowMs = options.windowMs ?? 60_000;

  return async function mobileAuthRateLimit(
    req: Request,
    res: Response,
    next: NextFunction,
  ) {
    const path = requestPath(req);
    if (req.method !== 'POST' || !isSensitiveMobileAuthPath(path)) {
      next();
      return;
    }

    const results = [] as RateLimitConsumeResult[];
    for (const bucket of mobileAuthBuckets(req)) {
      results.push(
        await service.consume({
          scope: `mobile-auth:${path}:${bucket.scope}`,
          identifiers: bucket.identifiers,
          limit,
          windowMs,
        }),
      );
    }
    const result =
      results.find((entry) => entry.failOpen || !entry.allowed) ?? results[0];
    if (!result) return next();
    setRateLimitHeaders(res, result);

    // Authentication must not silently lose brute-force protection when Redis is down.
    if (result.failOpen) {
      res.setHeader('Retry-After', '5');
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        statusCode: 503,
        error: 'Service Unavailable',
        message:
          'Secure authentication is temporarily unavailable. Try again shortly.',
      });
      return;
    }

    if (result.allowed) {
      next();
      return;
    }

    res.setHeader(
      'Retry-After',
      String(
        result.retryAfterSeconds ??
          Math.max(1, Math.ceil(result.resetMs / 1000)),
      ),
    );
    res.setHeader('Cache-Control', 'no-store');
    res.status(429).json({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Too many authentication attempts. Try again later.',
    });
  };
}

function isSensitiveMobileAuthPath(path: string): boolean {
  return (
    path === '/api/mobile/v1/auth/config' ||
    path === '/api/mobile/v1/auth/login' ||
    path === '/api/mobile/v1/auth/exchange' ||
    path === '/api/mobile/v1/auth/login-internal' ||
    path === '/api/mobile/v1/auth/refresh'
  );
}

function mobileAuthBuckets(
  req: Request,
): Array<{ scope: string; identifiers: string[] }> {
  const ip = rateLimitIdentifiers(req)[0] ?? 'ip:unknown';
  const body =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>)
      : {};
  const account = normalizedBounded(body.email ?? body.operatorId, 320);
  const tenantId = normalizedBounded(body.tenantId, 100);
  const device =
    body.device && typeof body.device === 'object'
      ? normalizedBounded(
          (body.device as Record<string, unknown>).deviceId,
          200,
        )
      : normalizedBounded(body.deviceId, 200);
  const tenant = `tenant:${tenantId || 'unknown'}`;
  const buckets = [
    { scope: 'ip', identifiers: [ip] },
    { scope: 'tenant', identifiers: [tenant] },
  ];
  if (account) {
    buckets.push({
      scope: 'account',
      identifiers: [tenant, `account:${account}`],
    });
  }
  if (device) {
    buckets.push({
      scope: 'device',
      identifiers: [tenant, `device:${device}`],
    });
  }
  return buckets;
}

function normalizedBounded(value: unknown, maxLength: number): string {
  return typeof value === 'string'
    ? value.trim().toLowerCase().slice(0, maxLength)
    : '';
}

function requestPath(req: Request): string {
  return (req.path || req.originalUrl || req.url || '/').split('?')[0] || '/';
}

function parsePositiveInteger(
  value: string | undefined,
  fallback: number,
): number {
  const parsed = Number(value?.trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseEnabled(value: string | undefined, fallback = true): boolean {
  const normalized = value?.trim().toLowerCase() ?? '';
  if (!normalized) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function isExemptPath(path: string): boolean {
  return (
    path === '/metrics' ||
    path === '/api/healthz' ||
    path === '/api/healthz/deep' ||
    path === '/healthz'
  );
}

function routeScope(req: Request): string {
  const path = req.path || req.originalUrl || req.url || '/';
  const segments = path.split('?')[0]?.split('/').filter(Boolean) ?? [];
  return segments.slice(0, 2).join('/') || 'root';
}

function rateLimitIdentifiers(req: Request): string[] {
  const forwarded = sourceIpFromForwardedFor(
    headerValue(req.headers['x-forwarded-for']),
  );
  const socketIp = req.socket?.remoteAddress?.trim() || req.ip?.trim() || '';
  return [`ip:${forwarded || socketIp || 'unknown'}`];
}

function headerValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0]?.trim() || undefined;
  return value?.trim() || undefined;
}

function sourceIpFromForwardedFor(value: string | undefined): string {
  const entries =
    value
      ?.split(',')
      .map((entry) => entry.trim())
      .filter(Boolean) ?? [];
  if (entries.length === 0) return '';
  const hops = parsePositiveInteger(
    process.env.RATE_LIMIT_TRUSTED_PROXY_HOPS,
    DEFAULT_TRUSTED_PROXY_HOPS,
  );
  const clientIndex = Math.max(0, entries.length - hops - 1);
  return entries[clientIndex] ?? '';
}

function setRateLimitHeaders(res: Response, result: RateLimitConsumeResult) {
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetMs / 1000)));
}
