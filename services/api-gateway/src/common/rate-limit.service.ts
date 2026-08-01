import { createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Redis from 'ioredis';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';

type RedisLike = {
  set(
    key: string,
    value: string,
    mode: 'PX',
    ttlMs: number,
    flag: 'NX',
  ): Promise<string | null>;
  incr(key: string): Promise<number>;
  pttl(key: string): Promise<number>;
  pexpire(key: string, ttlMs: number): Promise<number>;
  on?(event: 'error', listener: (error: Error) => void): unknown;
  connect?(): Promise<void>;
};

export type RateLimitConsumeInput = {
  scope: string;
  identifiers: string[];
  limit: number;
  windowMs: number;
};

export type RateLimitConsumeResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetMs: number;
  retryAfterSeconds?: number;
  failOpen: boolean;
};

export type RedisRateLimitServiceOptions = {
  redisUrl?: string;
  keySalt?: string;
  redisFactory?: (redisUrl: string) => RedisLike;
};

export class RedisRateLimitService {
  private readonly redisUrl: string;
  private readonly keySalt: string;
  private readonly redisFactory: (redisUrl: string) => RedisLike;
  private redis: RedisLike | null = null;
  private errorHandlerAttached = false;
  private redisConnection: Promise<void> | null = null;

  constructor(options: RedisRateLimitServiceOptions = {}) {
    this.redisUrl = options.redisUrl ?? resolveApiRateLimitRedisUrl();
    this.keySalt = options.keySalt ?? resolveApiRateLimitKeySalt();
    this.redisFactory =
      options.redisFactory ??
      ((redisUrl) =>
        new Redis(redisUrl, {
          // Env names: API_RATE_LIMIT_REDIS_URL(_FILE), RATE_LIMIT_REDIS_URL(_FILE);
          // fallback to REDIS_URL/SHARED_REDIS_URL for existing gateway Redis wiring.
          lazyConnect: true,
          enableOfflineQueue: false,
          maxRetriesPerRequest: 1,
        }));
  }

  async consume(input: RateLimitConsumeInput): Promise<RateLimitConsumeResult> {
    try {
      const redis = await this.getRedis();
      if (!redis) {
        return this.failOpen(input);
      }
      const key = this.key(input.scope, input.identifiers);
      const created = await redis.set(key, '1', 'PX', input.windowMs, 'NX');
      const count = created === 'OK' ? 1 : Number(await redis.incr(key));
      let ttlMs =
        created === 'OK' ? input.windowMs : Number(await redis.pttl(key));
      if (!Number.isFinite(ttlMs) || ttlMs < 0) {
        await redis.pexpire(key, input.windowMs);
        ttlMs = input.windowMs;
      }
      const allowed = count <= input.limit;
      return {
        allowed,
        limit: input.limit,
        remaining: Math.max(0, input.limit - count),
        resetMs: ttlMs,
        retryAfterSeconds: allowed
          ? undefined
          : Math.max(1, Math.ceil(ttlMs / 1000)),
        failOpen: false,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        `[api-rate-limit] Redis command failed; failing open: ${message}`,
      );
      return this.failOpen(input);
    }
  }

  private async getRedis(): Promise<RedisLike | null> {
    if (!this.redisUrl) {
      return null;
    }
    if (!this.redis) {
      this.redis = this.redisFactory(this.redisUrl);
    }
    if (!this.errorHandlerAttached) {
      this.redis.on?.('error', (error) => {
        console.warn(
          `[api-rate-limit] Redis unavailable; failing open: ${error.message}`,
        );
      });
      this.errorHandlerAttached = true;
    }
    if (!this.redisConnection && this.redis.connect) {
      this.redisConnection = this.redis.connect().catch((error) => {
        this.redisConnection = null;
        throw error;
      });
    }
    if (this.redisConnection) {
      await this.redisConnection;
    }
    return this.redis;
  }

  private key(scope: string, identifiers: string[]): string {
    const normalized = [
      scope,
      ...identifiers.map((value) => value.trim()).filter(Boolean),
    ].join('\u0000');
    const digest = this.keySalt
      ? createHmac('sha256', this.keySalt).update(normalized).digest('hex')
      : createHash('sha256').update(normalized).digest('hex');
    return `rl:api-gateway:${digest}`;
  }

  private failOpen(input: RateLimitConsumeInput): RateLimitConsumeResult {
    return {
      allowed: true,
      limit: input.limit,
      remaining: input.limit,
      resetMs: input.windowMs,
      failOpen: true,
    };
  }
}

export function resolveApiRateLimitRedisUrl(): string {
  return resolveSecretEnvValue({
    fileKeys: [
      'API_RATE_LIMIT_REDIS_URL_FILE',
      'RATE_LIMIT_REDIS_URL_FILE',
      'REDIS_URL_FILE',
      'SHARED_REDIS_URL_FILE',
    ],
    valueKeys: [
      'API_RATE_LIMIT_REDIS_URL',
      'RATE_LIMIT_REDIS_URL',
      'REDIS_URL',
      'SHARED_REDIS_URL',
    ],
    readFile: safeReadFile,
    rejectSentinel: true,
  });
}

function resolveApiRateLimitKeySalt(): string {
  return resolveSecretEnvValue({
    fileKeys: [
      'API_RATE_LIMIT_KEY_SALT_FILE',
      'RATE_LIMIT_KEY_SALT_FILE',
      'INTERNAL_SERVICE_TOKEN_FILE',
    ],
    valueKeys: [
      'API_RATE_LIMIT_KEY_SALT',
      'RATE_LIMIT_KEY_SALT',
      'INTERNAL_SERVICE_TOKEN',
    ],
    readFile: safeReadFile,
    rejectSentinel: true,
  });
}

function safeReadFile(filePath: string): string | undefined {
  try {
    return readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}
