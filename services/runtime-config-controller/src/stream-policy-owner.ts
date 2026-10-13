import Redis from 'ioredis';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  AiWakeNoticeSchema,
  AiWakeRuntimeAssociationSchema,
  buildAiWakeTopic,
  type AiWakeRuntimeAssociation,
} from '@veyviz/contracts';
import type { CameraStreamPolicyRecord } from './authority-store';

export interface CameraStreamPolicyPublisher {
  publish(record: CameraStreamPolicyRecord): Promise<void>;
  publishAiSyncChanged?(
    association: AiWakeRuntimeAssociation,
    sourceEventId: string,
  ): Promise<void>;
  close?(): Promise<void>;
}

type StreamPolicyPublisherOptions = {
  redis?: Redis;
  fetch?: typeof fetch;
  mqttBridgeBaseUrl?: string;
  mqttBridgeToken?: string;
};

const ALLOWED_MQTT_BRIDGE_BASES = new Set([
  'http://mqtt-bridge:4000',
  'https://mqtt-bridge:4443',
  'https://mqtt-bridge-tls:4443',
]);

export class RuntimeConfigStreamPolicyPublisher implements CameraStreamPolicyPublisher {
  private readonly fetchFn: typeof fetch;
  private readonly mqttBridgeBaseUrl: string;
  private readonly mqttBridgeToken: string;

  constructor(
    private readonly redis: Redis,
    options: StreamPolicyPublisherOptions = {},
  ) {
    this.fetchFn = options.fetch ?? fetch;
    this.mqttBridgeBaseUrl = normalizeMqttBridgeBase(
      options.mqttBridgeBaseUrl ?? process.env.MQTT_BRIDGE_INTERNAL_BASE ?? '',
    );
    this.mqttBridgeToken =
      options.mqttBridgeToken ??
      resolveSecret('MQTT_BRIDGE_INTERNAL_TOKEN', 'MQTT_BRIDGE_INTERNAL_TOKEN_FILE');
    if (!this.mqttBridgeToken) throw new Error('mqtt_bridge_internal_token_required');
  }

  static async createFromEnv(env: NodeJS.ProcessEnv = process.env) {
    const redisUrl = resolveSecretFromEnv(env, 'AI_REDIS_URL', 'AI_REDIS_URL_FILE');
    if (!redisUrl) throw new Error('runtime_config_ai_redis_url_required');
    const redis = new Redis(redisUrl, { lazyConnect: true });
    await redis.connect();
    return new RuntimeConfigStreamPolicyPublisher(redis, {
      mqttBridgeBaseUrl: env.MQTT_BRIDGE_INTERNAL_BASE,
      mqttBridgeToken: resolveSecretFromEnv(
        env,
        'MQTT_BRIDGE_INTERNAL_TOKEN',
        'MQTT_BRIDGE_INTERNAL_TOKEN_FILE',
      ),
    });
  }

