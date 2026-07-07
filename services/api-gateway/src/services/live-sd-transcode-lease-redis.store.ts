import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { readFileSync } from 'node:fs';
import { resolveSecretEnvValue } from '@veyviz/shared';
import type {
  LiveSdTranscodeLease,
  LiveSdTranscodeLeaseStore,
} from '../api/live/live-sd-transcode-lease.types';
import { LiveHdLeaseStoreUnavailableError } from './live-hd-lease-redis.store';

const resolveLiveSdTranscodeRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: [
      'LIVE_SD_TRANSCODE_LEASE_REDIS_URL_FILE',
      'LIVE_HD_LEASE_REDIS_URL_FILE',
      'REDIS_URL_FILE',
      'SHARED_REDIS_URL_FILE',
    ],
    valueKeys: [
      'LIVE_SD_TRANSCODE_LEASE_REDIS_URL',
      'LIVE_HD_LEASE_REDIS_URL',
      'REDIS_URL',
      'SHARED_REDIS_URL',
    ],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });

@Injectable()
export class RedisLiveSdTranscodeLeaseStore
  implements LiveSdTranscodeLeaseStore, OnModuleDestroy
{
  private client: Redis | null = null;
  private readonly redisUrl = resolveLiveSdTranscodeRedisUrl();

  async onModuleDestroy() {
    if (this.client) {
      await this.client.quit().catch(() => undefined);
      this.client = null;
    }
  }

  async getLease(tenantId: string, leaseId: string) {
    const raw = await this.run((redis) =>
      redis.get(this.leaseKey(tenantId, leaseId)),
    );
    if (!raw) return null;
    try {
      return JSON.parse(raw) as LiveSdTranscodeLease;
    } catch {
      return null;
    }
  }

  async setLease(lease: LiveSdTranscodeLease) {
    await this.run((redis) =>
      redis.set(
        this.leaseKey(lease.tenantId, lease.leaseId),
        JSON.stringify(lease),
        'PX',
        this.ttlMs(lease.expiresAt),
      ),
    );
  }

  async deleteLease(tenantId: string, leaseId: string) {
    await this.run((redis) => redis.del(this.leaseKey(tenantId, leaseId)));
  }

  async getIdempotentLeaseId(
    tenantId: string,
    ownerSubject: string,
    key: string,
  ) {
    return await this.run((redis) =>
      redis.get(this.idempotencyKey(tenantId, ownerSubject, key)),
    );
  }

  async setIdempotentLeaseId(
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
    expiresAt: number,
  ) {
    await this.run((redis) =>
      redis.set(
        this.idempotencyKey(tenantId, ownerSubject, key),
        leaseId,
        'PX',
        this.ttlMs(expiresAt),
      ),
    );
  }

  async addCameraLease(lease: LiveSdTranscodeLease) {
    await this.run((redis) =>
      redis.zadd(
        this.cameraKey(lease.tenantId, lease.agentId, lease.cameraId),
        lease.expiresAt,
        lease.leaseId,
      ),
    );
  }

  async removeCameraLease(
    tenantId: string,
    agentId: string,
    cameraId: string,
    leaseId: string,
  ) {
    await this.run((redis) =>
      redis.zrem(this.cameraKey(tenantId, agentId, cameraId), leaseId),
    );
  }

  async pruneCameraLeases(
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ) {
    await this.run((redis) =>
      redis.zremrangebyscore(
        this.cameraKey(tenantId, agentId, cameraId),
        0,
        nowMs,
      ),
    );
  }

  async listCameraLeaseIds(
    tenantId: string,
    agentId: string,
    cameraId: string,
  ) {
    return await this.run((redis) =>
      redis.zrangebyscore(
        this.cameraKey(tenantId, agentId, cameraId),
        Date.now() + 1,
        '+inf',
      ),
    );
  }

  private async run<T>(operation: (redis: Redis) => Promise<T>): Promise<T> {
    try {
      const redis = await this.getRedis();
      return await operation(redis);
    } catch (error) {
      throw new LiveHdLeaseStoreUnavailableError(
        error instanceof Error
          ? error.message
          : 'live SD transcode lease store unavailable',
      );
    }
  }

  private async getRedis() {
    if (!this.redisUrl) {
      throw new LiveHdLeaseStoreUnavailableError('Redis URL is not configured');
    }
    if (!this.client) {
      this.client = new Redis(this.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
      });
    }
    if (this.client.status === 'wait') {
      await this.client.connect();
    }
    if (this.client.status === 'end') {
      this.client = new Redis(this.redisUrl, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
      });
      await this.client.connect();
    }
    return this.client;
  }

  private leaseKey(tenantId: string, leaseId: string) {
    return `live:sd-h264:lease:${tenantId}:${leaseId}`;
  }

  private cameraKey(tenantId: string, agentId: string, cameraId: string) {
    return `live:sd-h264:camera:${tenantId}:${agentId}:${cameraId}`;
  }

  private idempotencyKey(tenantId: string, ownerSubject: string, key: string) {
    return `live:sd-h264:idempotency:${tenantId}:${ownerSubject}:${key}`;
  }

  private ttlMs(expiresAt: number) {
    return Math.max(1_000, expiresAt - Date.now() + 30_000);
  }
}
