import { BRIDGE_SUBSCRIPTION_OPTIONS, bridgeSubscriptionResult } from './mqtt-subscription.js';
import 'dotenv/config';
import http from 'http';
import { Duplex } from 'stream';
import { WebSocketServer, WebSocket } from 'ws';
import mqtt, { IClientOptions, IClientPublishOptions, IPublishPacket, Packet } from 'mqtt';
import { Registry, collectDefaultMetrics, Counter, Gauge } from 'prom-client';
import Redis from 'ioredis';
import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { SignJWT, jwtVerify } from 'jose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
// The `.js` is required: this service emits ESM, and Node's ESM resolver adds no extension.
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env.js';
import { closeSocketWhenTicketExpires } from '@veyviz/shared/dist/ws/socket-expiry.js';
import {
  RedisFallbackDemandStore,
  type FallbackDemandPayload,
  type FallbackDemandRedisClient,
  type FallbackDemandSession,
  buildFallbackDemandTopic,
  fallbackDemandTargetMatchesTicket,
  normalizeFallbackDemandParams,
  parseFallbackDemandTarget,
  BRIDGE_SUBSCRIPTIONS,
  parseCameraTopic,
} from './topic-routing.js';
import {
  buildHeartbeatForwardPayload,
  buildLiveHdControlPublish,
  buildLiveStateThrottleKey,
  buildLiveStateForwardPayload,
  buildTenantMqttUserProperties,
  FrameLiveStateForwarder,
  frameBroadcastReceipt,
  type HubLiveStatus,
  type LiveStateForwardPayload,
  type LiveStateThrottleKind,
  normalizeHubLiveStatus,
  type RawHeartbeatPayload,
  requireTelemetryTenantId,
} from './telemetry-forwarding.js';
import { createBridgeServiceTokenProvider } from './bridge-token.js';
import { handleAiWakePublish } from './ai-wake-publish.js';
import { AiSessionControl } from './ai-session-control.js';
import { buildRetainedStreamPolicyPayload } from './stream-policy-payload.js';
import { RetainedStreamPolicies } from './retained-stream-policies.js';

// ---------- ENV ----------
const readSecretText = (filePath: string) => readFileSync(filePath, 'utf8');
const PORT = Number(process.env.MQTT_BRIDGE_PORT || 4000);
const HOST = process.env.MQTT_BRIDGE_HOST?.trim() || '0.0.0.0';
const MQTT_URL = process.env.MQTT_URL || 'mqtt://localhost:1883';
const MQTT_USERNAME = process.env.MQTT_USERNAME || process.env.MQTT_USER;
const MQTT_PASSWORD =
  resolveSecretEnvValue({
    fileKeys: ['MQTT_PASSWORD_FILE', 'MQTT_PASS_FILE'],
    valueKeys: ['MQTT_PASSWORD', 'MQTT_PASS'],
    readFile: readSecretText,
  }) || undefined;
const MQTT_TLS_ENABLED = process.env.MQTT_TLS_ENABLED === 'true';
const MQTT_TLS_CA_CERT_FILE = process.env.MQTT_TLS_CA_CERT_FILE?.trim() || '';
const MQTT_TLS_CLIENT_CERT_FILE = process.env.MQTT_TLS_CLIENT_CERT_FILE?.trim() || '';
const MQTT_TLS_CLIENT_KEY_FILE = process.env.MQTT_TLS_CLIENT_KEY_FILE?.trim() || '';
const MQTT_TLS_INSECURE_SKIP_VERIFY = process.env.MQTT_TLS_INSECURE_SKIP_VERIFY === 'true';
const MQTT_MTLS_REQUIRED = process.env.MQTT_MTLS_REQUIRED === 'true';
const LRU_CAP = Number(process.env.FRAME_LRU_CAP || 512);
const QUEUE_MAX = Number(process.env.WS_QUEUE_MAX || 5);
const normalizeGatewayBase = (value?: string) => {
  const cleaned = (value || 'https://api-gateway-core:3443').replace(/\/$/, '');
  return cleaned || 'https://api-gateway-core:3443';
};

const API_GATEWAY_BASE = normalizeGatewayBase(process.env.API_GATEWAY_BASE);
const API_GATEWAY_HEARTBEAT_BASE = normalizeGatewayBase(
  process.env.API_GATEWAY_BASE_HEARTBEAT || API_GATEWAY_BASE,
);
const API_GATEWAY_LIVE_STATE_BASE = normalizeGatewayBase(
  process.env.API_GATEWAY_BASE_LIVE_STATE || API_GATEWAY_BASE,
);
const INTERNAL_SERVICE_TOKEN = resolveSecretEnvValue({
  fileKeys: ['INTERNAL_SERVICE_TOKEN_FILE'],
  valueKeys: ['INTERNAL_SERVICE_TOKEN'],
  readFile: readSecretText,
});
if (!INTERNAL_SERVICE_TOKEN) {
  throw new Error(
    'CRITICAL FATAL: INTERNAL_SERVICE_TOKEN is required for mqtt-bridge internal calls.',
  );
}
const INBOUND_INTERNAL_SERVICE_TOKEN =
  resolveSecretEnvValue({
    fileKeys: ['MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN_FILE'],
    valueKeys: ['MQTT_BRIDGE_INBOUND_INTERNAL_SERVICE_TOKEN'],
    readFile: readSecretText,
  }) || INTERNAL_SERVICE_TOKEN;

const AI_CLIENT_MQTT_FORWARD_URL = process.env.AI_CLIENT_MQTT_FORWARD_URL?.trim();
if (AI_CLIENT_MQTT_FORWARD_URL && AI_CLIENT_MQTT_FORWARD_URL !== 'http://ai-client-mqtt:4000/bridge/ai-client-notices')
  throw new Error('AI MQTT notice forward target is not approved');
const REDIS_URL = resolveSecretEnvValue({
  fileKeys: ['REDIS_URL_FILE', 'SHARED_REDIS_URL_FILE'],
  valueKeys: ['REDIS_URL', 'SHARED_REDIS_URL'],
  readFile: readSecretText,
});
const INSTANCE_ID =
  process.env.MQTT_BRIDGE_INSTANCE_ID || `mqtt-bridge-${process.pid}-${Date.now()}`;
const FRAME_CHANNEL_PREFIX = process.env.MQTT_BRIDGE_FRAME_CHANNEL_PREFIX || 'mqtt-bridge:frames';
const STATE_CHANNEL = process.env.MQTT_BRIDGE_STATE_CHANNEL || 'mqtt-bridge:state:events';
const configuredFallbackDemandTtlMs = Number(process.env.MQTT_FALLBACK_DEMAND_TTL_MS || 60_000);
const FALLBACK_DEMAND_TTL_MS = Number.isFinite(configuredFallbackDemandTtlMs)
  ? Math.max(5_000, Math.min(configuredFallbackDemandTtlMs, 5 * 60_000))
  : 60_000;
const FALLBACK_DEMAND_RENEW_MS = Math.max(2_000, Math.floor(FALLBACK_DEMAND_TTL_MS / 3));
const FALLBACK_DEMAND_KEY_PREFIX =
  process.env.MQTT_BRIDGE_FALLBACK_DEMAND_KEY_PREFIX || 'mqtt-bridge:sd-fallback-demand';
const SD_FALLBACK_MAX_SESSIONS_PER_USER_CAMERA = Math.max(
  1,
  Math.min(Number(process.env.SD_FALLBACK_MAX_SESSIONS_PER_USER_CAMERA || 4), 20),
);
const FORBIDDEN_QUERY_KEYS = new Set([
  'access_token',
  'id_token',
  'token',
  'ticket',
  'jwt',
  'authorization',
  'assertion',
  'bearer',
]);
const CORS_ALLOWED_ORIGINS =
  process.env.CORS_ALLOWED_ORIGINS?.split(',')
    .map((value) => value.trim())
    .filter(Boolean) ?? [];
if (!process.env.CORS_ALLOWED_ORIGINS || !CORS_ALLOWED_ORIGINS.length) {
  throw new Error('CRITICAL FATAL: CORS_ALLOWED_ORIGINS environment variable is missing.');
}
if (CORS_ALLOWED_ORIGINS.includes('*')) {
  throw new Error(
    'CRITICAL FATAL: CORS wildcard origin (*) is not allowed in mqtt-bridge. Use explicit origin list.',
  );
}
const FALLBACK_CORS_ORIGIN = CORS_ALLOWED_ORIGINS[0] ?? '';

function mqttFirstString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function mqttTenantMatchesTopic(topicTenantId: string, userPropertiesTenantId: string) {
  return topicTenantId.trim() === userPropertiesTenantId.trim();
}

const MQTT_SCHEME = (() => {
  try {
    return new URL(MQTT_URL).protocol.replace(':', '').toLowerCase();
  } catch {
    return MQTT_URL.toLowerCase().startsWith('mqtts://') ? 'mqtts' : 'mqtt';
  }
})();