  async publish(record: CameraStreamPolicyRecord): Promise<void> {
    await this.publishAiRegistry(record);
    const response = await this.fetchFn(`${this.mqttBridgeBaseUrl}/bridge/stream-policy`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': this.mqttBridgeToken,
      },
      body: JSON.stringify({
        ...record,
        // Demand transitions carry their own reason; the operator path leaves it
        // unset and publishes byte-identically to before.
        reason: record.reason ?? 'inventory_toggle',
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      throw new Error(`mqtt_bridge_stream_policy_rejected_${response.status}`);
    }
    await response.text();
  }

  async publishAiSyncChanged(
    rawAssociation: AiWakeRuntimeAssociation,
    sourceEventId: string,
  ): Promise<void> {
    const association = AiWakeRuntimeAssociationSchema.parse(rawAssociation);
    if (association.family !== 'topology') throw new Error('runtime_config_ai_sync_family_mismatch');
    const createdAt = new Date();
    const createdAtIso = createdAt.toISOString();
    const noticeId = `sync-${createHash('sha256')
      .update(
        `${sourceEventId}\0${association.tenantId}\0${association.serviceClientId}\0${association.associationVersion}`,
      )
      .digest('hex')}`;
    const notice = AiWakeNoticeSchema.parse({
      schemaVersion: 'veyviz.ai-wake.v1',
      noticeId,
      kind: 'ai.sync.changed',
      family: 'topology',
      tenantId: association.tenantId,
      connectorAgentId: association.connectorAgentId,
      serviceClientId: association.serviceClientId,
      associationVersion: association.associationVersion,
      createdAt: createdAtIso,
      expiresAt: new Date(createdAt.getTime() + 60_000).toISOString(),
    });
    const route = {
      tenantId: association.tenantId,
      connectorAgentId: association.connectorAgentId,
      serviceClientId: association.serviceClientId,
    };
    const response = await this.fetchFn(`${this.mqttBridgeBaseUrl}/bridge/ai-notices`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': this.mqttBridgeToken,
      },
      body: JSON.stringify({
        tenantId: association.tenantId,
        topic: buildAiWakeTopic(route),
        notice,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error(`mqtt_bridge_ai_sync_rejected_${response.status}`);
    const acknowledgement = (await response.json()) as { accepted?: unknown; noticeId?: unknown };
    if (acknowledgement.accepted !== true || acknowledgement.noticeId !== noticeId) {
      throw new Error('mqtt_bridge_ai_sync_acknowledgement_invalid');
    }
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }

  private async publishAiRegistry(record: CameraStreamPolicyRecord): Promise<void> {
    const registryKey = `${record.tenantId}:${record.cameraRecordId}`;
    const feedPath = `tenants/${record.tenantId}/agents/${record.agentId}/${record.cameraId}/hd_ai`;
    const wantsDirect = record.aiHdDelivery === 'direct';
    const aiHdDelivery = record.aiHdDelivery ?? 'cloud';
    // Direct delivery kills the cloud sink, so aiHdPath is blanked and no address is
    // published in its place. The registry tells an AI client only whether the feed is
    // on and whether it is cloud or direct; the routable address comes from the read
    // ticket the client must request anyway, which is built from the connector's own
    // live report of its listener and fails closed when that listener is not running.
    // ponytail: known ceiling — an agentId/cameraId change leaves aiHdPath stale until
    // the next policy publish or a controller restart, which re-queues every
    // authoritative policy.
    const aiHdPath = record.aiHdEnabled && !wantsDirect ? feedPath : '';
    const pipeline = this.redis.multi();
    pipeline.hset(
      `ai:camera:${registryKey}`,
      'aiHdEnabled',
      record.aiHdEnabled ? 'true' : 'false',
      'aiHdPath',
      aiHdPath,
      'aiHdDelivery',
      aiHdDelivery,
    );
    // HSET merges fields, so a camera written before aiHdUrl was retired would keep its
    // last absolute URL forever. Deleted explicitly: an AI client must not find a stale
    // address sitting beside a current policy.
    pipeline.hdel(`ai:camera:${registryKey}`, 'aiHdUrl');
    pipeline.sadd('ai:cameras', registryKey);
    pipeline.xadd(
      'ai:camera:events',
      '*',
      'op',
      'stream-policy',
      'tenantId',
      record.tenantId,
      'cameraRegistryKey',
      registryKey,
      'cameraId',
      record.cameraRecordId,
      'agentId',
      record.agentId,
      'aiHdEnabled',
      record.aiHdEnabled ? 'true' : 'false',
      'aiHdPath',
      aiHdPath,
      'aiHdDelivery',
      aiHdDelivery,
      'version',
      String(record.version),
    );
    const results = await pipeline.exec();
    const failed = results?.find(([error]) => Boolean(error));
    if (failed?.[0]) throw failed[0];
  }
}

function normalizeMqttBridgeBase(value: string) {
  const normalized = value.trim().replace(/\/+$/, '');
  if (!ALLOWED_MQTT_BRIDGE_BASES.has(normalized)) {
    throw new Error('mqtt_bridge_internal_base_not_allowlisted');
  }
  return normalized;
}

function resolveSecret(valueKey: string, fileKey: string) {
  return resolveSecretFromEnv(process.env, valueKey, fileKey);
}

function resolveSecretFromEnv(env: NodeJS.ProcessEnv, valueKey: string, fileKey: string) {
  const direct = env[valueKey]?.trim();
  if (direct) return direct;
  const path = env[fileKey]?.trim();
  return path ? readFileSync(path, 'utf8').trim() : '';
}
