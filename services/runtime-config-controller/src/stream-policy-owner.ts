import Redis from 'ioredis';
import { readFileSync } from 'node:fs';
import type { CameraStreamPolicyRecord } from './authority-store';

export interface CameraStreamPolicyPublisher {
  publish(record: CameraStreamPolicyRecord): Promise<void>;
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

  async close(): Promise<void> {
    await this.redis.quit();
  }

  private async publishAiRegistry(record: CameraStreamPolicyRecord): Promise<void> {
    const registryKey = `${record.tenantId}:${record.cameraRecordId}`;
    const feedPath = `tenants/${record.tenantId}/agents/${record.agentId}/${record.cameraId}/hd_ai`;
    const directAddress = record.aiHdDirectAddress ?? '';
    const wantsDirect = record.aiHdDelivery === 'direct';
    const direct = wantsDirect && record.aiHdEnabled && directAddress !== '';
    // Direct delivery kills the cloud sink, so aiHdPath is blanked: an AI client that
    // has not adopted aiHdUrl must see "no cloud feed" rather than pull a dead path.
    // Both fields are always written so an HSET field-merge can never leave a stale
    // absolute URL sitting behind a disabled or cloud policy.
    // ponytail: known ceiling — an agentId/cameraId change leaves aiHdPath/aiHdUrl
    // stale until the next policy publish or a controller restart, which re-queues
    // every authoritative policy. Same ceiling aiHdPath already carried.
    const aiHdDelivery = record.aiHdDelivery ?? 'cloud';
    // 8555 is the connector's direct tailnet listener (DIRECT_FEED_RTSP_PORT in the
    // connector's config.py). 8554 there is its loopback-only relay, which refuses
    // off-box connections — a bare-IP address defaulted to 8554 is a dead URL that
    // looks alive.
    const aiHdUrl = direct
      ? `rtsp://${directAddress.includes(':') ? directAddress : `${directAddress}:8555`}/${feedPath}`
      : '';
    // Gated on the POLICY saying cloud, not on the direct URL being buildable. A
    // direct policy with no usable address must publish no feed at all: the
    // connector has already killed the cloud sink, so falling back to the cloud
    // path here hands the AI client an address that silently never carries frames.
    // Computed once and written to both the hash and the event so a consumer that
    // only watches ai:camera:events can still observe a cloud/direct path transition.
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
      'aiHdUrl',
      aiHdUrl,
    );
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
      'aiHdUrl',
      aiHdUrl,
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