function readOptionalFile(path: string, label: string): Buffer | undefined {
  if (!path) return undefined;
  try {
    return readFileSync(path);
  } catch (error) {
    throw new Error(
      `CRITICAL FATAL: ${label} file is not readable at ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function buildMqttTlsOptions(): Partial<IClientOptions> {
  const tlsEnabled = MQTT_TLS_ENABLED || MQTT_SCHEME === 'mqtts';
  if (!tlsEnabled) return {};
  const cert = readOptionalFile(MQTT_TLS_CLIENT_CERT_FILE, 'MQTT_TLS_CLIENT_CERT_FILE');
  const key = readOptionalFile(MQTT_TLS_CLIENT_KEY_FILE, 'MQTT_TLS_CLIENT_KEY_FILE');
  if (MQTT_MTLS_REQUIRED && (!cert || !key)) {
    throw new Error(
      'CRITICAL FATAL: MQTT_MTLS_REQUIRED=true needs MQTT_TLS_CLIENT_CERT_FILE and MQTT_TLS_CLIENT_KEY_FILE',
    );
  }
  return {
    ca: readOptionalFile(MQTT_TLS_CA_CERT_FILE, 'MQTT_TLS_CA_CERT_FILE'),
    cert,
    key,
    rejectUnauthorized: !MQTT_TLS_INSECURE_SKIP_VERIFY,
  };
}

type VerifiedUser = {
  sub: string;
  tenantId: string;
  roles: string[];
  agentId?: string;
  cameraId?: string;
  /**
   * The ticket's own `exp`, in milliseconds, and it was DISCARDED before this field existed.
   * `consumeWsTicket` verified the expiry and then dropped it, so the upgrade path had nothing to
   * bound the socket with and `/ws/sd` and `/ws/state` ran until the client disconnected -- past
   * the ticket, past a revocation, past an operator suspension.
   *
   * REQUIRED, `| undefined` rather than optional, for the same reason as the upgrade metadata: this
   * package has no test harness, so the type is the only thing that can stop the field being
   * dropped again. Optional let a mutation delete it from the return with `tsc` still clean.
   */
  ticketExpiresAtMs: number | undefined;
};
type TenantWebSocket = WebSocket & {
  tenantId?: string;
  userSub?: string;
  agentId?: string;
  cameraId?: string;
};

type WsTicketScope = 'sd' | 'state';
const WS_TICKET_SECRET = resolveSecretEnvValue({
  fileKeys: ['MQTT_BRIDGE_WS_TICKET_SECRET_FILE', 'WS_TICKET_SECRET_FILE'],
  valueKeys: ['MQTT_BRIDGE_WS_TICKET_SECRET', 'WS_TICKET_SECRET'],
  readFile: readSecretText,
});
if (!WS_TICKET_SECRET) {
  throw new Error('CRITICAL FATAL: MQTT_BRIDGE_WS_TICKET_SECRET or WS_TICKET_SECRET is required.');
}
const WS_TICKET_KEY = new TextEncoder().encode(WS_TICKET_SECRET);
const WS_TICKET_ISSUER = process.env.MQTT_BRIDGE_WS_TICKET_ISSUER || 'veyviz-mqtt-bridge';
const WS_TICKET_AUDIENCE = process.env.MQTT_BRIDGE_WS_TICKET_AUDIENCE || 'veyviz-mqtt-ws';
const consumedWsTicketJti = new Map<string, number>();

function clampWsTicketTtlMs(ttlMs: number): number {
  if (!Number.isFinite(ttlMs)) return 60_000;
  return Math.max(5_000, Math.min(Math.floor(ttlMs), 5 * 60_000));
}

function consumeTicketJtiOnce(jti: string, expSeconds?: number): boolean {
  const now = Date.now();
  for (const [key, expiry] of consumedWsTicketJti.entries()) {
    if (expiry <= now) {
      consumedWsTicketJti.delete(key);
    }
  }
  const existing = consumedWsTicketJti.get(jti);
  if (existing && existing > now) {
    return false;
  }
  const expiresAt =
    typeof expSeconds === 'number' && Number.isFinite(expSeconds)
      ? Math.floor(expSeconds * 1000)
      : now + 60_000;
  consumedWsTicketJti.set(jti, Math.max(expiresAt, now + 5_000));
  return true;
}

async function issueWsTicket(
  user: VerifiedUser,
  scope: WsTicketScope,
  ttlMs: number,
): Promise<string> {
  const effectiveTtl = clampWsTicketTtlMs(ttlMs);
  const now = Date.now();
  const nowSec = Math.floor(now / 1000);
  const expSec = Math.floor((now + effectiveTtl) / 1000);
  return await new SignJWT({
    tenantId: normalizeTenantId(user.tenantId),
    roles: user.roles,
    scope,
    agentId: user.agentId,
    cameraId: user.cameraId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.sub)
    .setIssuer(WS_TICKET_ISSUER)
    .setAudience(WS_TICKET_AUDIENCE)
    .setIssuedAt(nowSec)
    .setExpirationTime(expSec)
    .setJti(randomUUID())
    .sign(WS_TICKET_KEY);
}

async function consumeWsTicket(ticket: string, scope: WsTicketScope): Promise<VerifiedUser | null> {
  try {
    const { payload } = await jwtVerify(ticket, WS_TICKET_KEY, {
      issuer: WS_TICKET_ISSUER,
      audience: WS_TICKET_AUDIENCE,
      algorithms: ['HS256'],
    });
    const tokenScope = typeof payload.scope === 'string' ? payload.scope : '';
    const jti = typeof payload.jti === 'string' ? payload.jti.trim() : '';
    if (tokenScope !== scope) return null;
    if (
      !jti ||
      !consumeTicketJtiOnce(jti, typeof payload.exp === 'number' ? payload.exp : undefined)
    ) {
      return null;
    }
    const sub = typeof payload.sub === 'string' ? payload.sub : 'unknown';
    const tenantId = normalizeTenantId(
      typeof payload.tenantId === 'string' ? payload.tenantId : undefined,
    );
    const roles = Array.isArray(payload.roles)
      ? payload.roles.filter((role): role is string => typeof role === 'string')
      : [];
    const agentId =
      typeof payload.agentId === 'string' && payload.agentId.trim()
        ? payload.agentId.trim()
        : undefined;
    const cameraId =
      typeof payload.cameraId === 'string' && payload.cameraId.trim()
        ? payload.cameraId.trim()
        : undefined;
    const ticketExpiresAtMs =
      typeof payload.exp === 'number' && Number.isFinite(payload.exp)
        ? Math.floor(payload.exp * 1000)
        : undefined;
    return { sub, tenantId, roles, agentId, cameraId, ticketExpiresAtMs };
  } catch {
    return null;
  }
}

type WsAuth = { kind: 'bearer' | 'ticket'; value: string };
const PTZ_RATE_PREFIX = 'mqtt-bridge:ptz-rate';
const LIVE_STATE_PREFIX = 'mqtt-bridge:live-state';
const configuredLiveStateInterval = Number(process.env.LIVE_STATE_POST_INTERVAL_MS || 10000);
const LIVE_STATE_INTERVAL_MS =
  Number.isFinite(configuredLiveStateInterval) && configuredLiveStateInterval > 0
    ? Math.max(1, Math.floor(configuredLiveStateInterval)) : 10000;
let redisClient: Redis | null = null;
let redisSubscriber: Redis | null = null;
if (!REDIS_URL) {
  throw new Error(
    'CRITICAL FATAL: REDIS_URL is required for mqtt-bridge state coordination and throttling.',
  );
}
try {
  redisClient = new Redis(REDIS_URL, { lazyConnect: true, commandTimeout: 5000 });
  redisClient.connect().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    log('error', 'bridge_redis_connect_failed', { message });
    process.exit(1);
  });
} catch (err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  throw new Error(`CRITICAL FATAL: Failed to initialize redis (${message})`);
}
try {
  redisSubscriber = new Redis(REDIS_URL, { lazyConnect: true });
  redisSubscriber.connect().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    log('error', 'bridge_redis_subscriber_connect_failed', { message });
    process.exit(1);
  });
} catch (err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  throw new Error(`CRITICAL FATAL: Failed to initialize redis subscriber (${message})`);
}

function corsOriginFor(req: http.IncomingMessage) {
  const origin = req.headers.origin;
  if (!origin) {
    return FALLBACK_CORS_ORIGIN;
  }
  return CORS_ALLOWED_ORIGINS.includes(origin) ? origin : '';
}

function applyCorsHeaders(
  res: http.ServerResponse,
  req: http.IncomingMessage,
  preflight = false,
): boolean {
  const allowedOrigin = corsOriginFor(req);
  if (!allowedOrigin) {
    return false;
  }
  res.setHeader('access-control-allow-origin', allowedOrigin);
  if (req.headers.origin) {
    res.setHeader('access-control-allow-credentials', 'true');
  }
  res.setHeader('vary', 'Origin');
  if (preflight) {
    res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type, authorization, x-requested-with');
    res.setHeader('access-control-max-age', '600');
  }
  return true;
}

function hasTokenInQuery(url: string | undefined): boolean {
  const rawQuery = url?.split('?')[1] ?? '';
  if (!rawQuery) return false;
  try {
    const params = new URLSearchParams(rawQuery);
    for (const [key] of params) {
      if (FORBIDDEN_QUERY_KEYS.has(key.toLowerCase())) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

function extractBearerToken(value: string | string[] | undefined): string | undefined {
  const header = Array.isArray(value) ? value[0] : value;
  if (typeof header !== 'string') return undefined;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim();
}

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0]?.trim() || '';
  }
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim();
}

function hasValidInternalToken(req: http.IncomingMessage): boolean {
  return headerValue(req.headers['x-internal-token']) === INBOUND_INTERNAL_SERVICE_TOKEN;
}
function hasValidStreamPolicyToken(req: http.IncomingMessage): boolean {
  return headerValue(req.headers['x-internal-token']) === INTERNAL_SERVICE_TOKEN;
}

const aiSessionControl = new AiSessionControl((topic, payload) =>
  publishMqtt(topic, payload, {
    qos: 1,
    retain: false,
    properties: { userProperties: { tenantId: topic.split('/')[1] } },
  }),
);

function publishMqtt(topic: string, payload: string, options: IClientPublishOptions) {
  return new Promise<void>((resolve, reject) => {
    client.publish(topic, payload, options, (error?: Error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

/**
 * Last retained stream policy per camera topic.
 *
 * A broker restart or an ACL change wipes VerneMQ's retained store, and nothing noticed:
 * connectors kept enforcing the last policy they ever saw, and no replacement arrived
 * until an operator happened to toggle that camera again. Republishing this cache when the
 * bridge reconnects closes that window.
 *
 * The runtime-config authority republishes current policies if the bridge's
 * in-memory cache is also lost.
 */
const retainedStreamPolicies = new RetainedStreamPolicies(({ tenantId, topic, payload }) =>
  publishMqtt(topic, payload, {
    qos: 1,
    retain: true,
    properties: { userProperties: { tenantId } },
  }),
);

async function republishRetainedStreamPolicies(): Promise<void> {
  const result = await retainedStreamPolicies.replay();
  log(result.failed ? 'warn' : 'info', result.failed ? 'stream_policy_republish_failed' : 'stream_policy_republished', result);
}

function extractWsAuthFromProtocol(
  protocolHeader: string | string[] | undefined,
): WsAuth | undefined {
  const protocolList = Array.isArray(protocolHeader)
    ? protocolHeader
    : protocolHeader
      ? [protocolHeader]
      : [];

  // Prefer tickets if present (short-lived, one-time).
  for (const raw of protocolList) {
    const protocol = raw.trim();
    if (protocol.toLowerCase().startsWith('ticket.')) {
      const value = protocol.slice(7).trim();
      if (value) return { kind: 'ticket', value };
    }
  }
  for (const raw of protocolList) {
    const protocol = raw.trim();
    if (protocol.toLowerCase().startsWith('bearer.')) {
      const value = protocol.slice(7).trim();
      if (value) return { kind: 'bearer', value };
    }
  }
  return undefined;
}

function getWsAuth(req: http.IncomingMessage): WsAuth | undefined {
  const fromHeader = extractBearerToken(req.headers.authorization);
  if (fromHeader) return { kind: 'bearer', value: fromHeader };
  return extractWsAuthFromProtocol(req.headers['sec-websocket-protocol']);
}

function rejectUpgrade(socket: Duplex, statusCode: number, message: string) {
  const body = JSON.stringify({ error: message });
  socket.write(
    `HTTP/1.1 ${statusCode} Forbidden\\r\\nContent-Type: application/json\\r\\nContent-Length: ${body.length}\\r\\n\\r\\n${body}`,
  );
  socket.destroy();
}

// -- Keycloak service-account JWT (replaces static API_INGEST_TOKEN) --
const KC_BASE = process.env.KEYCLOAK_BASE_URL || 'https://keycloak:8443/keycloak';
const BRIDGE_CLIENT_ID = process.env.BRIDGE_CLIENT_ID || 'hub-bridge';
const BRIDGE_CLIENT_SECRET = process.env.BRIDGE_CLIENT_SECRET || '';

const bridgeTokenProvider = createBridgeServiceTokenProvider({
  keycloakBaseUrl: KC_BASE,
  clientId: BRIDGE_CLIENT_ID,
  clientSecret: BRIDGE_CLIENT_SECRET,
  fetchImpl: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5000) }),
  onTokenAcquired: ({ realm, expiresIn }) => {
    log('info', 'bridge_jwt_acquired', { realm, expiresIn });
  },
});

async function getServiceJwt(tenantId: string): Promise<string> {
  try {
    return await bridgeTokenProvider.getServiceJwt(tenantId);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    log('error', 'bridge_jwt_failed', { tenantId, message });
    throw new Error('service_jwt_unavailable');
  }
}

type PTZWindowState = { n: number; reset: number; last: number };

function ptzRateKey(key: string) {
  return `${PTZ_RATE_PREFIX}:${key}`;
}

function isRedisReady() {
  return redisClient !== null && redisClient.status === 'ready';
}

function requireRedisState(operation: string): Redis {
  if (!isRedisReady()) {
    throw new Error(`CRITICAL: redis unavailable for ${operation}`);
  }
  return redisClient as Redis;
}

function ensureRedisPublisher(): Redis {
  if (!isRedisReady()) {
    throw new Error('CRITICAL: redis unavailable for frame/state publish');
  }
  return redisClient as Redis;
}

type LogLevel = 'info' | 'warn' | 'error';

function log(level: LogLevel, event: string, meta: Record<string, unknown> = {}) {
  const payload = {
    ts: new Date().toISOString(),
    service: 'mqtt-bridge',
    level,
    event,
    ...meta,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

async function loadPtzState(key: string, now: number, windowMs: number): Promise<PTZWindowState> {
  const redis = requireRedisState('PTZ rate limit state');
  const fallback: PTZWindowState = { n: 0, reset: now + windowMs, last: 0 };
  try {
    const raw = await redis.get(ptzRateKey(key));
    if (!raw) {
      return fallback;
    }
    const parsed = JSON.parse(raw) as PTZWindowState;
    if (
      !Number.isFinite(parsed.n) ||
      !Number.isFinite(parsed.reset) ||
      !Number.isFinite(parsed.last)
    ) {
      return fallback;
    }
    return parsed;
  } catch {
    throw new Error('failed to load PTZ rate state from redis');
  }
}

async function savePtzState(key: string, state: PTZWindowState, windowMs: number) {
  const redis = requireRedisState('PTZ rate limit state');
  try {
    await redis.set(ptzRateKey(key), JSON.stringify(state), 'PX', Math.max(windowMs * 2, 2000));
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    log('warn', 'ptz_state_save_failed', { key, message });
    throw new Error(`failed to save PTZ rate state in redis (${message})`);
  }
}

async function shouldPostLiveState(
  tenantId: string,
  agentId: string,
  camId: string,
  kind: LiveStateThrottleKind,
) {
  const now = Date.now();
  const redis = requireRedisState('live state throttle');

  try {
    const key = buildLiveStateThrottleKey({
      prefix: LIVE_STATE_PREFIX,
      tenantId,
      agentId,
      cameraId: camId,
      kind,
    });
    return (await redis.set(key, String(now), 'PX', LIVE_STATE_INTERVAL_MS, 'NX')) === 'OK';
  } catch {
    throw new Error('failed to evaluate live-state throttle in redis');
  }
}

// ---------- Simple LRU for last frames ----------
type FrameMeta = { ts?: number; w?: number; h?: number; fpsHdr?: number };
type FrameItem = { buf: Buffer; meta: FrameMeta; at: number };
type FrameBroadcastPayload = {
  source: string;
  tenantId: string;
  key: string;
  camId: string;
  agentId: string;
  meta?: FrameMeta;
  payload: string;
  ts: number;
};
type StateBroadcastPayload = {
  source: string;
  tenantId: string;
  payload: string;
  ts: number;
};

function sdKey(agentId: string, camId: string) {
  return `${agentId}:${camId}`;
}

function scopedKey(tenantId: string, key: string) {
  return `${tenantId}::${key}`;
}

function normalizeTenantId(value?: string) {
  const normalized = value?.trim();
  if (!normalized) {
    throw new Error('tenantId is required');
  }
  return normalized;
}

function extractTenantIdFromRecord(
  record: Record<string, string | string[] | undefined> | undefined,
  context: string,
) {
  return requireTelemetryTenantId(record, context);
}

function frameChannel(tenantId: string, key: string) {
  return `${FRAME_CHANNEL_PREFIX}:${encodeURIComponent(tenantId)}:${encodeURIComponent(key)}`;
}

function parseFrameChannel(channel: string) {
  const prefix = `${FRAME_CHANNEL_PREFIX}:`;
  if (!channel.startsWith(prefix)) return null;
  const body = channel.slice(prefix.length);
  const separator = body.indexOf(':');
  if (separator <= 0) return null;
  try {
    return {
      tenantId: decodeURIComponent(body.slice(0, separator)),
      key: decodeURIComponent(body.slice(separator + 1)),
    };
  } catch {
    return null;
  }
}

class SimpleLRU<V> {
  private map = new Map<string, V>();
  constructor(private cap: number) {}
  get(k: string) {
    const v = this.map.get(k);
    if (v) {
      this.map.delete(k);
      this.map.set(k, v);
    }
    return v;
  }
  set(k: string, v: V) {
    if (this.map.has(k)) this.map.delete(k);
    this.map.set(k, v);
    if (this.map.size > this.cap) {
      const first = this.map.keys().next().value;
      if (first !== undefined) {
        this.map.delete(first);
      }
    }
  }
}
const lastFrame = new SimpleLRU<FrameItem>(LRU_CAP);

async function postLiveState(payload: LiveStateForwardPayload): Promise<boolean> {
  const { tenantId, agentId, cameraId: camId } = payload;
  try {
    const url = `${API_GATEWAY_LIVE_STATE_BASE}/api/live/state/upsert`;
    const jwt = await getServiceJwt(tenantId);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      authorization: `Bearer ${jwt}`,
      'x-internal-token': INTERNAL_SERVICE_TOKEN,
    };
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    const text = await response.text();
    const parsed = parseJsonObject(text);
    applyDeviceMappingMetricsFromResponse(parsed, response.ok ? 'allow' : 'deny', 'unknown');
    if (!response.ok) {
      throw new Error(
        `live_state_post_http_${response.status}: ${summarizeErrorReason(parsed) || 'unknown'}`,
      );
    }
    return true;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    log('warn', 'live_state_post_failed', { agentId, cameraId: camId, message });
    return false;
  }
}

const frameLiveStateForwarder = new FrameLiveStateForwarder({
  intervalMs: LIVE_STATE_INTERVAL_MS,
  capacity: Number.isSafeInteger(LRU_CAP) && LRU_CAP > 0 ? LRU_CAP : 512,
  canPost: ({ tenantId, agentId, cameraId }) =>
    shouldPostLiveState(tenantId, agentId, cameraId, 'frame'),
  post: postLiveState,
  onDrop: ({ tenantId, agentId, cameraId }, reason) => {
    log('warn', 'frame_live_state_dropped', { tenantId, agentId, cameraId, reason });
  },
  onError: ({ tenantId, agentId, cameraId }, error) => {
    log('warn', 'frame_live_state_retry', {
      tenantId, agentId, cameraId,
      message: error instanceof Error ? error.message : String(error),
    });
  },
});
setInterval(() => {
  void frameLiveStateForwarder.flushDue(Date.now());
}, Math.min(1000, LIVE_STATE_INTERVAL_MS)).unref();

// ---------- Metrics ----------
const reg = new Registry();
collectDefaultMetrics({ register: reg });
const m_mqtt_frames = new Counter({
  name: 'mqtt_frames_total',
  help: 'MQTT SD frames received',
  registers: [reg],
});
const m_mqtt_state = new Counter({
  name: 'mqtt_state_total',
  help: 'MQTT state messages received',
  registers: [reg],
});
const m_mqtt_reconnects = new Counter({
  name: 'mqtt_reconnects_total',
  help: 'MQTT reconnects',
  registers: [reg],
});
const m_ws_clients_sd = new Gauge({
  name: 'ws_sd_clients',
  help: 'Connected /ws/sd clients',
  registers: [reg],
});
const m_ws_clients_state = new Gauge({
  name: 'ws_state_clients',
  help: 'Connected /ws/state clients',
  registers: [reg],
});
const m_ws_frames_sent = new Counter({
  name: 'ws_frames_sent_total',
  help: 'Frames sent to WS clients',
  registers: [reg],
});
const m_ws_frames_dropped = new Counter({
  name: 'ws_frames_dropped_total',
  help: 'Frames dropped due to backpressure',
  registers: [reg],
});
const m_sd_fallback_demand_cameras = new Gauge({
  name: 'sd_fallback_demand_cameras',
  help: 'Cameras with active SD MQTT JPEG fallback demand',
  registers: [reg],
});
const m_sd_fallback_demand_clients = new Gauge({
  name: 'sd_fallback_demand_clients',
  help: 'Active SD MQTT JPEG fallback client demand across cameras',
  registers: [reg],
});
const m_sd_fallback_demand_published_total = new Counter({
  name: 'sd_fallback_demand_published_total',
  help: 'SD MQTT JPEG fallback demand messages published',
  registers: [reg],
});
const m_device_mapping_checks = new Counter({
  name: 'device_mapping_checks_total',
  help: 'Total device mapping checks by decision/mode',
  labelNames: ['decision', 'mode'],
  registers: [reg],
});
const m_device_mapping_violations = new Counter({
  name: 'device_mapping_violations_total',
  help: 'Total device mapping violations by reason/mode',
  labelNames: ['reason', 'mode'],
  registers: [reg],
});

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  if (!text?.trim()) return undefined;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined;
    }
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function readJsonRequestBody(req: http.IncomingMessage, maxBytes: number) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    let raw = '';
    let done = false;
    req.on('data', (chunk: Buffer | string) => {
      if (done) return;
      raw += chunk.toString();
      if (Buffer.byteLength(raw, 'utf8') > maxBytes) {
        done = true;
        reject(new Error('request body too large'));
        req.resume();
      }
    });
    req.on('end', () => {
      if (done) return;
      try {
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

function sanitizeMetricLabel(value: string | undefined, fallback: string): string {
  const normalized = (value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!normalized) return fallback;
  return normalized.slice(0, 64);
}

function readDeviceMappingMeta(payload?: Record<string, unknown>): {
  decision?: string;
  mode?: string;
  reason?: string;
} | null {
  if (!payload) return null;
  const data = payload.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const mapping = (data as Record<string, unknown>).deviceMapping;
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) return null;
  const record = mapping as Record<string, unknown>;
  const decision =
    typeof record.decision === 'string' ? record.decision.trim().toLowerCase() : undefined;
  const mode = typeof record.mode === 'string' ? record.mode.trim().toLowerCase() : undefined;
  const reason =
    typeof record.reason === 'string' && record.reason.trim()
      ? record.reason.trim().toLowerCase()
      : undefined;
  return { decision, mode, reason };
}

function summarizeErrorReason(payload?: Record<string, unknown>): string | undefined {
  if (!payload) return undefined;
  const reason = payload.reason;
  if (typeof reason === 'string' && reason.trim()) return reason.trim();
  const message = payload.message;
  if (typeof message === 'string' && message.trim()) return message.trim();
  if (Array.isArray(message) && typeof message[0] === 'string') return message[0];
  const error = payload.error;
  if (typeof error === 'string' && error.trim()) return error.trim();
  return undefined;
}

function applyDeviceMappingMetricsFromResponse(
  payload: Record<string, unknown> | undefined,
  fallbackDecision: 'allow' | 'deny',
  fallbackMode: string,
) {
  const mapping = readDeviceMappingMeta(payload);
  const decision = sanitizeMetricLabel(mapping?.decision, fallbackDecision);
  const mode = sanitizeMetricLabel(mapping?.mode, fallbackMode);
  m_device_mapping_checks.inc({ decision, mode });

  const reason = mapping?.reason || summarizeErrorReason(payload)?.toLowerCase() || undefined;
  if (!reason) return;
  const sanitizedReason = sanitizeMetricLabel(reason, 'unknown');
  m_device_mapping_violations.inc({ reason: sanitizedReason, mode });
}

// ---------- HTTP server ----------
const server = http.createServer(async (req, res) => {
  if (req.headers.upgrade?.toLowerCase() === 'websocket') {
    // Let ws server handle upgrade without sending HTTP response
    return;
  }

  if (req.method === 'OPTIONS') {
    if (!applyCorsHeaders(res, req, true)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'origin_not_allowed' }));
    }
    res.writeHead(204, {
      'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      'access-control-allow-headers': 'content-type, authorization, x-requested-with',
      vary: 'Origin',
    });
    return res.end();
  }

  const url = new URL(req.url || '/', `http://${req.headers.host}`);

  if (url.pathname === '/bridge/ai-client-notices' && req.method === 'POST') {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (hasTokenInQuery(req.url) || !hasValidInternalToken(req)) {
      req.resume();
      reply(403, { error: 'internal token required' });
      return;
    }
    if (!AI_CLIENT_MQTT_FORWARD_URL) {
      req.resume();
      reply(503, { error: 'AI MQTT listener unavailable' });
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    try {
      for await (const piece of req) {
        const chunk = Buffer.from(piece);
        bytes += chunk.length;
        if (bytes > 4096) {
          reply(413, { error: 'AI notice too large' });
          return;
        }
        chunks.push(chunk);
      }
      const outcome = await fetch(AI_CLIENT_MQTT_FORWARD_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-internal-token': INBOUND_INTERNAL_SERVICE_TOKEN },
        body: Buffer.concat(chunks).toString('utf8'), signal: AbortSignal.timeout(5000), redirect: 'error',
      });
      reply(outcome.status, await outcome.json());
    } catch {
      if (!res.writableEnded) reply(503, { error: 'AI notice acceptance unavailable' });
    }
    return;
  }

  if (url.pathname === '/bridge/ai-notices' && req.method === 'POST') {
    void handleAiWakePublish(req, res, {
      enabled:
        ['1', 'true'].includes(process.env.FORENSICS_AI_INBOX_ENABLED ?? '') ||
        ['1', 'true'].includes(process.env.TOPOLOGY_SYNC_MQTT_ENABLED ?? ''),
      authorized: !hasTokenInQuery(req.url) && hasValidInternalToken(req),
      topologyOnly: !['1', 'true'].includes(process.env.FORENSICS_AI_INBOX_ENABLED ?? ''),
      publish: async (topic, payload, options) => {
        if (!client.connected) throw new Error('MQTT disconnected');
        await publishMqtt(topic, payload, options);
      },
    });
    return;
  }

  if (url.pathname === '/bridge/ptz' && req.method === 'POST') {
    if (!applyCorsHeaders(res, req)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'origin_not_allowed' }));
    }
    if (hasTokenInQuery(req.url)) {
      res.writeHead(400, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      return res.end(JSON.stringify({ error: 'query token parameters are not allowed' }));
    }
    if (!hasValidInternalToken(req)) {
      res.writeHead(403, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      return res.end(JSON.stringify({ error: 'internal token required' }));
    }

    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', async () => {
      try {
        const body = raw ? JSON.parse(raw) : {};
        const { tenantId, agentId, camId, action, speed = 0.6, duration = 300 } = body || {};
        const okAction = ['up', 'down', 'left', 'right', 'zoom_in', 'zoom_out', 'stop'].includes(
          action,
        );
        if (!agentId || !camId || !okAction) {
          throw new Error('invalid payload');
        }

        const tenantKey = typeof tenantId === 'string' ? tenantId.trim() : '';
        if (!tenantKey) {
          throw new Error('tenantId is required');
        }
        const key = `${tenantKey}:${agentId}:${camId}`;
        const now = Date.now();
        const win = Number(process.env.PTZ_RATE_LIMIT_WINDOW_MS || 1000);
        const max = Number(process.env.PTZ_RATE_LIMIT_MAX || 12);
        const cool = Number(process.env.PTZ_PER_TARGET_COOLDOWN_MS || 250);

        const current = await loadPtzState(key, now, win);
        if (now > current.reset) {
          current.n = 0;
          current.reset = now + win;
        }

        if (current.n >= max || now - current.last < cool) {
          await savePtzState(key, current, win);
          res.writeHead(429, {
            'content-type': 'application/json',
            'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
          });
          return res.end(JSON.stringify({ error: 'rate_limited' }));
        }

        current.n += 1;
        current.last = now;
        await savePtzState(key, current, win);

        const topic = `tenants/${tenantKey}/agents/${agentId}/cameras/${camId}/ptz/cmd`;
        const payload = JSON.stringify({ action, speed, duration, ts: now });
        await publishMqtt(topic, payload, {
          qos: 0,
          properties: {
            userProperties: buildTenantMqttUserProperties(tenantKey),
          },
        });

        res.writeHead(200, {
          'content-type': 'application/json',
          'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
        });
        res.end(JSON.stringify({ ok: true, topic }));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'bad_request';
        res.writeHead(400, {
          'content-type': 'application/json',
          'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
        });
        res.end(JSON.stringify({ error: message }));
      }
    });
    return;
  }

  if (url.pathname === '/bridge/live-hd' && req.method === 'POST') {
    if (!applyCorsHeaders(res, req)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'origin_not_allowed' }));
    }
    if (hasTokenInQuery(req.url)) {
      res.writeHead(400, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      return res.end(JSON.stringify({ error: 'query token parameters are not allowed' }));
    }
    if (!hasValidInternalToken(req)) {
      res.writeHead(403, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      return res.end(JSON.stringify({ error: 'internal token required' }));
    }

    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', async () => {
      try {
        const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        const publish = buildLiveHdControlPublish(body);

        await publishMqtt(publish.topic, JSON.stringify(publish.message), {
          qos: 1,
          retain: false,
          properties: {
            userProperties: publish.mqttUserProperties,
          },
        });

        res.writeHead(200, {
          'content-type': 'application/json',
          'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify({ ok: true, topic: publish.topic }));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'bad_request';
        res.writeHead(400, {
          'content-type': 'application/json',
          'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
        });
        res.end(JSON.stringify({ error: message }));
      }
    });
    return;
  }

  if (url.pathname === '/bridge/ai-session' && req.method === 'POST') {
    if (!hasValidInternalToken(req)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'internal token required' }));
    }
    let raw = '';
    let oversized = false;
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 20_000) {
        oversized = true;
        raw = '';
      }
    });
    req.on('end', async () => {
      try {
        if (oversized) throw new Error('invalid_control');
        const ack = await aiSessionControl.apply(JSON.parse(raw));
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify(ack));
      } catch {
        res.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ error: 'connector_control_not_applied' }));
      }
    });
    return;
  }

  if (url.pathname === '/bridge/stream-policy' && req.method === 'POST') {
    if (!applyCorsHeaders(res, req)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'origin_not_allowed' }));
    }
    if (hasTokenInQuery(req.url)) {
      res.writeHead(400, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      return res.end(JSON.stringify({ error: 'query token parameters are not allowed' }));
    }
    if (!hasValidStreamPolicyToken(req)) {
      res.writeHead(403, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      return res.end(JSON.stringify({ error: 'internal token required' }));
    }

    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', async () => {
      try {
        const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        const tenantId = normalizeTenantId(
          typeof body.tenantId === 'string' ? body.tenantId : undefined,
        );
        const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
        const cameraId = typeof body.cameraId === 'string' ? body.cameraId.trim() : '';

        if (!agentId || !cameraId) {
          throw new Error('invalid payload');
        }

        const topic = `tenants/${tenantId}/agents/${agentId}/cameras/${cameraId}/policy`;
        const policy = buildRetainedStreamPolicyPayload(body);
        const cameraRecordId = typeof body.cameraRecordId === 'string' ? body.cameraRecordId.trim() || undefined : undefined;
        await retainedStreamPolicies.publish({
          tenantId, topic, payload: JSON.stringify(policy), version: policy.version,
        }, cameraRecordId);

        res.writeHead(200, {
          'content-type': 'application/json',
          'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
          'cache-control': 'no-store',
        });
        res.end(JSON.stringify({ ok: true, topic, retained: true }));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'bad_request';
        res.writeHead(400, {
          'content-type': 'application/json',
          'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
        });
        res.end(JSON.stringify({ error: message }));
      }
    });
    return;
  }

  if (url.pathname === '/healthz') {
    if (!applyCorsHeaders(res, req)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'origin_not_allowed' }));
    }
    const redisReady = isRedisReady();
    const healthy = mqttConnected && mqttSubscriptionsReady && redisReady;
    res.writeHead(healthy ? 200 : 503, {
      'content-type': 'application/json',
      'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      'access-control-allow-credentials': 'true',
      vary: 'Origin',
    });
    res.end(
      JSON.stringify({
        ok: healthy,
        time: Date.now(),
        mqttConnected,
        mqttSubscriptionsReady,
        redisReady,
      }),
    );
    return;
  }
  if (url.pathname === '/metrics') {
    if (!applyCorsHeaders(res, req)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: 'origin_not_allowed' }));
    }
    const body = await reg.metrics();
    res.writeHead(200, { 'content-type': reg.contentType });
    res.end(body);
    return;
  }
  if (!applyCorsHeaders(res, req)) {
    res.writeHead(403, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'origin_not_allowed' }));
    return;
  }
  if (url.pathname === '/api/ws/ticket' && req.method === 'POST') {
    if (hasTokenInQuery(req.url)) {
      res.writeHead(400, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      return res.end(JSON.stringify({ error: 'query token parameters are not allowed' }));
    }

    if (!hasValidInternalToken(req)) {
      res.writeHead(403, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      return res.end(JSON.stringify({ error: 'internal token required' }));
    }

    const defaultTtlMs = Number(process.env.WS_TICKET_TTL_MS ?? '60000');

    try {
      const body = await readJsonRequestBody(req, 8 * 1024);
      const scope: WsTicketScope = body.scope === 'state' ? 'state' : 'sd';
      const ttlMs =
        typeof body.ttlMs === 'number' && Number.isFinite(body.ttlMs) ? body.ttlMs : defaultTtlMs;
      const sub = typeof body.sub === 'string' ? body.sub.trim() : '';
      const tenantId = typeof body.tenantId === 'string' ? body.tenantId.trim() : '';
      const roles = Array.isArray(body.roles)
        ? body.roles.filter((role): role is string => typeof role === 'string')
        : [];
      const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
      const cameraId = typeof body.cameraId === 'string' ? body.cameraId.trim() : '';
      if (!sub || !tenantId) {
        throw new Error('sub and tenantId are required');
      }
      if (scope === 'sd' && (!agentId || !cameraId)) {
        throw new Error('agentId and cameraId are required for sd tickets');
      }
      const user: VerifiedUser = {
        sub,
        tenantId,
        roles,
        agentId: scope === 'sd' ? agentId : undefined,
        cameraId: scope === 'sd' ? cameraId : undefined,
        // This is the MINT path, not the consume path: the expiry is chosen here as `ttlMs` and put
        // on the ticket below, so there is no `exp` to carry yet. Stated rather than left blank.
        ticketExpiresAtMs: undefined,
      };
      const ticket = await issueWsTicket(user, scope, ttlMs);
      res.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
        'cache-control': 'no-store',
      });
      res.end(JSON.stringify({ ticket, expiresInMs: ttlMs, scope }));
    } catch {
      res.writeHead(400, {
        'content-type': 'application/json',
        'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
      });
      res.end(JSON.stringify({ error: 'bad_request' }));
    }

    return;
  }
  res.writeHead(404, {
    'content-type': 'application/json',
    'access-control-allow-origin': res.getHeader('access-control-allow-origin') as string,
  });
  res.end(JSON.stringify({ error: 'not found' }));
});

