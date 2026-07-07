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
  return path === '/metrics' || path === '/api/healthz' || path === '/healthz';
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
