import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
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

export type Roi = {
  id: string;
  type: string;
  featureId: string;
  name: string;
  color: string;
  points: unknown[];
  updatedAt: string;
};

const resolveTopologyRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['REDIS_URL_FILE', 'WATCHLIST_REDIS_URL_FILE'],
    valueKeys: ['REDIS_URL', 'WATCHLIST_REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  }) || 'redis://localhost:6379/0';

@Injectable()
export class PolygonsService implements OnModuleInit, OnModuleDestroy {
  private redis: Redis | null = null;
  private readonly loggerPrefix = 'polygons';
  private readonly redisUrl = resolveTopologyRedisUrl();

  async onModuleInit() {
    if (!isAlertsDomainEnabled('topology')) {
      return;
    }
    try {
      this.redis = new Redis(this.redisUrl, { lazyConnect: true });
      await this.redis.connect();
    } catch (error) {
      // Failing hard here is right — every polygon read and write needs Redis —
      // but the cause was being thrown away, so the one line an operator gets
      // for a dead service could not tell a wrong password from a wrong host
      // from a refused TLS handshake. Its sibling in `features.service.ts` logs
      // the underlying error before rethrowing; this one had nothing at all.
      throw new Error(
        `CRITICAL FATAL: REDIS_URL connection failed for polygon storage: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async onModuleDestroy() {
    await this.redis?.quit();
  }

  async list(tenantId: string, cameraId: string) {
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    const raw = await this.requireRedis().hgetall(this.cameraKey(tenantId, cameraId));
    const stored = Object.entries(raw);
    if (!stored.length) {
      return [];
    }

    const rois: Roi[] = [];
    const unreadable: string[] = [];
    for (const [field, entry] of stored) {
      const roi = this.parseRoi(entry);
      if (roi) {
        rois.push(roi);
      } else {
        unreadable.push(field);
      }
    }

    // An unreadable zone and a camera with no zones must not be the same answer.
    // Dropping the corrupt entries would return HTTP 200 with a short list, and
    // the drawing canvas saves back whatever list it was given as a whole-list
    // PUT (`replace` below deletes the key first) — so a silent drop here turns
    // one unparseable field into deletion of every zone the operator still has.
    // Refuse the read instead, and name the fields so it can be acted on. The
    // recovery path does not need this endpoint: DELETE /api/polygons?cameraId=
    // with no `id` clears the camera's stored zones outright.
    if (unreadable.length) {
      throw new InternalServerErrorException(
        `Stored zones for camera ${cameraId} are unreadable (${unreadable.length} of ${stored.length}: ${unreadable.join(', ')}); refusing to report a partial list`,
      );
    }

    return rois;
  }

  async replace(tenantId: string, cameraId: string, rois: unknown[]) {
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    if (!Array.isArray(rois)) {
      throw new BadRequestException('rois must be an array');
    }

    const key = this.cameraKey(tenantId, cameraId);
    const redis = this.requireRedis();
    await redis.del(key);

    if (rois.length > 0) {
      const payload: Record<string, string> = {};
      for (const roi of rois) {
        const parsed = this.coerceRoi(roi, cameraId);
        payload[parsed.id] = JSON.stringify(parsed);
      }
      await redis.hset(key, payload);
    }

    return { saved: rois.length };
  }

  async saveOne(tenantId: string, cameraId: string, body: Record<string, unknown>) {
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    const roi = this.coerceRoi(body, cameraId);
    await this.requireRedis().hset(this.cameraKey(tenantId, cameraId), roi.id, JSON.stringify(roi));
    return roi;
  }

  async remove(tenantId: string, cameraId: string, id?: string) {
    if (!cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    const redis = this.requireRedis();
    const key = this.cameraKey(tenantId, cameraId);

    if (id) {
      const removed = await redis.hdel(key, id);
      if (!removed) {
        throw new NotFoundException(`ROI ${id} not found`);
      }
      return { success: true };
    }

    await redis.del(key);
    return { success: true };
  }

  private cameraKey(tenantId: string, cameraId: string) {
    const tenant = tenantId.trim();
    if (!tenant) {
      throw new BadRequestException('tenantId is required');
    }
    return `${this.loggerPrefix}:tenant:${tenant}:camera:${cameraId}:rois`;
  }

  private coerceRoi(payload: unknown, _cameraId: string) {
    const safePayload = typeof payload === 'object' && payload !== null ? payload : {};
    const points = Array.isArray((safePayload as Record<string, unknown>).points)
      ? ((safePayload as Record<string, unknown>).points as unknown[])
      : [];
    if (!Array.isArray(points) || !points.length) {
      throw new BadRequestException('points[] is required');
    }
    const payloadObj = safePayload as Record<string, unknown>;
    const roiId =
      typeof payloadObj.id === 'string' && payloadObj.id.trim()
        ? payloadObj.id.trim()
        : randomUUID();
    return {
      id: roiId,
      type: this.toString(payloadObj.type) || 'polygon',
      featureId: this.toString(payloadObj.featureId) || '',
      name: this.toString(payloadObj.name) || '',
      color: this.toString(payloadObj.color) || '#00bcd4',
      points,
      updatedAt: new Date().toISOString(),
    };
  }

  private parseRoi(raw: string) {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed?.id || !Array.isArray(parsed.points)) {
        return null;
      }
      return parsed as Roi;
    } catch {
      return null;
    }
  }

  private toString(value: unknown) {
    return typeof value === 'string' ? value.trim() : undefined;
  }

  private requireRedis() {
    if (!this.redis) {
      throw new Error('CRITICAL FATAL: polygon Redis client not initialized.');
    }
    return this.redis;
  }
}