// ---------- WebSockets: /ws/sd and /ws/state ----------
const wssSD = new WebSocketServer({ noServer: true });
const wssState = new WebSocketServer({ noServer: true });

function handleUpgrade(
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  target: WebSocketServer,
  // REQUIRED, and `| undefined` rather than optional, so a future caller cannot omit it. There is
  // no test harness in this package, so the type IS the guarantee: forget the expiry and `tsc`
  // refuses, which is what "the socket must not outlive its ticket" needs to survive on.
  metadata: Pick<TenantWebSocket, 'tenantId' | 'userSub' | 'agentId' | 'cameraId'> & {
    ticketExpiresAtMs: number | undefined;
  },
) {
  target.handleUpgrade(req, socket, head, (ws) => {
    const tenantSocket = ws as TenantWebSocket;
    if (metadata.tenantId && typeof metadata.tenantId === 'string') {
      tenantSocket.tenantId = normalizeTenantId(metadata.tenantId);
    }
    tenantSocket.userSub = metadata.userSub;
    tenantSocket.agentId = metadata.agentId;
    tenantSocket.cameraId = metadata.cameraId;
    // ONE PLACE, because `/ws/sd` and `/ws/state` both arrive here. Neither used to be bounded at
    // all: the ticket was verified, its expiry thrown away, and the socket held until the client
    // disconnected. An undefined expiry closes rather than never closing -- see the helper.
    closeSocketWhenTicketExpires(ws, metadata.ticketExpiresAtMs);
    target.emit('connection', ws, req);
  });
}

