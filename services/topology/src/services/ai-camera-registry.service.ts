import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { CameraEntity } from '../models/camera.model';
import { isAlertsDomainEnabled } from '../domains/runtime-domain';

type CameraRegistryPayload = {
  tenantId: string;
  id: string;
  agentId: string;
  cameraId: string;
  siteId: string;
  zoneId?: string;
  floorLabel?: string;
  zoneLabel?: string;
  rtspUrl?: string;
  permitted: boolean;
  lnprEnabled: boolean;
  gateControlEnabled: boolean;
  lprFlowRole: 'entry' | 'exit' | 'bidirectional';
  enabledAiRuleIntents: string[];
};

const resolveAiRedisUrl = () =>
  resolveSecretEnvValue({
    fileKeys: ['AI_REDIS_URL_FILE', 'REDIS_URL_FILE'],
    valueKeys: ['AI_REDIS_URL', 'REDIS_URL'],
    readFile: (filePath) => readFileSync(filePath, 'utf8'),
  }) || 'redis://localhost:6379/0';

@Injectable()
export class AiCameraRegistryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiCameraRegistryService.name);
  private redis: Redis | null = null;
  private ready = false;
  /**
   * Distinguishes "this runtime deliberately does not sync" from "the sync is
   * broken". Both used to look identical from `upsert`/`remove` — a bare
   * `return` — so a Redis outage at boot made every camera saved afterwards
   * quietly never reach the AI pipeline, for the life of the pod, with one line
   * at startup as the only evidence.
   */
  private connectFailed = false;
  private readonly redisUrl = resolveAiRedisUrl();
  private readonly cameraSetKey = process.env.AI_CAMERA_SET_KEY ?? 'ai:cameras';
  private readonly hashPrefix = process.env.AI_CAMERA_HASH_PREFIX ?? 'ai:camera';
  private readonly eventStreamKey = process.env.AI_CAMERA_EVENT_STREAM ?? 'ai:camera:events';

  async onModuleInit() {
    if (!isAlertsDomainEnabled('topology')) {
      this.logger.log('AI camera registry runtime skipped for current service domain.');
      return;
    }
    try {
      this.redis = new Redis(this.redisUrl, { lazyConnect: true });
      await this.redis.connect();
      this.ready = true;
      this.logger.log(`AI camera registry connected (${this.redisUrl})`);
    } catch (error) {
      this.connectFailed = true;
      this.logger.error(
        'Failed to connect to Redis for AI camera registry; every camera saved ' +
          'or deleted from now on will not reach the AI pipeline',
        error as Error,
      );
    }
  }

  async onModuleDestroy() {
    if (this.redis) {
      await this.redis.quit();
    }
    this.ready = false;
  }

  async upsert(camera: CameraEntity) {
    this.requireConnected();
    if (!this.ready || !this.redis) return;
    const tenantId = camera?.tenantId?.trim();
    if (!tenantId || !camera?.id) return;
    const payload = this.serialize(camera);
    // stream-policy-owner (runtime-config-controller) is the sole writer of
    // aiHdEnabled/aiHdPath/aiHdDelivery/aiHdUrl in the hash; this topology
    // upsert only computes them locally for the xadd event, which is
    // documented vendor surface and must keep its field shape.
    const aiHdEnabled = camera.streamPolicy?.aiHdEnabled === true;
    const aiHdPath = aiHdEnabled
      ? `tenants/${camera.tenantId}/agents/${camera.agentId}/${camera.cameraId}/hd_ai`
      : '';
    const registryKey = this.registryKey(tenantId, camera.id);
    const key = this.hashKey(registryKey);
    const pipeline = this.redis.multi();
    pipeline.hset(
      key,
      Object.entries(payload).flatMap(([k, v]) => [k, this.toString(v)]),
    );
    pipeline.sadd(this.cameraSetKey, registryKey);
    if (this.eventStreamKey) {
      pipeline.xadd(
        this.eventStreamKey,
        '*',
        'op',
        'upsert',
        'tenantId',
        tenantId,
        'cameraRegistryKey',
        registryKey,
        'cameraId',
        camera.id,
        'agentId',
        camera.agentId,
        'siteId',
        camera.siteId,
        'zoneId',
        payload.zoneId ?? '',
        'rtspUrl',
        payload.rtspUrl ?? '',
        'permitted',
        this.toString(payload.permitted),
        'lnprEnabled',
        this.toString(payload.lnprEnabled),
        'gateControlEnabled',
        this.toString(payload.gateControlEnabled),
        'lprFlowRole',
        payload.lprFlowRole,
        'enabledAiRuleIntents',
        this.toString(payload.enabledAiRuleIntents),
        'aiHdEnabled',
        this.toString(aiHdEnabled),
        'aiHdPath',
        aiHdPath,
      );
    }
    await pipeline.exec();
  }

  /**
   * Throws when the registry connection failed at boot, so the caller's own
   * "saved, but did not reach the AI pipeline" warning fires per camera rather
   * than the write disappearing into a `return`. A runtime where this registry
   * is deliberately switched off still falls through to the silent return
   * below — that one is a choice, not a failure.
   */
  private requireConnected() {
    if (this.connectFailed) {
      throw new Error('AI camera registry Redis is unavailable');
    }
  }

  async remove(camera: Pick<CameraEntity, 'tenantId' | 'id'>) {
    this.requireConnected();
    if (!this.ready || !this.redis) return;
    const tenantId = camera?.tenantId?.trim();
    const cameraId = camera?.id?.trim();
    if (!tenantId || !cameraId) return;
    const registryKey = this.registryKey(tenantId, cameraId);
    const pipeline = this.redis.multi();
    pipeline.del(this.hashKey(registryKey));
    pipeline.srem(this.cameraSetKey, registryKey);
    if (this.eventStreamKey) {
      pipeline.xadd(
        this.eventStreamKey,
        '*',
        'op',
        'delete',
        'tenantId',
        tenantId,
        'cameraRegistryKey',
        registryKey,
        'cameraId',
        cameraId,
      );
    }
    await pipeline.exec();
  }

  private serialize(camera: CameraEntity): CameraRegistryPayload {
    return {
      tenantId: camera.tenantId,
      id: camera.id,
      agentId: camera.agentId,
      cameraId: camera.cameraId,
      siteId: camera.siteId,
      zoneId: camera.zoneId,
      floorLabel: camera.floorLabel,
      zoneLabel: camera.zoneLabel,
      rtspUrl: camera.rtspUrl,
      permitted: camera.permitted !== false,
      lnprEnabled: camera.lnprEnabled === true,
      gateControlEnabled: camera.gateControlEnabled === true,
      lprFlowRole:
        camera.lprFlowRole === 'entry' || camera.lprFlowRole === 'exit'
          ? camera.lprFlowRole
          : 'bidirectional',
      enabledAiRuleIntents: Array.isArray(camera.enabledAiRuleIntents)
        ? camera.enabledAiRuleIntents
        : [],
    };
  }

  private hashKey(cameraId: string) {
    return `${this.hashPrefix}:${cameraId}`;
  }

  private registryKey(tenantId: string, cameraId: string) {
    return `${tenantId}:${cameraId}`;
  }

  private toString(value: unknown) {
    if (Array.isArray(value)) return JSON.stringify(value);
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (value === undefined || value === null) return '';
    return String(value);
  }
}
