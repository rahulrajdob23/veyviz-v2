import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { readFileSync } from 'node:fs';
import { resolveSecretEnvValue } from '@veyviz/shared';
import type {
  LiveHdLease,
  LiveHdLeaseStore,
} from '../api/live/live-hd-lease.types';

export class LiveHdLeaseStoreUnavailableError extends Error {
  constructor(message = 'live HD lease store unavailable') {
    super(message);
    this.name = 'LiveHdLeaseStoreUnavailableError';
  }
}

const resolveLiveHdRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: [
      'LIVE_HD_LEASE_REDIS_URL_FILE',
      'REDIS_URL_FILE',
      'SHARED_REDIS_URL_FILE',
    ],
    valueKeys: ['LIVE_HD_LEASE_REDIS_URL', 'REDIS_URL', 'SHARED_REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  });

@Injectable()
export class RedisLiveHdLeaseStore
  implements LiveHdLeaseStore, OnModuleDestroy
{
  private client: Redis | null = null;
  private readonly redisUrl = resolveLiveHdRedisUrl();

  async onModuleDestroy() {
    if (this.client) {
      await this.client.quit().catch(() => undefined);
      this.client = null;
    }
  }

  async getLease(tenantId: string, leaseId: string) {
    const raw = await this.run((redis) => redis.get(this.leaseKey(tenantId, leaseId)));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as LiveHdLease;
    } catch {
      return null;
    }
  }

  async setLease(lease: LiveHdLease) {
    const ttlMs = this.ttlMs(lease.expiresAt);
    await this.run((redis) =>
      redis.set(
        this.leaseKey(lease.tenantId, lease.leaseId),
        JSON.stringify(lease),
        'PX',
        ttlMs,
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

  async addCameraLease(lease: LiveHdLease) {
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
      redis.zremrangebyscore(this.cameraKey(tenantId, agentId, cameraId), 0, nowMs),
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
      if (error instanceof LiveHdLeaseStoreUnavailableError) {
        throw error;
      }
      throw new LiveHdLeaseStoreUnavailableError(
        error instanceof Error ? error.message : 'live HD lease store unavailable',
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
    return `live:viewer-hd:lease:${tenantId}:${leaseId}`;
  }

  private cameraKey(tenantId: string, agentId: string, cameraId: string) {
    return `live:viewer-hd:camera:${tenantId}:${agentId}:${cameraId}`;
  }

  private idempotencyKey(tenantId: string, ownerSubject: string, key: string) {
    return `live:viewer-hd:idempotency:${tenantId}:${ownerSubject}:${key}`;
  }

  private ttlMs(expiresAt: number) {
    return Math.max(1_000, expiresAt - Date.now() + 30_000);
  }
}