function countSdFallbackSessionsForUserCamera(
  tenantId: string,
  userSub: string,
  agentId: string,
  cameraId: string,
) {
  let count = 0;
  const normalizedTenantId = normalizeTenantId(tenantId);
  for (const client of wssSD.clients) {
    const socket = client as TenantWebSocket;
    if (
      socket.readyState === socket.OPEN &&
      socket.tenantId === normalizedTenantId &&
      socket.userSub === userSub &&
      socket.agentId === agentId &&
      socket.cameraId === cameraId
    ) {
      count += 1;
    }
  }
  return count;
}

server.on('upgrade', (req, socket, head) => {
  void (async () => {
    const upgradeUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const { pathname } = upgradeUrl;

    // Mirror the same origin allowlist policy as HTTP.
    if (!corsOriginFor(req)) {
      rejectUpgrade(socket, 403, 'origin_not_allowed');
      return;
    }

    if (hasTokenInQuery(req.url)) {
      rejectUpgrade(socket, 400, 'query token parameters are not allowed');
      return;
    }

    const scope: WsTicketScope | null =
      pathname === '/ws/sd' ? 'sd' : pathname === '/ws/state' ? 'state' : null;
    if (!scope) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const auth = getWsAuth(req);
    if (!auth) {
      rejectUpgrade(socket, 401, 'authorization required');
      return;
    }

    if (auth.kind !== 'ticket') {
      rejectUpgrade(socket, 401, 'ticket required');
      return;
    }

    const user = await consumeWsTicket(auth.value, scope);
    if (!user) {
      rejectUpgrade(socket, 401, 'invalid ticket');
      return;
    }

    if (pathname === '/ws/sd') {
      const target = parseFallbackDemandTarget(upgradeUrl.searchParams);
      if (!target) {
        rejectUpgrade(socket, 400, 'agentId and cameraId are required');
        return;
      }
      if (!fallbackDemandTargetMatchesTicket(target, user)) {
        rejectUpgrade(socket, 403, 'ticket camera scope mismatch');
        return;
      }
      if (
        target.agentId &&
        target.cameraId &&
        countSdFallbackSessionsForUserCamera(
          user.tenantId,
          user.sub,
          target.agentId,
          target.cameraId,
        ) >= SD_FALLBACK_MAX_SESSIONS_PER_USER_CAMERA
      ) {
        rejectUpgrade(socket, 429, 'too many fallback sessions for camera');
        return;
      }
      handleUpgrade(req, socket, head, wssSD, {
        tenantId: user.tenantId,
        userSub: user.sub,
        agentId: target.agentId,
        cameraId: target.cameraId,
        ticketExpiresAtMs: user.ticketExpiresAtMs,
      });
      return;
    }
    handleUpgrade(req, socket, head, wssState, {
      tenantId: user.tenantId,
      userSub: user.sub,
      ticketExpiresAtMs: user.ticketExpiresAtMs,
    });
  })();
});

