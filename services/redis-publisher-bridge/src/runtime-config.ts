// Deep path on purpose: '@veyviz/shared' is an `export *` barrel, so importing
// one constant loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  REDIS_PUBLISHER_ALLOWED_STREAMS,
  isMeasurementV2StreamId,
  type RedisPublisherAllowedStream,
} from '@veyviz/shared/dist/domain/redis-publisher';
import { readFileSync } from 'node:fs';
import {
  keySchemaOf,
  producerGenerationOf,
  type RegisteredRedisPublisher,
} from './redis-publisher-bridge';

export type RedisPublisherBridgeRuntimeConfig = {
  gatewayUrl: string;
  internalUrl: string;
  analyticsUrl: string;
  deadLetterUrl: string;
  publishers: RegisteredRedisPublisher[];
  streams: string[];
  blockMs: number;
  count: number;
  pollLogIntervalMs: number;
  consumerName: string;
  /** Pack 08 G12. Off unless an operator turns it on; see `CONSUMERLESS_STREAM`. */
  acceptImgStream: boolean;
  acceptMeasurementStream: boolean;
  measurementSourceStartId?: string;
  measurementInternalStartId?: string;
  aclFragment?: string;
  runtimeRegistry: {
    enabled: boolean;
    refreshMs: number;
    lifecycleHost: string;
    lifecyclePort: number;
    internalToken: string;
  };
};

const ALLOWED_STREAMS = new Set<string>(REDIS_PUBLISHER_ALLOWED_STREAMS);
const DEFAULT_BLOCK_MS = 5000;
const DEFAULT_COUNT = 50;
const DEFAULT_REGISTRY_REFRESH_MS = 60000;
const DEFAULT_POLL_LOG_INTERVAL_MS = 60000;

type FileReader = (filePath: string) => string;

const defaultReadFile: FileReader = (filePath) => readFileSync(filePath, 'utf8');

function resolveEnvValue(
  env: Record<string, string | undefined>,
  key: string,
  readFile: FileReader,
): string {
  const filePath = env[`${key}_FILE`]?.trim();
  if (filePath) {
    return readFile(filePath).trim();
  }
  return env[key]?.trim() ?? '';
}

function requireEnv(
  env: Record<string, string | undefined>,
  key: string,
  readFile: FileReader,
): string {
  const value = resolveEnvValue(env, key, readFile);
  if (!value) {
    throw new Error(`${key} is required`);
  }
  return value;
}

function requireRedissUrl(value: string, key: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${key} must be a valid Redis URL`);
  }
  if (parsed.protocol !== 'rediss:') {
    throw new Error(`${key} must use rediss://`);
  }
  return value;
}

function parsePositiveInteger(value: string | undefined, fallback: number, key: string): number {
  if (!value?.trim()) {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${key} must be a positive integer`);
  }
  return parsed;
}

function parseBoolean(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
}

function readString(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`publisher ${field} is required`);
  }
  return value.trim();
}

export function parsePublisherRegistry(value: string): RegisteredRedisPublisher[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(
      `REDIS_PUBLISHER_REGISTRATIONS_JSON must be valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error('REDIS_PUBLISHER_REGISTRATIONS_JSON must be an array');
  }

  return parsed.map((entry) => {
    if (!entry || typeof entry !== 'object') {
      throw new Error('publisher entry must be an object');
    }
    const record = entry as Record<string, unknown>;
    const allowedStreamsValue = record.allowedStreams;
    if (!Array.isArray(allowedStreamsValue) || allowedStreamsValue.length === 0) {
      throw new Error('publisher allowedStreams is required');
    }

    const allowedStreams = allowedStreamsValue.map((stream) => {
      const streamName = readString(stream, 'allowedStreams[]');
      if (!ALLOWED_STREAMS.has(streamName)) {
        throw new Error(`unsupported stream ${streamName}`);
      }
      return streamName as RedisPublisherAllowedStream;
    });

    const status = readString(record.status, 'status');
    if (status !== 'active' && status !== 'revoked') {
      throw new Error(`unsupported publisher status ${status}`);
    }

    const keySchema = record.keySchema;
    if (keySchema !== undefined && keySchema !== 'v1' && keySchema !== 'v2') {
      throw new Error(`unsupported publisher keySchema ${String(keySchema)}`);
    }

    const publisher: RegisteredRedisPublisher = {
      publisherId: readString(record.publisherId, 'publisherId'),
      tenantId: readString(record.tenantId, 'tenantId'),
      username: readString(record.username, 'username'),
      // The resolver validates the raw value; do not trim or coerce malformed explicit input.
      producerGeneration: record.producerGeneration as string | undefined,
      status,
      allowedStreams,
      keySchema: keySchema ?? 'v1',
    };
    return { ...publisher, producerGeneration: producerGenerationOf(publisher) };
  });
}

/** Mirrors the lifecycle ACL builder: the bridge must read exactly the keys Redis grants. */
export function toTenantStreamKey(publisher: RegisteredRedisPublisher, stream: string): string {
  return keySchemaOf(publisher) === 'v2'
    ? `tenant:${publisher.tenantId}:publisher:${publisher.username}:${stream}`
    : `tenant:${publisher.tenantId}:${stream}`;
}

