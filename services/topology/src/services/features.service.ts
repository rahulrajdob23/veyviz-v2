import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { isAlertsDomainEnabled } from '../domains/runtime-domain';

export type Feature = {
  id: string;
  name: string;
  color: string;
  description?: string;
  createdAt: string;
};

const resolveTopologyRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE', 'WATCHLIST_REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL', 'WATCHLIST_REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  }) || 'redis://localhost:6379/0';

@Injectable()
export class FeaturesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FeaturesService.name);
  private redis: Redis | null = null;
  private readonly redisUrl = resolveTopologyRedisUrl();
  private readonly redisKeyPrefix = 'features';

  async onModuleInit() {
    if (!isAlertsDomainEnabled('topology')) {
      this.logger.log('Features runtime skipped for current service domain.');
      return;
    }
    try {
      this.redis = new Redis(this.redisUrl, { lazyConnect: true });
      await this.redis.connect();
      this.logger.log(`Connected to Redis for features (${this.redisUrl})`);
    } catch (error) {
      this.logger.error('Failed to connect to Redis for feature metadata', error as Error);
      throw new Error('CRITICAL FATAL: REDIS_URL connection failed for features storage.');
    }
  }

  async onModuleDestroy() {
    await this.redis?.quit();
  }

  async list(tenantId: string): Promise<Feature[]> {
    const raw = await this.requireRedis().hgetall(this.key(tenantId));
    const values = Object.values(raw);
    if (!values.length) return [];
    return values
      .map((value) => this.parseFeature(value))
      .filter((value): value is Feature => Boolean(value));
  }

  async create(tenantId: string, payload: Record<string, unknown>) {
    const name = this.toString(payload.name);
    const color = this.toString(payload.color);
    const description = this.toString(payload.description) ?? undefined;

    if (!name || !color) {
      throw new Error('name and color are required');
    }

    const id = randomUUID();
    const feature: Feature = {
      id,
      name,
      color,
      description,
      createdAt: new Date().toISOString(),
    };
    await this.requireRedis().hset(this.key(tenantId), id, JSON.stringify(feature));
    return feature;
  }

  async delete(tenantId: string, id: string) {
    const removed = await this.requireRedis().hdel(this.key(tenantId), id);
    if (!removed) {
      throw new NotFoundException(`Feature ${id} not found`);
    }
    return { id, deleted: true };
  }

  private key(tenantId: string) {
    const tenant = tenantId.trim();
    if (!tenant) {
      throw new BadRequestException('tenantId is required');
    }
    return `${this.redisKeyPrefix}:tenant:${tenant}`;
  }

  private parseFeature(value: string) {
    try {
      const parsed = JSON.parse(value) as Feature;
      if (!parsed?.id || !parsed?.name || !parsed?.color) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private toString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private requireRedis() {
    if (!this.redis) {
      throw new Error('CRITICAL FATAL: features Redis client not initialized.');
    }
    return this.redis;
  }
}