// Camera -> set of clients
const camSubs = new Map<string, Set<TenantWebSocket>>();
// Per-client send queues to apply backpressure
const sendQueues = new WeakMap<WebSocket, Buffer[]>();
const frameChannelRefCounts = new Map<string, number>();
let sdClientCount = 0;

function enqueueFrame(ws: WebSocket, frame: Buffer) {
  const q = sendQueues.get(ws) ?? [];
  q.push(frame);
  if (q.length > QUEUE_MAX) {
    q.shift(); // drop oldest
    m_ws_frames_dropped.inc();
  }
  sendQueues.set(ws, q);
  flush(ws);
}

function flush(ws: WebSocket) {
  const q = sendQueues.get(ws);
  if (!q || q.length === 0 || ws.readyState !== ws.OPEN) return;
  const frame = q.shift()!;
  ws.send(frame, { binary: true }, (err) => {
    if (!err) m_ws_frames_sent.inc();
    // keep flushing until queue empty
    setImmediate(() => flush(ws));
  });
}

async function publishFrameBroadcast(
  tenantId: string,
  agentId: string,
  camId: string,
  key: string,
  payload: Buffer,
  meta: FrameMeta,
  receivedAt: number,
) {
  const redis = ensureRedisPublisher();
  const normalizedTenantId = normalizeTenantId(tenantId);
  const message: FrameBroadcastPayload = {
    source: INSTANCE_ID,
    tenantId: normalizedTenantId,
    key,
    camId,
    agentId,
    meta,
    payload: payload.toString('base64'),
    ts: receivedAt,
  };
  await redis.publish(frameChannel(normalizedTenantId, key), JSON.stringify(message));
}

