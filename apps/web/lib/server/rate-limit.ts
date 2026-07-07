import { createHash, createHmac } from 'crypto';
import { existsSync, readFileSync } from 'node:fs';
import Redis from 'ioredis';
import type { NextApiRequest } from 'next';
import type { NextRequest } from 'next/server';

type RedisLike = {
  set(key: string, value: string, mode: 'PX', ttlMs: number, flag: 'NX'): Promise<string | null>;
  incr(key: string): Promise<number>;
  pttl(key: string): Promise<number>;
  pexpire(key: string, ttlMs: number): Promise<number>;
  on?(event: 'error', listener: (error: Error) => void): unknown;
  status?: string;
};

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
  retryAfterSeconds?: number;
  failOpen: boolean;
};

export type WebRateLimitInput = {
  scope: string;
  identifiers: string[];
  limit: number;
  windowMs: number;
};

const globalForRateLimit = global as unknown as {
  webRateLimitRedis?: RedisLike;
  webRateLimitErrorHandlerAttached?: WeakSet<RedisLike>;
};

const DEFAULT_AUTH_RATE_LIMIT = { limit: 20, windowMs: 60_000 };
const DEFAULT_AUTH_SESSION_RATE_LIMIT = { limit: 120, windowMs: 60_000 };
const DEFAULT_WEB_BFF_RATE_LIMIT = { limit: 240, windowMs: 60_000 };
const DEFAULT_TRUSTED_PROXY_HOPS = 1;

function cleanEnv(value: string | undefined): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed && trimmed !== 'undefined' ? trimmed : '';
}

function readFirstEnvFileValue(...keys: string[]) {
  for (const key of keys) {
    const filePath = cleanEnv(process.env[key]);
    if (!filePath || !existsSync(filePath)) {
      continue;
    }
    const value = readFileSync(filePath, 'utf8').trim();
    if (value) {
      return value;
    }
  }
  return undefined;
}

function resolveRateLimitRedisUrl(): string {
  return (
    readFirstEnvFileValue(
      'WEB_RATE_LIMIT_REDIS_URL_FILE',
      'RATE_LIMIT_REDIS_URL_FILE',
      'AUTH_REDIS_URL_FILE',
      'REDIS_AUTH_URL_FILE',
      'REDIS_URL_FILE',
    ) ||
    cleanEnv(process.env.WEB_RATE_LIMIT_REDIS_URL) ||
    cleanEnv(process.env.RATE_LIMIT_REDIS_URL) ||
    cleanEnv(process.env.AUTH_REDIS_URL) ||
    cleanEnv(process.env.REDIS_AUTH_URL) ||
    cleanEnv(process.env.REDIS_URL)
  );
}

function resolveRateLimitKeySalt(): string {
  return (
    readFirstEnvFileValue(
      'WEB_RATE_LIMIT_KEY_SALT_FILE',
      'RATE_LIMIT_KEY_SALT_FILE',
      'NEXTAUTH_SECRET_FILE',
    ) ||
    cleanEnv(process.env.WEB_RATE_LIMIT_KEY_SALT) ||
    cleanEnv(process.env.RATE_LIMIT_KEY_SALT) ||
    cleanEnv(process.env.NEXTAUTH_SECRET)
  );
}

function parsePositiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(cleanEnv(value));
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseEnabled(value: string | undefined, fallback = true): boolean {
  const normalized = cleanEnv(value).toLowerCase();
  if (!normalized) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function trustedProxyHops(): number {
  return parsePositiveInteger(
    process.env.WEB_RATE_LIMIT_TRUSTED_PROXY_HOPS ?? process.env.RATE_LIMIT_TRUSTED_PROXY_HOPS,
    DEFAULT_TRUSTED_PROXY_HOPS,
  );
}

function sourceIpFromForwardedFor(headerValue: string | undefined): string {
  const entries = cleanEnv(headerValue)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    return '';
  }
  const hops = trustedProxyHops();
  const clientIndex = entries.length - hops - 1;
  return entries[clientIndex] ?? '';
}

function getRedis(): RedisLike | null {
  const redisUrl = resolveRateLimitRedisUrl();
  if (!redisUrl) {
    return null;
  }
  if (!globalForRateLimit.webRateLimitRedis) {
    globalForRateLimit.webRateLimitRedis = new Redis(redisUrl, {
      // Env names: WEB_RATE_LIMIT_REDIS_URL(_FILE), RATE_LIMIT_REDIS_URL(_FILE);
      // fallback to AUTH_REDIS_URL/REDIS_AUTH_URL/REDIS_URL for existing deployments.
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });
  }
  const client = globalForRateLimit.webRateLimitRedis;
  if (!globalForRateLimit.webRateLimitErrorHandlerAttached) {
    globalForRateLimit.webRateLimitErrorHandlerAttached = new WeakSet();
  }
  if (!globalForRateLimit.webRateLimitErrorHandlerAttached.has(client)) {
    client.on?.('error', (error) => {
      console.warn(`[web-rate-limit] Redis unavailable; failing open: ${error.message}`);
    });
    globalForRateLimit.webRateLimitErrorHandlerAttached.add(client);
  }
  return client;
}