export function buildTenantStreamKeys(publishers: RegisteredRedisPublisher[]): string[] {
  const streams = new Set<string>();
  for (const publisher of publishers) {
    if (publisher.status !== 'active') {
      continue;
    }
    for (const stream of publisher.allowedStreams) {
      streams.add(toTenantStreamKey(publisher, stream));
    }
  }
  return [...streams].sort();
}

export function parseBridgeConfig(
  env: Record<string, string | undefined> = process.env,
  readFile: FileReader = defaultReadFile,
): RedisPublisherBridgeRuntimeConfig {
  const gatewayUrl = requireRedissUrl(
    requireEnv(env, 'REDIS_PUBLISHER_GATEWAY_URL', readFile),
    'REDIS_PUBLISHER_GATEWAY_URL',
  );
  const internalUrl = requireEnv(env, 'REDIS_INTERNAL_URL', readFile);
  const analyticsUrl = requireEnv(env, 'REDIS_ANALYTICS_URL', readFile);
  const deadLetterUrl =
    resolveEnvValue(env, 'REDIS_PUBLISHER_DEAD_LETTER_URL', readFile) || internalUrl;
  const publishers = parsePublisherRegistry(
    requireEnv(env, 'REDIS_PUBLISHER_REGISTRATIONS_JSON', readFile),
  );
  const streams = buildTenantStreamKeys(publishers);
  const aclFragment = resolveEnvValue(env, 'REDIS_PUBLISHER_ACL_FRAGMENT', readFile);
  const runtimeRegistryEnabled = parseBoolean(env.REDIS_PUBLISHER_RUNTIME_REGISTRY_ENABLED);
  const internalToken = runtimeRegistryEnabled
    ? requireEnv(env, 'REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN', readFile)
    : resolveEnvValue(env, 'REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN', readFile);
  const measurementSourceStartId = env.MEASUREMENT_V2_REDIS_SOURCE_START_ID || undefined;
  if (measurementSourceStartId !== undefined && !isMeasurementV2StreamId(measurementSourceStartId))
    throw new Error('MEASUREMENT_V2_REDIS_SOURCE_START_ID must be a canonical unsigned numeric stream ID');

  const measurementInternalStartId = env.MEASUREMENT_V2_REDIS_START_ID || undefined;
  if (measurementInternalStartId !== undefined && !isMeasurementV2StreamId(measurementInternalStartId))
    throw new Error('MEASUREMENT_V2_REDIS_START_ID must be a canonical unsigned numeric stream ID');

  return {
    gatewayUrl,
    internalUrl,
    analyticsUrl,
    deadLetterUrl,
    publishers,
    streams,
    blockMs: parsePositiveInteger(
      env.REDIS_PUBLISHER_BRIDGE_BLOCK_MS,
      DEFAULT_BLOCK_MS,
      'REDIS_PUBLISHER_BRIDGE_BLOCK_MS',
    ),
    count: parsePositiveInteger(
      env.REDIS_PUBLISHER_BRIDGE_COUNT,
      DEFAULT_COUNT,
      'REDIS_PUBLISHER_BRIDGE_COUNT',
    ),
    pollLogIntervalMs: parsePositiveInteger(
      env.REDIS_PUBLISHER_BRIDGE_POLL_LOG_INTERVAL_MS,
      DEFAULT_POLL_LOG_INTERVAL_MS,
      'REDIS_PUBLISHER_BRIDGE_POLL_LOG_INTERVAL_MS',
    ),
    // `HOSTNAME` is the pod name in Kubernetes, so two replicas cannot end up sharing one
    // consumer identity and reclaiming each other's in-flight entries. It is stable across a
    // StatefulSet restart and changes on a Deployment restart — a changed name orphans the old
    // consumer's pending entries, which XAUTOCLAIM then reclaims, so nothing is lost either
    // way. This does NOT make a second replica safe on its own: see the replica note in
    // docs/platform/multi-tenant-provisioning/delivery/contract-requests/l5-2.md.
    consumerName:
      env.REDIS_PUBLISHER_BRIDGE_CONSUMER_NAME?.trim() ||
      env.HOSTNAME?.trim() ||
      'redis-publisher-bridge-1',
    acceptImgStream: parseBoolean(env.REDIS_PUBLISHER_BRIDGE_ACCEPT_IMG_STREAM),
    acceptMeasurementStream: env.MEASUREMENT_V2_REDIS_INGEST_ENABLED?.trim() === 'true',
    measurementSourceStartId,
    measurementInternalStartId,
    aclFragment: aclFragment || undefined,
    runtimeRegistry: {
      enabled: runtimeRegistryEnabled,
      refreshMs: parsePositiveInteger(
        env.REDIS_PUBLISHER_REGISTRY_REFRESH_MS,
        DEFAULT_REGISTRY_REFRESH_MS,
        'REDIS_PUBLISHER_REGISTRY_REFRESH_MS',
      ),
      lifecycleHost:
        env.REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST?.trim() || 'redis-publisher-lifecycle-service',
      lifecyclePort: parsePositiveInteger(
        env.REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT,
        7013,
        'REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT',
      ),
      internalToken,
    },
  };
}