async function publishStateBroadcast(tenantId: string, message: string) {
  const redis = ensureRedisPublisher();
  const normalizedTenantId = normalizeTenantId(tenantId);
  const envelope: StateBroadcastPayload = {
    source: INSTANCE_ID,
    tenantId: normalizedTenantId,
    payload: message,
    ts: Date.now(),
  };
  await redis.publish(STATE_CHANNEL, JSON.stringify(envelope));
}

function broadcastStateToLocalClients(message: string, tenantId: string) {
  const normalizedTenantId = normalizeTenantId(tenantId);
  for (const client of wssState.clients) {
    const socket = client as TenantWebSocket;
    if (socket.readyState !== socket.OPEN) continue;
    if (socket.tenantId !== normalizedTenantId) continue;
    socket.send(message);
  }
}

function setSdClientCount(next: number) {
  sdClientCount = Math.max(0, next);
  m_ws_clients_sd.set(sdClientCount);
}

function getFallbackDemandStore() {
  return new RedisFallbackDemandStore(
    requireRedisState('SD fallback demand state') as unknown as FallbackDemandRedisClient,
    Date.now,
    FALLBACK_DEMAND_TTL_MS,
    FALLBACK_DEMAND_KEY_PREFIX,
  );
}

async function refreshFallbackDemandGauges() {
  const totals = await getFallbackDemandStore().snapshotActiveTotals();
  m_sd_fallback_demand_cameras.set(totals.activeFallbackCameras);
  m_sd_fallback_demand_clients.set(totals.activeFallbackClients);
}

async function saveFallbackDemandSession(
  sessionId: string,
  session: FallbackDemandSession,
): Promise<FallbackDemandPayload> {
  return await getFallbackDemandStore().add(sessionId, session);
}

async function deleteFallbackDemandSession(
  sessionId: string,
): Promise<FallbackDemandPayload | null> {
  return await getFallbackDemandStore().remove(sessionId);
}

function publishFallbackDemand(payload: FallbackDemandPayload) {
  const topic = buildFallbackDemandTopic(payload.tenantId, payload.agentId, payload.cameraId);
  void publishMqtt(topic, JSON.stringify(payload), {
    qos: 1,
    properties: {
      userProperties: buildTenantMqttUserProperties(payload.tenantId),
    },
  }).then(
    () => {
      m_sd_fallback_demand_published_total.inc();
    },
    (error: unknown) => {
      log('warn', 'fallback_demand_publish_failed', {
        tenantId: payload.tenantId,
        agentId: payload.agentId,
        cameraId: payload.cameraId,
        activeFallbackClients: payload.activeFallbackClients,
        message: error instanceof Error ? error.message : String(error),
      });
    },
  );
}