function hashKey(scope: string, identifiers: string[]): string {
  const normalized = [scope, ...identifiers.map((value) => value.trim()).filter(Boolean)].join(
    '\u0000',
  );
  const salt = resolveRateLimitKeySalt();
  const digest = salt
    ? createHmac('sha256', salt).update(normalized).digest('hex')
    : createHash('sha256').update(normalized).digest('hex');
  return `rl:web:${digest}`;
}

export async function consumeWebRateLimit(input: WebRateLimitInput): Promise<RateLimitResult> {
  try {
    const redis = getRedis();
    if (!redis) {
      return failOpen(input);
    }
    const key = hashKey(input.scope, input.identifiers);
    const created = await redis.set(key, '1', 'PX', input.windowMs, 'NX');
    const count = created === 'OK' ? 1 : Number(await redis.incr(key));
    let ttlMs = created === 'OK' ? input.windowMs : Number(await redis.pttl(key));
    if (!Number.isFinite(ttlMs) || ttlMs < 0) {
      await redis.pexpire(key, input.windowMs);
      ttlMs = input.windowMs;
    }
    const remaining = Math.max(0, input.limit - count);
    const allowed = count <= input.limit;
    return {
      allowed,
      limit: input.limit,
      remaining,
      resetMs: ttlMs,
      retryAfterSeconds: allowed ? undefined : Math.max(1, Math.ceil(ttlMs / 1000)),
      failOpen: false,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`[web-rate-limit] Redis command failed; failing open: ${message}`);
    return failOpen(input);
  }
}

function failOpen(input: WebRateLimitInput): RateLimitResult {
  return {
    allowed: true,
    limit: input.limit,
    remaining: input.limit,
    resetMs: input.windowMs,
    failOpen: true,
  };
}

export function authRateLimitConfig() {
  return {
    enabled: parseEnabled(process.env.WEB_AUTH_RATE_LIMIT_ENABLED),
    limit: parsePositiveInteger(
      process.env.WEB_AUTH_RATE_LIMIT_LIMIT,
      DEFAULT_AUTH_RATE_LIMIT.limit,
    ),
    windowMs: parsePositiveInteger(
      process.env.WEB_AUTH_RATE_LIMIT_WINDOW_MS,
      DEFAULT_AUTH_RATE_LIMIT.windowMs,
    ),
  };
}

export function authSessionRateLimitConfig() {
  return {
    enabled: parseEnabled(
      process.env.WEB_AUTH_SESSION_RATE_LIMIT_ENABLED,
      parseEnabled(process.env.WEB_AUTH_RATE_LIMIT_ENABLED),
    ),
    limit: parsePositiveInteger(
      process.env.WEB_AUTH_SESSION_RATE_LIMIT_LIMIT,
      DEFAULT_AUTH_SESSION_RATE_LIMIT.limit,
    ),
    windowMs: parsePositiveInteger(
      process.env.WEB_AUTH_SESSION_RATE_LIMIT_WINDOW_MS,
      DEFAULT_AUTH_SESSION_RATE_LIMIT.windowMs,
    ),
  };
}

export function webBffRateLimitConfig() {
  return {
    enabled: parseEnabled(process.env.WEB_BFF_RATE_LIMIT_ENABLED),
    limit: parsePositiveInteger(
      process.env.WEB_BFF_RATE_LIMIT_LIMIT,
      DEFAULT_WEB_BFF_RATE_LIMIT.limit,
    ),
    windowMs: parsePositiveInteger(
      process.env.WEB_BFF_RATE_LIMIT_WINDOW_MS,
      DEFAULT_WEB_BFF_RATE_LIMIT.windowMs,
    ),
  };
}

export function nextRequestRateLimitIdentifiers(req: NextRequest): string[] {
  const sourceIp = sourceIpFromForwardedFor(req.headers.get('x-forwarded-for') ?? undefined);
  return [`ip:${sourceIp || 'unknown'}`];
}

export function nextApiRateLimitIdentifiers(req: NextApiRequest): string[] {
  const forwarded = req.headers?.['x-forwarded-for'];
  const forwardedValue = typeof forwarded === 'string' ? forwarded : forwarded?.[0];
  const sourceIp = sourceIpFromForwardedFor(forwardedValue) || cleanEnv(req.socket?.remoteAddress);
  return [`ip:${sourceIp || 'unknown'}`];
}