function refreshFallbackDemandGaugesInBackground() {
  if (!isRedisReady()) return;
  void refreshFallbackDemandGauges().catch((error: unknown) => {
    log('warn', 'fallback_demand_metrics_refresh_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
  });
}

const fallbackDemandMetricsRefreshTimer = setInterval(
  refreshFallbackDemandGaugesInBackground,
  FALLBACK_DEMAND_RENEW_MS,
);
fallbackDemandMetricsRefreshTimer.unref?.();

function adjustFrameSubscription(tenantId: string, key: string, delta: 1 | -1) {
  const normalizedTenantId = normalizeTenantId(tenantId);
  const scoped = scopedKey(normalizedTenantId, key);
  const current = frameChannelRefCounts.get(scoped) ?? 0;
  const next = current + delta;
  if (next > 0) {
    frameChannelRefCounts.set(scoped, next);
  } else {
    frameChannelRefCounts.delete(scoped);
  }

  if (delta === 1 && current === 0) {
    void redisSubscriber?.subscribe(frameChannel(normalizedTenantId, key)).catch((err: unknown) =>
      log('warn', 'bridge_frame_subscribe_failed', {
        tenantId: normalizedTenantId,
        key,
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }

  if (delta === -1 && next <= 0) {
    void redisSubscriber?.unsubscribe(frameChannel(normalizedTenantId, key)).catch((err: unknown) =>
      log('warn', 'bridge_frame_unsubscribe_failed', {
        tenantId: normalizedTenantId,
        key,
        message: err instanceof Error ? err.message : String(err),
      }),
    );
  }
}

wssSD.on('connection', (ws, req) => {
  const u = new URL(req.url || '', `http://${req.headers.host}`);
  const socket = ws as TenantWebSocket;
  const tenantId = normalizeTenantId(socket.tenantId);
  const target = parseFallbackDemandTarget(u.searchParams);
  if (!target?.key) {
    ws.close(1008, 'agentId and cameraId required');
    return;
  }
  const rawKey = target.key;
  const key = scopedKey(tenantId, rawKey);
  let set = camSubs.get(key);
  if (!set) camSubs.set(key, (set = new Set()));
  set.add(socket);
  adjustFrameSubscription(tenantId, rawKey, 1);
  setSdClientCount(sdClientCount + 1);

  const fallbackDemandSessionId = randomUUID();
  let fallbackDemandSession: FallbackDemandSession | null = null;
  let fallbackDemandRenewTimer: ReturnType<typeof setInterval> | null = null;
  let fallbackDemandClosed = false;
  let socketReleased = false;
  if (target.agentId && target.cameraId) {
    fallbackDemandSession = {
      tenantId,
      agentId: target.agentId,
      cameraId: target.cameraId,
      ...normalizeFallbackDemandParams(u.searchParams),
    };
    const publishSessionDemand = () => {
      const session = fallbackDemandSession;
      if (!session || fallbackDemandClosed) return;
      void (async () => {
        try {
          const demand = await saveFallbackDemandSession(fallbackDemandSessionId, session);
          if (fallbackDemandClosed) {
            const removalDemand = await deleteFallbackDemandSession(fallbackDemandSessionId);
            if (removalDemand) {
              publishFallbackDemand(removalDemand);
            }
          } else {
            publishFallbackDemand(demand);
          }
          await refreshFallbackDemandGauges();
        } catch (error: unknown) {
          log('warn', 'fallback_demand_redis_save_failed', {
            tenantId: session.tenantId,
            agentId: session.agentId,
            cameraId: session.cameraId,
            message: error instanceof Error ? error.message : String(error),
          });
          if (!fallbackDemandClosed && ws.readyState === ws.OPEN) {
            ws.close(1011, 'fallback demand unavailable');
          }
        }
      })();
    };
    publishSessionDemand();
    fallbackDemandRenewTimer = setInterval(publishSessionDemand, FALLBACK_DEMAND_RENEW_MS);
  } else {
    log('info', 'fallback_demand_skipped_missing_agent', {
      tenantId,
      cameraId: target.cameraId,
      key: rawKey,
    });
  }

  // Immediately send last cached frame (if any)
  const cached = lastFrame.get(key);
  if (cached) enqueueFrame(ws, cached.buf);

  ws.on('close', () => {
    if (socketReleased) return;
    socketReleased = true;
    fallbackDemandClosed = true;
    const removed = set!.delete(socket);
    if (removed) {
      adjustFrameSubscription(tenantId, rawKey, -1);
      setSdClientCount(sdClientCount - 1);
    }
    if (set!.size === 0) camSubs.delete(key);
    if (fallbackDemandRenewTimer) {
      clearInterval(fallbackDemandRenewTimer);
      fallbackDemandRenewTimer = null;
    }
    const session = fallbackDemandSession;
    if (session) {
      void (async () => {
        try {
          const demand = await deleteFallbackDemandSession(fallbackDemandSessionId);
          if (demand) {
            publishFallbackDemand(demand);
          }
          await refreshFallbackDemandGauges();
        } catch (error: unknown) {
          log('warn', 'fallback_demand_redis_delete_failed', {
            tenantId: session.tenantId,
            agentId: session.agentId,
            cameraId: session.cameraId,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      })();
    }
  });
});

wssState.on('connection', (ws) => {
  m_ws_clients_state.inc();
  ws.on('close', () => m_ws_clients_state.dec());
});

// ---------- MQTT client ----------
const opts: IClientOptions = {
  username: MQTT_USERNAME,
  password: MQTT_PASSWORD,
  ...BRIDGE_SUBSCRIPTION_OPTIONS,
  reconnectPeriod: 1000, // ms
  protocolVersion: 5,
  ...buildMqttTlsOptions(),
};
const client = mqtt.connect(MQTT_URL, opts);
const bridgeSubscriptions: string[] = BRIDGE_SUBSCRIPTIONS;
let mqttConnected = false;
let mqttSubscriptionsReady = false;
let mqttSubscribeAttempt = 0;

client.on('reconnect', () => m_mqtt_reconnects.inc());
function markMqttNotReady() {
  ++mqttSubscribeAttempt; // A late SUBACK from the disconnected generation cannot restore readiness.
  mqttConnected = false;
  mqttSubscriptionsReady = false;
}

function scheduleBridgeSubscribeRetry(attempt: number, reason: string) {
  if (attempt !== mqttSubscribeAttempt || mqttSubscriptionsReady) return;
  const retryMs = Math.max(250, Number(process.env.MQTT_BRIDGE_SUBSCRIBE_RETRY_MS || 1000));
  log('warn', 'mqtt_subscribe_retry_scheduled', {
    broker: MQTT_URL,
    reason,
    retryMs,
  });
  const retry = setTimeout(() => {
    if (attempt !== mqttSubscribeAttempt || mqttSubscriptionsReady || !mqttConnected) return;
    subscribeBridgeTopics();
  }, retryMs);
  retry.unref?.();
}

function subscribeBridgeTopics() {
  const attempt = ++mqttSubscribeAttempt;
  mqttSubscriptionsReady = false;
  const subscribeTimeout = setTimeout(() => {
    if (attempt !== mqttSubscribeAttempt || mqttSubscriptionsReady) return;
    log('error', 'mqtt_subscribe_timeout', {
      broker: MQTT_URL,
      topics: bridgeSubscriptions,
    });
    scheduleBridgeSubscribeRetry(attempt, 'timeout');
  }, 10_000);
  subscribeTimeout.unref?.();

  client.subscribe(bridgeSubscriptions, (err, granted) => {
    if (attempt !== mqttSubscribeAttempt) return;
    clearTimeout(subscribeTimeout);
    if (err) {
      log('error', 'mqtt_subscribe_failed', {
        broker: MQTT_URL,
        topics: bridgeSubscriptions,
        message: err.message,
      });
      scheduleBridgeSubscribeRetry(attempt, 'error');
      return;
    }
    const { normalizedGranted, rejectedTopics, missingTopics, ready } = bridgeSubscriptionResult(
      bridgeSubscriptions,
      granted,
    );
    if (!ready) {
      log('error', 'mqtt_subscribe_incomplete', {
        broker: MQTT_URL,
        requestedTopics: bridgeSubscriptions,
        granted: normalizedGranted,
        rejectedTopics,
        missingTopics,
      });
      scheduleBridgeSubscribeRetry(attempt, 'incomplete');
      return;
    }
    mqttSubscriptionsReady = true;
    log('info', 'mqtt_subscribe_succeeded', {
      broker: MQTT_URL,
      granted: normalizedGranted,
    });
  });
}

client.on('connect', () => {
  mqttConnected = true;
  log('info', 'mqtt_connected', { broker: MQTT_URL });
  subscribeBridgeTopics();
  // Empty on the first connect, so this only does work on a genuine reconnect.
  if (retainedStreamPolicies.size) void republishRetainedStreamPolicies();
});
client.on('close', markMqttNotReady);
client.on('offline', markMqttNotReady);

client.on('message', async (topic: string, payload: Buffer, packet: Packet) => {
  if (topic.endsWith('/ai-sessions/ack')) {
    aiSessionControl.acknowledge(topic, payload, (packet as IPublishPacket).retain === true);
    return;
  }
  // topic format: tenants/{tenantId}/agents/{agentId}/cameras/{camId}/sd/frame, .../state, or .../proc/state
  const parts = topic.split('/');

  if (
    parts[0] === 'tenants' &&
    parts.length >= 5 &&
    parts[2] === 'agents' &&
    parts[4] === 'heartbeats'
  ) {
    const topicTenantId = parts[1];
    const agentId = parts[3];
    if (!topicTenantId || !agentId) return;
    try {
      const publishPacket = packet as IPublishPacket;
      const userProps = (publishPacket.properties?.userProperties ?? {}) as Record<
        string,
        string | string[]
      >;
      const json = JSON.parse(payload.toString('utf8')) as RawHeartbeatPayload;
      const heartbeat = buildHeartbeatForwardPayload({
        agentId,
        payload: json,
        userProperties: userProps,
      });
      if (!mqttTenantMatchesTopic(topicTenantId, heartbeat.tenantId)) {
        log('warn', 'machine_telemetry_tenant_mismatch', {
          topicTenantId,
          userPropertyTenantId: heartbeat.tenantId,
          agentId,
          kind: 'heartbeat',
        });
        return;
      }
      const url = `${API_GATEWAY_HEARTBEAT_BASE}/api/heartbeats/ingest`;
      const jwt = await getServiceJwt(heartbeat.tenantId);
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        authorization: `Bearer ${jwt}`,
        'x-internal-token': INTERNAL_SERVICE_TOKEN,
      };
      await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(heartbeat),
      })
        .then((response) => {
          if (!response.ok) {
            throw new Error(`heartbeat_forward_http_${response.status}`);
          }
          log('info', 'heartbeat_forwarded', {
            tenantId: heartbeat.tenantId,
            agentId,
            ts: heartbeat.ts,
          });
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          log('error', 'heartbeat_forward_failed', {
            tenantId: heartbeat.tenantId,
            agentId,
            message,
          });
        });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      log('warn', 'heartbeat_parse_failed', { agentId, message });
    }
    return;
  }

  const parsedTopic = parseCameraTopic(topic);
  if (!parsedTopic) return;

  const { tenantId: topicTenantId, agentId, camId, kind } = parsedTopic;

  if (kind === 'sd-frame') {
    m_mqtt_frames.inc();
    // Extract user properties (MQTT v5) if provided
    const publishPacket = packet as IPublishPacket;
    const userProps = (publishPacket.properties?.userProperties ?? {}) as Record<
      string,
      string | string[]
    >;
    const toNumber = (val?: string) => (val !== undefined ? Number(val) : undefined);
    const meta: FrameMeta = {
      ts: toNumber(mqttFirstString(userProps.ts)),
      w: toNumber(mqttFirstString(userProps.w)),
      h: toNumber(mqttFirstString(userProps.h)),
      fpsHdr: toNumber(mqttFirstString(userProps.fps)),
    };
    const deviceIdFromUserProperty =
      mqttFirstString(userProps.deviceId) ?? mqttFirstString(userProps.device_id);
    const producerPrincipal =
      mqttFirstString(userProps.producerPrincipal) ??
      mqttFirstString(userProps.originProducerPrincipal);
    let tenantId: string;
    try {
      tenantId = extractTenantIdFromRecord(userProps, 'sd-frame');
    } catch (error: unknown) {
      log('warn', 'machine_telemetry_missing_tenant', {
        agentId,
        cameraId: camId,
        kind: 'sd-frame',
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (!mqttTenantMatchesTopic(topicTenantId, tenantId)) {
      log('warn', 'machine_telemetry_tenant_mismatch', {
        topicTenantId,
        userPropertyTenantId: tenantId,
        agentId,
        cameraId: camId,
        kind: 'sd-frame',
      });
      return;
    }

    const key = sdKey(agentId, camId);
    const scoped = scopedKey(tenantId, key);
    const payloadCopy = Buffer.from(payload);
    const now = Date.now();
    lastFrame.set(scoped, { buf: payloadCopy, meta, at: now });

    // Fan out to subscribers connected to this process
    const clients = camSubs.get(scoped);
    if (clients && clients.size) {
      for (const c of clients) enqueueFrame(c, payloadCopy);
    }

    void publishFrameBroadcast(tenantId, agentId, camId, key, payloadCopy, meta, now).catch(
      (error: unknown) => {
        log('warn', 'bridge_frame_publish_failed', {
          tenantId,
          agentId,
          cameraId: camId,
          key,
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
    // Keep the latest ingress receipt dirty until acknowledged, including when frame traffic stops.
    const fps = meta.fpsHdr !== undefined ? Number(meta.fpsHdr) : undefined;
    frameLiveStateForwarder.record(buildLiveStateForwardPayload({
      tenantId,
      agentId,
      cameraId: camId,
      status: 'online',
      fps,
      deviceId: deviceIdFromUserProperty,
      userPropertyDeviceId: deviceIdFromUserProperty,
      originProducerPrincipal: producerPrincipal,
      lastFrameAt: new Date(now).toISOString(),
    }), now);
    return;
  }

  if (kind === 'state') {
    m_mqtt_state.inc();
    const publishPacket = packet as IPublishPacket;
    const userProps = (publishPacket.properties?.userProperties ?? {}) as Record<
      string,
      string | string[]
    >;
    const userPropertyDeviceId =
      mqttFirstString(userProps.deviceId) ?? mqttFirstString(userProps.device_id);
    const producerPrincipal =
      mqttFirstString(userProps.producerPrincipal) ??
      mqttFirstString(userProps.originProducerPrincipal);
    let tenantId: string;
    try {
      tenantId = extractTenantIdFromRecord(userProps, 'state');
    } catch (error: unknown) {
      log('warn', 'machine_telemetry_missing_tenant', {
        agentId,
        cameraId: camId,
        kind: 'state',
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (!mqttTenantMatchesTopic(topicTenantId, tenantId)) {
      log('warn', 'machine_telemetry_tenant_mismatch', {
        topicTenantId,
        userPropertyTenantId: tenantId,
        agentId,
        cameraId: camId,
        kind: 'state',
      });
      return;
    }
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(payload.toString('utf8')) as Record<string, unknown>;
    } catch {
      json = null;
    }
    type StatePayload = {
      status?: string;
      online?: boolean;
      fps?: number;
      deviceId?: string;
      [key: string]: unknown;
    };
    const payloadObj = (json ?? {}) as StatePayload;
    const base = { cameraId: camId, agentId };
    const merged = { ...base, ...payloadObj, tenantId };
    // Derive a status field from either explicit status or legacy online boolean.
    let stateStatus: HubLiveStatus = 'online';
    if (typeof payloadObj.status === 'string') {
      stateStatus = normalizeHubLiveStatus(payloadObj.status);
    } else if (typeof payloadObj.online === 'boolean') {
      stateStatus = payloadObj.online ? 'online' : 'offline';
    }
    const mergedWithStatus = { ...merged, status: stateStatus };
    const msg = JSON.stringify(mergedWithStatus);
    // broadcast to all /ws/state listeners
    broadcastStateToLocalClients(msg, tenantId);
    void publishStateBroadcast(tenantId, msg).catch((error: unknown) => {
      log('warn', 'bridge_state_publish_failed', {
        tenantId,
        agentId,
        cameraId: camId,
        message: error instanceof Error ? error.message : String(error),
      });
    });
    // Upsert to API (throttled)
    const fps = typeof payloadObj.fps === 'number' ? payloadObj.fps : undefined;
    const payloadDeviceId =
      typeof payloadObj.deviceId === 'string' ? payloadObj.deviceId.trim() : undefined;
    try {
      if (await shouldPostLiveState(tenantId, agentId, camId, 'state')) {
        void postLiveState(buildLiveStateForwardPayload({
          tenantId,
          agentId,
          cameraId: camId,
          status: stateStatus,
          fps,
          deviceId: payloadDeviceId,
          userPropertyDeviceId,
          originProducerPrincipal: producerPrincipal,
          streamRuntime:
            payloadObj.streamRuntime && typeof payloadObj.streamRuntime === 'object'
              ? (payloadObj.streamRuntime as Record<string, unknown>)
              : undefined,
        })).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          log('warn', 'live_state_post_failed', { tenantId, agentId, cameraId: camId, message });
        });
      }
    } catch (error: unknown) {
      log('warn', 'live_state_post_gate_failed', {
        agentId,
        cameraId: camId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }
});

client.on('error', (e) => log('error', 'mqtt_error', { message: e?.message ?? 'unknown error' }));

if (redisSubscriber) {
  redisSubscriber.on('message', (channel, message) => {
    if (channel === STATE_CHANNEL) {
      try {
        const envelope = JSON.parse(message.toString()) as StateBroadcastPayload;
        if (envelope.source === INSTANCE_ID) {
          return;
        }
        broadcastStateToLocalClients(envelope.payload, envelope.tenantId);
      } catch {
        log('warn', 'bridge_state_broadcast_parse_failed', { channel });
      }
      return;
    }

    const parsedChannel = parseFrameChannel(channel);
    if (parsedChannel) {
      const scoped = scopedKey(parsedChannel.tenantId, parsedChannel.key);
      if (!parsedChannel.key || !parsedChannel.tenantId) {
        return;
      }
      try {
        const payload = JSON.parse(message.toString()) as FrameBroadcastPayload;
        if (payload.source === INSTANCE_ID || !payload.payload) {
          return;
        }
        const payloadTenantId = normalizeTenantId(payload.tenantId);
        if (payloadTenantId !== parsedChannel.tenantId) {
          return;
        }
        const frame = Buffer.from(payload.payload, 'base64');
        const at = frameBroadcastReceipt(payload.ts);
        if (
          at === undefined || payload.key !== parsedChannel.key ||
          sdKey(payload.agentId, payload.camId) !== parsedChannel.key
        ) return;
        const cached = lastFrame.get(scoped);
        if (cached && cached.at > at) return;
        lastFrame.set(scoped, { buf: frame, meta: payload.meta ?? {}, at });
        const clients = camSubs.get(scoped);
        if (clients && clients.size) {
          for (const c of clients) enqueueFrame(c, frame);
        }
      } catch {
        log('warn', 'bridge_frame_broadcast_parse_failed', { channel });
      }
    }
  });
  redisSubscriber.on('error', (err: unknown) => {
    log('warn', 'bridge_redis_subscriber_error', {
      message: err instanceof Error ? err.message : String(err),
    });
  });
  redisSubscriber.subscribe(STATE_CHANNEL).catch((err: unknown) => {
    log('warn', 'bridge_state_subscribe_failed', {
      message: err instanceof Error ? err.message : String(err),
    });
  });
  log('info', 'bridge_state_subscribed', { channel: STATE_CHANNEL });
}

// ---------- START ----------
server.listen(PORT, HOST, () => {
  log('info', 'bridge_ready', {
    wsSd: `ws://localhost:${PORT}/ws/sd`,
    wsState: `ws://localhost:${PORT}/ws/state`,
    metrics: `http://localhost:${PORT}/metrics`,
  });
});
