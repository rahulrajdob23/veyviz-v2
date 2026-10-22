import {
  connectorOfferTopic,
  parseConnectorTopic,
  connectorAnswerMatches,
  subscribeCameraAnswers,
  type ConnectorMqttBinding,
  type ConnectorSignalingScope,
} from './connector-mqtt-routing.js';
import { AiSessionRevocationFanout } from './ai-session-revocation.js';
import { AiSessionOwner, createAiSessionRouter } from './ai-session-owner.js';
import cors from 'cors';
import express, { type Response as ExpressResponse } from 'express';
import { createServer, type IncomingMessage } from 'http';
import { v4 as uuid } from 'uuid';
import { WebSocket, WebSocketServer } from 'ws';
import mqtt, { IClientOptions, Packet } from 'mqtt';
import Redis from 'ioredis';
import { SignJWT, jwtVerify } from 'jose';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { readViewerDeliveryPolicy } from '@veyviz/shared/dist/domain/viewer-delivery-policy';
import { closeSocketWhenTicketExpires } from '@veyviz/shared/dist/ws/socket-expiry';
import { isAllowedOrigin, parseAllowedOrigins, validateWsOriginHeader } from './ws-origin-policy';
import {
  CONNECTOR_PEER_READ_PERMISSION,
  resolveConnectorJoin,
} from './connector-peer-authority.js';
import {
  activePrincipalPermissions,
  PrincipalPermissionResolver,
  realmAdmissionFrom,
} from './principal-permissions.js';
import {
  createWsMessagePolicyState,
  defaultWsMessagePolicyConfig,
  enforceWsMessagePolicy,
} from './ws-message-policy';
import {
  KeycloakTenantTokenVerifier,
  parseAllowedTenants,
  type VerifiedUser,
} from './keycloak-tenant-verifier.js';
import { createLiveControlRouter } from './live-control-http.js';
import { LiveControlService } from './live-control-service.js';
import { RedisLiveControlStore } from './live-control-store.js';
import { MediaReadinessService } from './media-readiness.js';
import { PublisherControlService } from './publisher-control.js';
import { LiveProjectionService } from './live-projection.js';
import { MediaMtxReaderControl } from './mediamtx-reader-control.js';
import { SdDemandAggregator, createSdDemandRouter } from './sd-demand.js';
import { ViewerReaderAuthority, ViewerReaderScheduler } from './viewer-reader-authority.js';
import { createViewerReaderRouter, createViewerSecurityDrainRouter } from './viewer-reader-http.js';
import {
  RedisViewerSecurityEventStream,
  ViewerSecurityEventConsumer,
  ViewerSecurityEventScheduler,
} from './viewer-security-event-stream.js';
import { RedisViewerSessionStore } from './viewer-session-store.js';

const readSecretText = (filePath: string) => readFileSync(filePath, 'utf8');
const port = Number(process.env.SIGNALING_PORT || 5000);
const host = process.env.SIGNALING_HOST?.trim() || '0.0.0.0';
const app = express();
// Invalid deployment policy refuses startup rather than crashing an individual request.
const viewerDeliveryPolicy = readViewerDeliveryPolicy(process.env.LIVE_VIEWER_DELIVERY_POLICY);
const corsAllowedOrigins = parseAllowedOrigins(process.env.CORS_ALLOWED_ORIGINS);
const corsOptions = {
  origin: (origin: string | undefined, callback: (error: Error | null, allow: boolean) => void) => {
    if (isAllowedOrigin(origin, corsAllowedOrigins)) {
      return callback(null, true);
    }
    return callback(new Error('CORS origin denied'), false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['content-type', 'authorization'],
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '1mb' }));

const EVENTS = {
  JOIN: 'join',
  SIGNAL: 'signal',
  HEARTBEAT: 'heartbeat',
} as const;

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

const OFFER_TIMEOUT_MS = Number(process.env.SIGNALING_OFFER_TIMEOUT_MS || 10000);
const MOCK_ANSWER = process.env.SIGNALING_MOCK_ANSWER === 'true';

if (!process.env.MQTT_URL) {
  throw new Error('CRITICAL FATAL: MQTT_URL environment variable is missing.');
}
const MQTT_URL = process.env.MQTT_URL;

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
const OFFER_RESULT_TOPIC = process.env.WEBRTC_OFFER_RESULT_TOPIC || 'signaling/offer/results';
const REDIS_URL = resolveSecretEnvValue({
  fileKeys: ['REDIS_URL_FILE', 'SHARED_REDIS_URL_FILE'],
  valueKeys: ['REDIS_URL', 'SHARED_REDIS_URL'],
  readFile: readSecretText,
});
const CLUSTER_SIGNAL_CHANNEL = process.env.SIGNALING_CLUSTER_CHANNEL || 'signaling:cluster:events';
const OFFER_RESPONSE_CHANNEL =
  process.env.SIGNALING_OFFER_RESPONSE_CHANNEL || 'signaling:offer:responses';
const INSTANCE_ID = process.env.SIGNALING_INSTANCE_ID || `signaling-${process.pid}-${Date.now()}`;
const ROOM_SETS_PREFIX = 'signaling:room';
const SESSION_HASH_PREFIX = 'signaling:session';
const SESSION_TTL_SECONDS = Number(process.env.SIGNALING_SESSION_TTL_SECONDS || 120);
const KEYCLOAK_BASE_URL = process.env.KEYCLOAK_BASE_URL || 'https://keycloak:8443/keycloak';
const KEYCLOAK_REALM = process.env.KEYCLOAK_REALM?.trim() || '';
if (!KEYCLOAK_REALM && !process.env.KEYCLOAK_ISSUER) {
  throw new Error(
    'CRITICAL FATAL: KEYCLOAK_REALM or KEYCLOAK_ISSUER is required for signaling auth.',
  );
}
const KEYCLOAK_ISSUER = (
  process.env.KEYCLOAK_ISSUER || `${KEYCLOAK_BASE_URL}/realms/${KEYCLOAK_REALM}`
).replace(/\/$/, '');
const KEYCLOAK_JWKS_URL =
  process.env.KEYCLOAK_JWKS_URL || `${KEYCLOAK_ISSUER}/protocol/openid-connect/certs`;
const KEYCLOAK_CLIENT_ID_API = process.env.KEYCLOAK_CLIENT_ID_API;
if (!KEYCLOAK_CLIENT_ID_API) {
  throw new Error('CRITICAL FATAL: KEYCLOAK_CLIENT_ID_API is required for signaling auth.');
}
// Declared up here rather than beside its three other callers below because `admitRealm` takes it
// EAGERLY: `realmAdmissionFrom(...)` is called while this module is still initialising, so a
// declaration further down is a temporal-dead-zone crash on boot, not a style nit. `tsc` refuses it.
const principalPermissionResolver = new PrincipalPermissionResolver();

const SIGNALING_TOKEN_VERIFIER = new KeycloakTenantTokenVerifier({
  primaryIssuer: KEYCLOAK_ISSUER,
  primaryJwksUrl: KEYCLOAK_JWKS_URL,
  keycloakBaseUrl: KEYCLOAK_BASE_URL,
  audience: KEYCLOAK_CLIENT_ID_API,
  allowedTenants: parseAllowedTenants(process.env.KEYCLOAK_ALLOWED_TENANTS || KEYCLOAK_REALM),
  // A 200 from `/api/iam/me` means the gateway's own `OidcGuard` cryptographically verified THIS
  // bearer, so its realm is one the platform admits — which is the fact the static
  // `KEYCLOAK_ALLOWED_TENANTS` list is a stale deploy-time copy of. It reuses a call this service
  // already makes on this path, over a base URL it already defaults, with the caller's own bearer
  // and no credential of its own. That is why this is the seam and not a new roster endpoint: no
  // secret mount, no chart change. The verifier holds the answer per realm for 30s, so this is not
  // one extra call per request — see `admitRealmMemoized`.
  //
  // EVERY non-200 IS A NON-ADMISSION, suspension included, so a suspended catalog customer is
  // refused here as well — at 401 rather than the 403 `tenant_suspended` a static-list customer
  // gets, because the reason is not threaded back through the verifier.
  // ponytail: refusal is correct, the code is just less specific. Thread the reason through only
  // if the log noise ever matters.
  //
  // The mapping is a named, tested function rather than an arrow written here: nothing tests this
  // file, so an arrow here could be replaced by `async () => true` with every suite still green.
  admitRealm: realmAdmissionFrom(principalPermissionResolver),
});
const SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN = resolveSecretEnvValue({
  fileKeys: ['SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE'],
  valueKeys: ['SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN'],
  readFile: readSecretText,
});
if (!SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN) {
  throw new Error(
    'CRITICAL FATAL: SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN is required for signaling live control.',
  );
}
const IAM_LIVE_READER_SECURITY_SIGNING_SECRET = resolveSecretEnvValue({
  fileKeys: ['IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE'],
  valueKeys: ['IAM_LIVE_READER_SECURITY_SIGNING_SECRET'],
  readFile: readSecretText,
});
if (
  !IAM_LIVE_READER_SECURITY_SIGNING_SECRET ||
  Buffer.byteLength(IAM_LIVE_READER_SECURITY_SIGNING_SECRET) < 32
) {
  throw new Error(
    'CRITICAL FATAL: IAM_LIVE_READER_SECURITY_SIGNING_SECRET must contain at least 32 bytes.',
  );
}
const SIGNALING_WS_TICKET_SECRET = resolveSecretEnvValue({
  fileKeys: ['SIGNALING_WS_TICKET_SECRET_FILE', 'WS_TICKET_SECRET_FILE'],
  valueKeys: ['SIGNALING_WS_TICKET_SECRET', 'WS_TICKET_SECRET'],
  readFile: readSecretText,
});
if (!SIGNALING_WS_TICKET_SECRET) {
  throw new Error('CRITICAL FATAL: SIGNALING_WS_TICKET_SECRET or WS_TICKET_SECRET is required.');
}
const SIGNALING_WS_TICKET_KEY = new TextEncoder().encode(SIGNALING_WS_TICKET_SECRET);
const SIGNALING_WS_TICKET_ISSUER =
  process.env.WS_TICKET_ISSUER || process.env.SIGNALING_WS_TICKET_ISSUER || 'veyviz-api-gateway';
const SIGNALING_WS_TICKET_AUDIENCE =
  process.env.WS_TICKET_AUDIENCE || process.env.SIGNALING_WS_TICKET_AUDIENCE || 'veyviz-realtime';
const TURN_PASS = resolveSecretEnvValue({
  fileKeys: ['TURN_PASS_FILE'],
  valueKeys: ['TURN_PASS'],
  readFile: readSecretText,
});
const TURN_STATIC_AUTH_SECRET = resolveSecretEnvValue({
  fileKeys: ['TURN_STATIC_AUTH_SECRET_FILE'],
  valueKeys: ['TURN_STATIC_AUTH_SECRET'],
  readFile: readSecretText,
});
const SIGNALING_WS_TICKET_TTL_MS = Number(process.env.SIGNALING_WS_TICKET_TTL_MS || 60000);
const consumedWsTicketJti = new Map<string, number>();
const ALERTS_EVENT_CHANNEL = process.env.ALERTS_EVENT_CHANNEL || 'alerts:realtime';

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

if (
  !process.env.ICE_TURNS ||
  (!TURN_STATIC_AUTH_SECRET && (!process.env.TURN_USER || !TURN_PASS)) ||
  !process.env.TURN_REALM
) {
  throw new Error(
    'CRITICAL FATAL: WebRTC ICE/TURN environment variables are missing (ICE_TURNS, TURN_STATIC_AUTH_SECRET or TURN_USER/TURN_PASS, TURN_REALM).',
  );
}

type Role = 'agent' | 'viewer' | 'unknown';
type LogLevel = 'info' | 'warn' | 'error';

type IceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
  realm?: string;
};

type Participant = {
  id: string;
  tenantId: string;
  room: string;
  role: Role;
  ws: WebSocket;
  meta?: Record<string, unknown>;
  joinedAt: number;
  lastHeartbeat: number;
};

type SignalData = {
  type?: string;
  sdp?: string;
  candidate?: Record<string, unknown> | null;
  correlationId?: string;
  [key: string]: unknown;
};

type PendingOffer = {
  mqttBinding?: ConnectorMqttBinding;
  tenantId: string;
  room: string;
  sessionId: string;
  timer: NodeJS.Timeout;
  resolve(answer: { sdp: string }): void;
  reject(err: Error): void;
};

type OfferResponsePayload = {
  mqttBinding?: ConnectorMqttBinding;
  source: string;
  type: 'offer-response';
  tenantId?: string;
  room: string;
  sessionId: string;
  sdp?: string;
  error?: string;
};

type SignalPayload = {
  error?: unknown;
  tenantId?: unknown;
  cameraId?: unknown;
  sessionId?: unknown;
  sdp?: unknown;
  candidate?: unknown;
  ice?: unknown;
};

type AlertsTicketScope = 'alerts' | 'signaling-events';

type AlertRealtimeEnvelope = {
  kind?: string;
  tenantId?: string;
  payload?: Record<string, unknown>;
};

type TenantAwareWebSocket = WebSocket & {
  tenantId?: string;
  // Canonical permission keys (libs/shared permission catalog) carried by the
  // verified websocket ticket. Absent means none: a connector introduction is
  // refused rather than skipped. See issueSignalingWsTicket for where these come
  // from.
  principalPermissions?: string[];
  // When the above stops being honoured: the issuing ticket's own expiry, not
  // the socket's lifetime, which has no bound. Read through
  // activePrincipalPermissions, never directly -- a missing expiry must read as
  // already stale. See principal-permissions.ts for the exact window.
  principalPermissionsExpireAtMs?: number;
  cameraResourceId?: string;
};

const rooms = new Map<string, Map<string, Participant>>();
const sockets = new WeakMap<WebSocket, Participant>();
const wsPolicyStates = new WeakMap<WebSocket, ReturnType<typeof createWsMessagePolicyState>>();
const sessions = new Map<string, Participant>();
const pendingOffers = new Map<string, PendingOffer>();
let redisClient: Redis | null = null;
let redisSubscriber: Redis | null = null;
let viewerSecurityRedis: Redis | null = null;
const wsMessagePolicyConfig = defaultWsMessagePolicyConfig();

if (!REDIS_URL) {
  throw new Error('CRITICAL FATAL: REDIS_URL is required for signaling cluster coordination.');
}
try {
  redisClient = new Redis(REDIS_URL, { lazyConnect: true });
  redisClient.connect().catch((err: unknown) => {
    log('error', 'signaling_redis_connect_failed', {
      message: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
} catch (err: unknown) {
  log('error', 'signaling_redis_init_failed', {
    message: err instanceof Error ? err.message : String(err),
  });
  throw new Error(
    `CRITICAL FATAL: Failed to initialize signaling redis (${err instanceof Error ? err.message : String(err)})`,
  );
}

try {
  redisSubscriber = new Redis(REDIS_URL, { lazyConnect: true });
  redisSubscriber.connect().catch((err: unknown) => {
    log('error', 'signaling_subscriber_connect_failed', {
      message: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
} catch (err: unknown) {
  log('error', 'signaling_redis_subscriber_init_failed', {
    message: err instanceof Error ? err.message : String(err),
  });
  throw new Error(
    `CRITICAL FATAL: Failed to initialize signaling subscriber redis (${err instanceof Error ? err.message : String(err)})`,
  );
}

try {
  viewerSecurityRedis = new Redis(REDIS_URL, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 1_000,
  });
} catch (err: unknown) {
  throw new Error(
    `CRITICAL FATAL: Failed to initialize viewer security redis (${err instanceof Error ? err.message : String(err)})`,
  );
}

function pendingKey(tenantId: string, room: string, sessionId: string) {
  return `${tenantId}:${room}:${sessionId}`;
}

function agentWebrtcTopic(tenantId: string, agentId: string, leaf: string) {
  return `tenants/${tenantId}/agents/${agentId}/webrtc/${leaf}`;
}

function redisReady() {
  return redisClient !== null && redisClient.status === 'ready';
}

function requireRedis(operation: string) {
  if (!redisReady()) {
    throw new Error(`CRITICAL: redis unavailable for ${operation}`);
  }
  return redisClient as Redis;
}

function requireViewerSecurityRedis() {
  if (!viewerSecurityRedis || viewerSecurityRedis.status !== 'ready') {
    throw new Error('CRITICAL: redis unavailable for viewer security events');
  }
  return viewerSecurityRedis;
}

function tenantScopedKey(...parts: string[]) {
  return parts.map((part) => encodeURIComponent(part)).join(':');
}

function tenantRoomKey(tenantId: string, room: string) {
  return tenantScopedKey(tenantId, room);
}

function tenantParticipantKey(tenantId: string, participantId: string) {
  return tenantScopedKey(tenantId, participantId);
}

function roomMembersKey(tenantId: string, room: string) {
  return `${ROOM_SETS_PREFIX}:${tenantRoomKey(tenantId, room)}`;
}

function sessionKey(tenantId: string, sessionId: string) {
  return `${SESSION_HASH_PREFIX}:${tenantParticipantKey(tenantId, sessionId)}`;
}

function log(level: LogLevel, event: string, meta: Record<string, unknown> = {}) {
  const payload = {
    ts: new Date().toISOString(),
    service: 'signaling',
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

type CachedSessionMeta = {
  tenantId: string;
  room: string;
  role: Role;
  meta: Record<string, unknown>;
  joinedAt: number;
  lastHeartbeat: number;
};

type ClusterSignalPayload = {
  source: string;
  type: 'signal' | 'ice' | 'participant-joined' | 'participant-left';
  tenantId?: string;
  room?: string;
  targetId?: string;
  from?: string;
  data?: SignalData;
  participant?: {
    id: string;
    role: Role;
    room: string;
    meta: Record<string, unknown>;
  };
};

function toJson(value: unknown) {
  return JSON.stringify(value ?? {});
}

async function registerPresence(participant: Participant) {
  const redis = requireRedis('registerPresence');
  const key = sessionKey(participant.tenantId, participant.id);
  await redis.hset(
    key,
    'tenantId',
    participant.tenantId,
    'room',
    participant.room,
    'role',
    participant.role,
    'meta',
    JSON.stringify(participant.meta ?? {}),
    'joinedAt',
    String(participant.joinedAt),
    'lastHeartbeat',
    String(participant.lastHeartbeat),
  );
  await redis.expire(key, SESSION_TTL_SECONDS);
  await redis.sadd(roomMembersKey(participant.tenantId, participant.room), participant.id);
  await redis.expire(roomMembersKey(participant.tenantId, participant.room), SESSION_TTL_SECONDS);
}

async function touchPresence(participant: Participant) {
  const redis = requireRedis('touchPresence');
  await redis.hset(
    sessionKey(participant.tenantId, participant.id),
    'tenantId',
    participant.tenantId,
    'room',
    participant.room,
    'role',
    participant.role,
    'meta',
    JSON.stringify(participant.meta ?? {}),
    'lastHeartbeat',
    String(participant.lastHeartbeat),
  );
  await redis.expire(sessionKey(participant.tenantId, participant.id), SESSION_TTL_SECONDS);
}

async function unregisterPresence(participant: Participant) {
  const redis = requireRedis('unregisterPresence');
  await redis.srem(roomMembersKey(participant.tenantId, participant.room), participant.id);
  await redis.del(sessionKey(participant.tenantId, participant.id));
}

async function getCachedSession(
  tenantId: string,
  sessionId: string,
): Promise<CachedSessionMeta | null> {
  const redis = requireRedis('getCachedSession');
  try {
    const data = await redis.hgetall(sessionKey(tenantId, sessionId));
    if (!data?.room) {
      return null;
    }
    const cachedTenantId = normalizeTenantId(data.tenantId);
    if (!cachedTenantId || cachedTenantId !== tenantId) {
      return null;
    }
    const parsedMeta = (() => {
      try {
        return JSON.parse(data.meta || '{}') as Record<string, unknown>;
      } catch {
        return {};
      }
    })();
    return {
      tenantId: cachedTenantId,
      room: data.room,
      role:
        data.role === 'agent' || data.role === 'viewer' || data.role === 'unknown'
          ? data.role
          : 'unknown',
      meta: parsedMeta,
      joinedAt: Number(data.joinedAt || Date.now()),
      lastHeartbeat: Number(data.lastHeartbeat || Date.now()),
    };
  } catch {
    throw new Error('failed to load cached signaling session');
  }
}

async function listParticipants(tenantId: string, room: string, excludeId?: string) {
  const roomKey = tenantRoomKey(tenantId, room);
  const local = [...(rooms.get(roomKey)?.values() ?? [])]
    .filter((p) => (excludeId ? p.id !== excludeId : true))
    .map((p) => ({
      id: p.id,
      role: p.role,
      meta: p.meta ?? {},
    }));

  const redis = requireRedis('listParticipants');

  try {
    const sessionIds = await redis.smembers(roomMembersKey(tenantId, room));
    const map = new Map(local.map((entry) => [entry.id, entry]));
    const cache = await Promise.all(
      sessionIds.map(async (sessionId) => {
        if (map.has(sessionId) || sessionId === excludeId) {
          return null;
        }
        return { sessionId };
      }),
    );
    for (const item of cache) {
      if (!item) continue;
      const cached = await getCachedSession(tenantId, item.sessionId);
      if (!cached) continue;
      map.set(item.sessionId, {
        id: item.sessionId,
        role: cached.role,
        meta: cached.meta ?? {},
      });
    }
    return [...map.values()];
  } catch {
    throw new Error('failed to read signaling room participants from redis');
  }
}

async function publishClusterSignal(payload: ClusterSignalPayload) {
  const redis = requireRedis('publishClusterSignal');
  await redis.publish(CLUSTER_SIGNAL_CHANNEL, toJson({ ...payload, source: INSTANCE_ID }));
}

async function handleClusterSignal(payload: ClusterSignalPayload) {
  if (payload.source === INSTANCE_ID) return;
  const tenantId = typeof payload.tenantId === 'string' ? normalizeTenantId(payload.tenantId) : '';
  if (!tenantId) return;
  const room = payload.room;
  if (!room) return;

  if (payload.type === 'participant-joined' || payload.type === 'participant-left') {
    const members = rooms.get(tenantRoomKey(tenantId, room));
    if (!members) return;
    for (const peer of members.values()) {
      if (payload.participant && peer.id === payload.participant.id) continue;
      send(peer.ws, {
        type: payload.type,
        payload: {
          room,
          participant: payload.participant ?? {
            id: payload.from ?? '',
            role: 'unknown',
            room,
            meta: {},
          },
        },
      });
    }
    return;
  }

  if (!payload.targetId) return;
  const target = rooms.get(tenantRoomKey(tenantId, room))?.get(payload.targetId);
  if (!target) return;

  if (payload.type === 'signal') {
    send(target.ws, {
      type: EVENTS.SIGNAL,
      payload: {
        room,
        from: payload.from,
        data: payload.data,
      },
    });
    return;
  }

  if (payload.type === 'ice') {
    send(target.ws, {
      type: EVENTS.SIGNAL,
      payload: {
        room,
        from: payload.from,
        data: {
          type: 'candidate',
          candidate: payload.data?.candidate ?? null,
        },
      },
    });
  }
}

function resolvePendingOffer(
  tenantId: string,
  room: string,
  sessionId: string,
  sdp: string,
  binding?: ConnectorMqttBinding,
) {
  const key = pendingKey(tenantId, room, sessionId);
  const pending = pendingOffers.get(key);
  if (!pending) {
    return false;
  }
  if (pending.mqttBinding && !connectorAnswerMatches(pending.mqttBinding, binding)) return false;
  pendingOffers.delete(key);
  clearTimeout(pending.timer);
  pending.resolve({ sdp });
  return true;
}

function rejectPendingOffer(tenantId: string, room: string, sessionId: string, reason: string) {
  const key = pendingKey(tenantId, room, sessionId);
  const pending = pendingOffers.get(key);
  if (!pending) {
    return false;
  }
  pendingOffers.delete(key);
  clearTimeout(pending.timer);
  pending.reject(new Error(reason));
  return true;
}

async function publishOfferResponse(
  tenantId: string,
  room: string,
  sessionId: string,
  answer?: string,
  error?: string,
  mqttBinding?: ConnectorMqttBinding,
) {
  const redis = requireRedis('publishOfferResponse');
  const payload = {
    source: INSTANCE_ID,
    type: 'offer-response' as const,
    mqttBinding,
    tenantId,
    room,
    sessionId,
    ...(answer ? { sdp: answer } : {}),
    ...(error ? { error } : {}),
  } as OfferResponsePayload;
  await redis.publish(OFFER_RESPONSE_CHANNEL, toJson(payload));
}

function getPendingForSession(
  tenantHint: string | undefined,
  roomHint: string | undefined,
  sessionId: string,
): { key: string; offer: PendingOffer } | null {
  if (!sessionId) {
    return null;
  }

  if (tenantHint && roomHint) {
    const key = pendingKey(tenantHint, roomHint, sessionId);
    const offer = pendingOffers.get(key);
    if (offer) {
      return { key, offer };
    }
  }

  const matches: [string, PendingOffer][] = [...pendingOffers.entries()].filter(
    ([, offer]) => offer.sessionId === sessionId && (!tenantHint || offer.tenantId === tenantHint),
  );

  if (matches.length !== 1) {
    if (matches.length > 1) {
      log('warn', 'pending_offer_session_ambiguous', {
        sessionId,
        roomHint: roomHint ?? '',
        matches: matches.length,
      });
    }
    return null;
  }

  const [key, offer] = matches[0];
  return { key, offer };
}

function resolvePendingOfferBySession(
  tenantHint: string | undefined,
  roomHint: string | undefined,
  sessionId: string,
  sdp: string,
) {
  const entry = getPendingForSession(tenantHint, roomHint, sessionId);
  if (!entry) {
    return false;
  }
  if (entry.offer.mqttBinding) return false;
  pendingOffers.delete(entry.key);
  clearTimeout(entry.offer.timer);
  entry.offer.resolve({ sdp });
  return true;
}

function rejectPendingOfferBySession(
  tenantHint: string | undefined,
  roomHint: string | undefined,
  sessionId: string,
  reason: string,
) {
  const entry = getPendingForSession(tenantHint, roomHint, sessionId);
  if (!entry) {
    return false;
  }
  pendingOffers.delete(entry.key);
  clearTimeout(entry.offer.timer);
  entry.offer.reject(new Error(reason));
  return true;
}

function settleMqttAnswer(
  tenantId: string,
  cameraId: string,
  sessionId: string,
  binding: ConnectorMqttBinding,
  sdp?: string,
  error?: string,
) {
  const pending = pendingOffers.get(pendingKey(tenantId, cameraId, sessionId));
  if (!pending || !connectorAnswerMatches(pending.mqttBinding, binding)) return false;
  return error
    ? rejectPendingOffer(tenantId, cameraId, sessionId, error)
    : sdp
      ? resolvePendingOffer(tenantId, cameraId, sessionId, sdp, binding)
      : false;
}

function handleOfferResponse(payload: OfferResponsePayload) {
  if (payload.source === INSTANCE_ID) {
    return;
  }
  if (!payload.room || !payload.sessionId) {
    return;
  }
  const tenantId = typeof payload.tenantId === 'string' ? normalizeTenantId(payload.tenantId) : '';
  if (!tenantId) {
    log('warn', 'offer_response_missing_tenant', {
      room: payload.room,
      sessionId: payload.sessionId,
    });
    return;
  }
  if (payload.mqttBinding) {
    settleMqttAnswer(
      tenantId,
      payload.room,
      payload.sessionId,
      payload.mqttBinding,
      payload.sdp,
      payload.error,
    );
    return;
  }
  if (pendingOffers.get(pendingKey(tenantId, payload.room, payload.sessionId))?.mqttBinding) return;
  if (payload.sdp) {
    const resolved = resolvePendingOffer(tenantId, payload.room, payload.sessionId, payload.sdp);
    if (!resolved) {
      log('warn', 'offer_response_no_waiter', {
        room: payload.room,
        sessionId: payload.sessionId,
      });
    }
    return;
  }

  const reason = payload.error || 'offer_response_missing_payload';
  const rejected = rejectPendingOffer(tenantId, payload.room, payload.sessionId, reason);
  if (!rejected) {
    log('warn', 'offer_response_no_waiter', {
      room: payload.room,
      sessionId: payload.sessionId,
      reason,
    });
  }
}

function hasTokenInQuery(url: string | undefined): boolean {
  const rawQuery = url?.split('?')[1] ?? '';
  if (!rawQuery) return false;
  try {
    const params = new URLSearchParams(rawQuery);
    for (const [key] of params) {
      if (FORBIDDEN_QUERY_KEYS.has(key.toLowerCase())) return true;
    }
    return false;
  } catch {
    return true;
  }
}

function normalizeTenantId(value?: string) {
  return value?.trim().toLowerCase() || '';
}

/**
 * Thrown when the customer this bearer belongs to has been SUSPENDED by an operator. Distinct from
 * every other verification failure because the answer to the caller is different: 403 and stop,
 * rather than 401 and try again with a fresh token. A fresh token would work perfectly.
 */
class TenantSuspendedError extends Error {
  constructor() {
    super('tenant_suspended');
  }
}

/**
 * The ONE bearer choke point in this service. `/signaling/ice`, `/signaling/ws-ticket` and
 * `/signaling/offer` all pass through it, and the websocket upgrade is ticket-only and those tickets
 * are minted by `/signaling/ws-ticket`. So one check here closes every bearer-authenticated way in.
 *
 * WHY THE CHECK IS HERE AT ALL. `/signaling` IS ITS OWN PUBLIC EDGE BACKEND — the browser URL map
 * routes `prefix_match = "/signaling"` straight to this process (`global-edge/main.tf`, priority
 * 50), so the api-gateway is not in this path and none of its guards run. The token verifier below
 * starts from the STATIC `KEYCLOAK_ALLOWED_TENANTS`, which Helm renders once per deploy and which
 * therefore still names a customer an operator suspended an hour ago. Live video was reachable with
 * every gateway door already shut.
 *
 * THE VERIFIER'S `admitRealm` PORT DOES NOT REPLACE THIS CHECK. That port lets a realm the static
 * list has never heard of be verified at all — a customer provisioned since the last deploy — and
 * it is fed by this same gateway call, so a SUSPENDED catalog customer is never admitted and never
 * reaches the line below. The check below is what refuses a suspended customer who IS on the static
 * list, which is every customer this cell was deployed with, and it stays.
 *
 * IT ASKS THE GATEWAY, WHICH IS WHERE THE ANSWER ALREADY LIVES. This is a plain Node process with no
 * NestJS and no internal-RPC client, so it cannot read `tenancy.catalog.get` itself — the same
 * reason `principal-permissions.ts` exists and asks the gateway for permissions rather than asking
 * IAM. That call carries the CALLER'S OWN BEARER, so the gateway's `OidcGuard` answers 403
 * `tenant_suspended` for a suspended customer and this service needs no credential and no second
 * copy of the rule. A suspension is enforced here because it is enforced there.
 *
 * ONLY `tenant_suspended` REFUSES. An unreachable, unconfigured or unreadable gateway serves, which
 * is the same availability-safe call the gateway itself makes on an unreadable catalog: this socket
 * carries live video for every tenant, and a control-plane outage must not black it out.
 *
 * ponytail: the gateway is asked once per resolve site this path crosses — here, and again in
 * `issueSignalingWsTicket` which needs the permission list anyway, and once more inside the
 * verifier for a CATALOG realm whose admission answer is not currently held. So it is a derivation
 * off the path taken, not a fixed count: a static-list session never pays the third, and a catalog
 * session pays it at most once per realm per admission TTL. Thread the resolved result through if
 * it ever shows up in a latency budget; these are per session, not per frame.
 */
async function verifySignalingBearerJwt(bearer: string): Promise<VerifiedUser> {
  const user = await SIGNALING_TOKEN_VERIFIER.verifyBearerJwt(bearer);
  const resolved = await principalPermissionResolver.resolve(bearer);
  if (!resolved.ok && resolved.reason === 'tenant_suspended') {
    log('warn', 'signaling_bearer_tenant_suspended', {
      tenantId: normalizeTenantId(user.tenantId),
    });
    throw new TenantSuspendedError();
  }
  return user;
}

/** One refusal shape for all three bearer endpoints, so they cannot drift apart. */
function refuseSignalingBearer(res: ExpressResponse, error: unknown): ExpressResponse {
  if (error instanceof TenantSuspendedError) {
    return res.status(403).json({ error: 'tenant suspended', code: 'tenant_suspended' });
  }
  return res.status(401).json({ error: 'token verification failed' });
}

function extractBearer(value: string | string[] | undefined): string | undefined {
  const token = Array.isArray(value) ? value[0] : value;
  if (typeof token !== 'string') return undefined;
  const match = token.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim();
}

type WsAuth = { kind: 'bearer' | 'ticket'; value: string };

function extractWsAuthFromProtocol(
  protocolHeader: string | string[] | undefined,
): WsAuth | undefined {
  const protocolList = Array.isArray(protocolHeader)
    ? protocolHeader
    : protocolHeader
      ? [protocolHeader]
      : [];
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

function extractWsAuth(req: IncomingMessage): WsAuth | undefined {
  const headerToken = extractBearer(req.headers.authorization);
  if (headerToken) return { kind: 'bearer', value: headerToken };
  return extractWsAuthFromProtocol(req.headers['sec-websocket-protocol']);
}

function clampWsTicketTtlMs(ttlMs: number): number {
  if (!Number.isFinite(ttlMs)) return 60000;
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

/**
 * The permission keys this service is willing to carry in a ticket.
 *
 * Least privilege on the wire: a resolved principal may hold fifty permissions,
 * and none but these are anyone's business here or belong in a header that
 * travels as a websocket subprotocol.
 *
 * ADD TO THIS LIST WHEN YOU ADD A CHECK. A check whose permission is not named
 * here refuses everyone, always, and a refusal from a claim that was silently
 * filtered away looks exactly like a correctly denied request -- which is the
 * same trap the unconditional refusal this replaced used to sit in.
 */
const SIGNALING_TICKET_PERMISSIONS: readonly string[] = [CONNECTOR_PEER_READ_PERMISSION];

async function issueSignalingWsTicket(
  user: VerifiedUser,
  bearer: string,
  scope: AlertsTicketScope,
  ttlMs = SIGNALING_WS_TICKET_TTL_MS,
  target?: unknown,
): Promise<{ ticket: string; expiresInMs: number }> {
  const effectiveTtl = clampWsTicketTtlMs(ttlMs);
  const now = Date.now();
  const nowSec = Math.floor(now / 1000);
  const expSec = Math.floor((now + effectiveTtl) / 1000);
  const tenantId = normalizeTenantId(user.tenantId);
  if (!tenantId) {
    throw new Error('tenant_required');
  }
  // The `permissions` claim is resolved here, once, from the api-gateway's
  // /api/iam/me using the caller's own bearer -- which is IAM's answer, since
  // the gateway resolves it through the governed iam.permissions.* commands.
  // `user.roles` is NOT that answer and is never used for it: those are Keycloak
  // realm roles (prod.admin, prod.viewer), and authorising a connector
  // introduction against a name that never means what it says is the defect this
  // claim exists to avoid.
  //
  // A permission source that is unreachable, that rejects the bearer, or that
  // answers something unreadable yields NO permissions and a logged reason, so a
  // connector introduction is refused. It is never an outage for the socket
  // itself: this same ticket carries live video and alerts for every tenant, and
  // refusing to mint it at all would take those down to protect one introduction
  // that would have been refused anyway.
  //
  // The claim's staleness window is this ticket's own lifetime -- 60 s by
  // default, 5 minutes at most (see activePrincipalPermissions). There is no
  // cache beyond it.
  const resolved = await principalPermissionResolver.resolve(bearer);
  if (!resolved.ok) {
    log('warn', 'principal_permissions_unresolved', {
      tenantId,
      scope,
      reason: resolved.reason,
    });
  }
  // THE ONE FAILURE THAT MUST NOT DEGRADE. Everything above deliberately turns an unresolved
  // permission source into an empty permission set and mints the ticket anyway, because this ticket
  // also carries live video and alerts and one refused connector introduction must not black those
  // out. A SUSPENDED customer arriving through the same door inherited that generosity and kept
  // their video. `verifySignalingBearerJwt` already refused them one layer up; this is here so the
  // two cannot drift apart, and because the degradation above is exactly the shape that hid it.
  if (!resolved.ok && resolved.reason === 'tenant_suspended') {
    throw new TenantSuspendedError();
  }
  let permissions = resolved.ok
    ? resolved.permissions.filter((permission) => SIGNALING_TICKET_PERMISSIONS.includes(permission))
    : [];
  const camera =
    target === undefined ? null : await principalPermissionResolver.resolveCamera(bearer, target);
  if (target !== undefined && !camera) throw new Error('camera_access_denied');
  if (camera) permissions = [...new Set([...permissions, CONNECTOR_PEER_READ_PERMISSION])];
  const ticket = await new SignJWT({
    tenantId,
    roles: user.roles,
    permissions,
    scope,
    ...(camera ? { cameraResourceId: camera.resourceId } : {}),
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.sub)
    .setIssuer(SIGNALING_WS_TICKET_ISSUER)
    .setAudience(SIGNALING_WS_TICKET_AUDIENCE)
    .setIssuedAt(nowSec)
    .setExpirationTime(expSec)
    .setJti(uuid())
    .sign(SIGNALING_WS_TICKET_KEY);
  return { ticket, expiresInMs: effectiveTtl };
}

async function verifySignalingWsTicketScope(
  ticket: string,
  expectedScope: AlertsTicketScope,
): Promise<{
  tenantId: string;
  permissions: string[];
  permissionsExpireAtMs: number;
  cameraResourceId?: string;
}> {
  const { payload } = await jwtVerify(ticket, SIGNALING_WS_TICKET_KEY, {
    issuer: SIGNALING_WS_TICKET_ISSUER,
    audience: SIGNALING_WS_TICKET_AUDIENCE,
    algorithms: ['HS256'],
  });
  const scope = typeof payload.scope === 'string' ? payload.scope : '';
  const jti = typeof payload.jti === 'string' ? payload.jti.trim() : '';
  if (scope !== expectedScope) {
    throw new Error('invalid_scope');
  }
  if (
    !jti ||
    !consumeTicketJtiOnce(jti, typeof payload.exp === 'number' ? payload.exp : undefined)
  ) {
    throw new Error('invalid_jti');
  }
  const tenantId =
    typeof payload.tenantId === 'string' && payload.tenantId.trim()
      ? normalizeTenantId(payload.tenantId)
      : '';
  if (!tenantId) {
    throw new Error('tenant_required');
  }
  // A malformed or absent claim reads as "no permissions", never as "check
  // skipped".
  const permissions = Array.isArray(payload.permissions)
    ? payload.permissions.filter(
        (entry): entry is string => typeof entry === 'string' && !!entry.trim(),
      )
    : [];
  // The claim is honoured only as long as the ticket that carried it. A ticket
  // without a readable `exp` yields 0, which activePrincipalPermissions reads as
  // already stale -- so a permission set can never outlive its own ticket.
  const permissionsExpireAtMs =
    typeof payload.exp === 'number' && Number.isFinite(payload.exp)
      ? Math.floor(payload.exp * 1000)
      : 0;
  return {
    tenantId,
    permissions,
    permissionsExpireAtMs,
    cameraResourceId:
      typeof payload.cameraResourceId === 'string' ? payload.cameraResourceId : undefined,
  };
}

function parseCsv(v?: string): string[] {
  return (v || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildIceServers(): IceServer[] {
  const stuns = parseCsv(process.env.ICE_STUNS);
  const turns = parseCsv(process.env.ICE_TURNS);
  const expiresAt = Math.floor(Date.now() / 1000) + 5 * 60;
  const username = TURN_STATIC_AUTH_SECRET
    ? `${expiresAt}:signaling`
    : (process.env.TURN_USER ?? '');
  const credential = TURN_STATIC_AUTH_SECRET
    ? createHmac('sha1', TURN_STATIC_AUTH_SECRET).update(username).digest('base64')
    : (TURN_PASS ?? '');
  const realm = process.env.TURN_REALM;
  const p2pOnly = (process.env.WEBRTC_P2P_ONLY || '').toLowerCase() === 'true';

  const servers: IceServer[] = [];
  if (stuns.length) servers.push({ urls: stuns });
  // When P2P-only is enabled, omit TURN to force host/srflx candidates only
  if (!p2pOnly && turns.length) servers.push({ urls: turns, username, credential, realm });
  return servers;
}

function toRole(value: unknown): Role {
  if (value === 'agent' || value === 'viewer') return value;
  return 'unknown';
}

function getViewerAgentId(viewer?: Participant): string | undefined {
  const meta = viewer?.meta;
  if (!meta) return undefined;
  const candidate = (meta as Record<string, unknown>).agentId;
  return typeof candidate === 'string' && candidate.trim() ? candidate.trim() : undefined;
}

function getIceFromMeta(meta: unknown): unknown[] {
  if (!meta || typeof meta !== 'object') return [];
  const ice = (meta as Record<string, unknown>).ice;
  return Array.isArray(ice) ? ice : [];
}

function send(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState !== ws.OPEN) return;
  ws.send(JSON.stringify(payload));
}

async function cleanupParticipant(participant: Participant) {
  const { tenantId, room, id, role } = participant;
  const roomKey = tenantRoomKey(tenantId, room);
  const members = rooms.get(roomKey);
  if (members) {
    members.delete(id);
    if (members.size === 0) {
      rooms.delete(roomKey);
    } else {
      for (const peer of members.values()) {
        send(peer.ws, {
          type: 'participant-left',
          payload: { room, participant: { id, role } },
        });
      }
    }
  }
  sessions.delete(tenantParticipantKey(tenantId, id));
  sockets.delete(participant.ws);
  try {
    await unregisterPresence(participant);
  } catch {
    // best-effort cleanup; local room state already removed
  }
  try {
    await publishClusterSignal({
      source: INSTANCE_ID,
      type: 'participant-left',
      tenantId,
      room,
      from: id,
      participant: {
        id,
        role,
        room,
        meta: participant.meta ?? {},
      },
    });
  } catch {
    // best-effort cleanup; local room state already removed
  }

  if (role === 'agent') {
    for (const [key, pending] of pendingOffers.entries()) {
      if (pending.tenantId === tenantId && pending.room === room) {
        pendingOffers.delete(key);
        clearTimeout(pending.timer);
        pending.reject(new Error('agent_disconnected'));
      }
    }
  }
}

app.get('/healthz', (_, res) => res.json({ ok: true, time: Date.now() }));

app.get('/signaling/ice', async (req, res) => {
  if (hasTokenInQuery(req.url)) {
    return res.status(400).json({ error: 'query token parameters are not allowed' });
  }
  const bearer = extractBearer(req.headers.authorization);
  if (!bearer) {
    return res.status(401).json({ error: 'authorization required' });
  }
  try {
    await verifySignalingBearerJwt(bearer);
  } catch (error) {
    return refuseSignalingBearer(res, error);
  }
  const iceServers = buildIceServers();
  log('info', 'ice_request', {
    stunCount: iceServers.filter((s) => !s.username).length,
    turnCount: iceServers.filter((s) => s.username).length,
  });
  res.set('Cache-Control', 'no-store').json({ iceServers });
});

app.post('/signaling/ws-ticket', async (req, res) => {
  if (hasTokenInQuery(req.url)) {
    return res.status(400).json({ error: 'query token parameters are not allowed' });
  }
  const bearer = extractBearer(req.headers.authorization);
  if (!bearer) {
    return res.status(401).json({ error: 'authorization required' });
  }

  let user: VerifiedUser;
  try {
    user = await verifySignalingBearerJwt(bearer);
  } catch (error) {
    return refuseSignalingBearer(res, error);
  }

  const scope =
    req.body && req.body.scope === 'alerts' ? ('alerts' as const) : ('signaling-events' as const);
  const ttlMs =
    req.body && typeof req.body.ttlMs === 'number' ? req.body.ttlMs : SIGNALING_WS_TICKET_TTL_MS;
  try {
    const issued = await issueSignalingWsTicket(user, bearer, scope, ttlMs, req.body?.target);
    return res.json({ ticket: issued.ticket, expiresInMs: issued.expiresInMs });
  } catch (error) {
    if (error instanceof TenantSuspendedError) {
      return refuseSignalingBearer(res, error);
    }
    if (error instanceof Error && error.message === 'tenant_required') {
      return res.status(403).json({ error: 'tenant required' });
    }
    if (error instanceof Error && error.message === 'camera_access_denied') {
      return res.status(403).json({ error: 'camera_access_denied' });
    }
    return res.status(500).json({ error: 'ticket_issue_failed' });
  }
});

app.post('/signaling/offer', async (req, res) => {
  if (hasTokenInQuery(req.url)) {
    return res.status(400).json({ error: 'query token parameters are not allowed' });
  }
  const bearer = extractBearer(req.headers.authorization);
  if (!bearer) {
    return res.status(401).json({ error: 'authorization required' });
  }
  let verifiedUser: VerifiedUser;
  try {
    verifiedUser = await verifySignalingBearerJwt(bearer);
  } catch (error) {
    return refuseSignalingBearer(res, error);
  }
  const tenantId = normalizeTenantId(verifiedUser.tenantId);
  if (!tenantId) {
    return res.status(403).json({ error: 'tenant required' });
  }

  const {
    cameraId,
    sdp,
    meta,
    sessionId,
    agentId: reqAgentId,
    resourceId,
    ticket,
    variant,
    route,
    policyRevision,
    tenantId: reqTenantId,
  } = req.body || {};
  if (!cameraId || !sdp) {
    return res.status(400).json({ error: 'cameraId and sdp are required' });
  }
  const requestedTenantId =
    typeof reqTenantId === 'string' && reqTenantId.trim() ? normalizeTenantId(reqTenantId) : '';
  if (requestedTenantId && requestedTenantId !== tenantId) {
    return res.status(403).json({ error: 'tenant mismatch' });
  }
  const target = await principalPermissionResolver.resolveCamera(bearer, {
    agentId: reqAgentId,
    cameraId,
    resourceId,
  });
  if (!target || typeof ticket !== 'string' || ticket.length > 16384) {
    return res.status(403).json({ error: 'camera_access_denied' });
  }

  const policy = viewerDeliveryPolicy;
  if (!['sd', 'hd_source'].includes(variant) || !['p2p', 'turn'].includes(route))
    return res.status(400).json({ error: 'invalid_viewer_route' });
  if (policyRevision !== policy.revision) return res.status(409).json({ error: 'viewer_policy_changed' });
  if (!policy.variants[variant as 'sd' | 'hd_source'].includes(route))
    return res.status(403).json({ error: 'viewer_route_not_allowed' });
  const signalingScope = await principalPermissionResolver.resolveConnectorScope(bearer, { ...target, variant, route });
  if (!signalingScope) return res.status(503).json({ error: 'connector_not_ready' });

  if (MOCK_ANSWER) {
    const answer = {
      type: 'answer' as const,
      sdp: 'v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=VeyVizMock\r\nt=0 0\r\n',
      mock: true,
    };
    res.json({
      answer,
      iceServers: buildIceServers(),
      correlationId: uuid(),
      received: { cameraId, metaLen: JSON.stringify(meta || {}).length },
    });
    log('info', 'offer_received', {
      cameraId,
      mockAnswer: true,
    });
    return;
  }

  const session = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!session) {
    return res.status(400).json({ error: 'sessionId is required once mocks are disabled' });
  }
  // No-WS-agent mode: viewer WS presence is optional. If present, room should match but we don't require it.
  const viewer = sessions.get(tenantParticipantKey(tenantId, session));

  const agentId: string | undefined =
    typeof reqAgentId === 'string' && reqAgentId.trim().length
      ? reqAgentId.trim()
      : getViewerAgentId(viewer);
  if (!agentId) {
    return res.status(400).json({ error: 'agentId required' });
  }

  log('info', 'offer_publish_mqtt', {
    tenantId,
    cameraId,
    agentId,
    viewerId: viewer ? viewer.id : session,
  });

  try {
    const answer = await new Promise<{ sdp: string }>((resolve, reject) => {
      const key = pendingKey(tenantId, cameraId, session);
      const existing = pendingOffers.get(key);
      if (existing) {
        clearTimeout(existing.timer);
        pendingOffers.delete(key);
        existing.reject(new Error('offer_superseded'));
        log('warn', 'offer_superseded', { cameraId, sessionId: session });
      }
      const timer = setTimeout(() => {
        rejectPendingOffer(tenantId, cameraId, session, 'offer_timeout');
      }, OFFER_TIMEOUT_MS);

      pendingOffers.set(key, {
        mqttBinding: { agentId: target.agentId, cameraId: target.cameraId, scope: signalingScope },
        tenantId,
        room: cameraId,
        sessionId: session,
        timer,
        resolve: (payload) => {
          resolve(payload);
        },
        reject: (error) => {
          reject(error);
        },
      });

      publishOffer(
        tenantId,
        agentId,
        cameraId,
        session,
        sdp,
        getIceFromMeta(meta),
        ticket,
        target.resourceId,
        signalingScope,
        { variant, route, policyRevision },
      );
    });

    res.json({ answer: { type: 'answer' as const, sdp: answer.sdp, mock: false } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'offer_failed';
    log('warn', 'offer_failed', { cameraId, message });
    res.status(message === 'offer_timeout' ? 504 : 500).json({ error: message });
  }
});

const server = createServer(app);
app.post('/signaling/peer-session', async (req, res) => {
  const bearer = extractBearer(req.headers.authorization);
  if (!bearer || hasTokenInQuery(req.url))
    return res.status(401).json({ error: 'authorization_required' });
  let user: VerifiedUser;
  try {
    user = await verifySignalingBearerJwt(bearer);
  } catch (error) {
    return refuseSignalingBearer(res, error);
  }
  const { agentId, cameraId, resourceId, sessionId, ticket, action, variant, route, policyRevision } = req.body ?? {};
  if (
    !['renew', 'close'].includes(action) ||
    typeof sessionId !== 'string' ||
    !/^[a-fA-F0-9-]{36}$/.test(sessionId) ||
    typeof ticket !== 'string' ||
    ticket.length > 16384
  )
    return res.status(400).json({ error: 'invalid_request' });
  const target = await principalPermissionResolver.resolveCamera(bearer, {
    agentId,
    cameraId,
    resourceId,
  });
  if (!target) return res.status(403).json({ error: 'camera_access_denied' });
  const policy = viewerDeliveryPolicy;
  if (!['sd', 'hd_source'].includes(variant) || !['p2p', 'turn'].includes(route))
    return res.status(400).json({ error: 'invalid_viewer_route' });
  if (policyRevision !== policy.revision) return res.status(409).json({ error: 'viewer_policy_changed' });
  if (!policy.variants[variant as 'sd' | 'hd_source'].includes(route))
    return res.status(403).json({ error: 'viewer_route_not_allowed' });
  if (!mq.connected) return res.status(503).json({ error: 'connector_control_unavailable' });
  const tenantId = normalizeTenantId(user.tenantId);
  const signalingScope = await principalPermissionResolver.resolveConnectorScope(bearer, { ...target, variant, route });
  if (!signalingScope) return res.status(503).json({ error: 'connector_not_ready' });
  mq.publish(
    connectorOfferTopic(tenantId, { ...target, scope: signalingScope }),
    JSON.stringify({ tenantId, ...target, sessionId, ticket, action, variant, route, policyRevision }),
    { qos: 1, retain: false },
  );
  return res.status(202).json({ accepted: true });
});

const wss = new WebSocketServer({ noServer: true });
const alertsWss = new WebSocketServer({ noServer: true });

function statusText(code: number): string {
  if (code === 400) return 'Bad Request';
  if (code === 401) return 'Unauthorized';
  if (code === 404) return 'Not Found';
  if (code === 500) return 'Internal Server Error';
  return 'Error';
}

function rejectUpgrade(socket: import('stream').Duplex, code: number, reason: string) {
  try {
    socket.write(`HTTP/1.1 ${code} ${statusText(code)}\r\nConnection: close\r\n\r\n`);
  } catch {
    // ignore write failure
  }
  try {
    socket.destroy();
  } catch {
    // ignore destroy failure
  }
  log('warn', 'ws_upgrade_reject', { code, reason });
}

// One gate for every ticket-scoped websocket upgrade: origin, no-token-in-query,
// ticket-kind auth, then the scope check. Adding a new WS route means passing its
// scope here, not copying the checks.
async function validateTicketUpgrade(
  req: IncomingMessage,
  scope: 'signaling-events' | 'alerts',
): Promise<
  | {
      ok: true;
      tenantId: string;
      permissions: string[];
      permissionsExpireAtMs: number;
      cameraResourceId?: string;
    }
  | { ok: false; code: number; reason: string }
> {
  const originValidation = validateWsOriginHeader(req.headers.origin, corsAllowedOrigins);
  if (!originValidation.ok) {
    return originValidation;
  }
  if (hasTokenInQuery(req.url)) {
    return { ok: false, code: 400, reason: 'query_token' };
  }
  const auth = extractWsAuth(req);
  if (!auth) {
    return { ok: false, code: 401, reason: 'missing_auth' };
  }
  if (auth.kind !== 'ticket') {
    return { ok: false, code: 401, reason: 'ticket_required' };
  }
  try {
    const verified = await verifySignalingWsTicketScope(auth.value, scope);
    return {
      ok: true,
      tenantId: verified.tenantId,
      permissions: verified.permissions,
      permissionsExpireAtMs: verified.permissionsExpireAtMs,
      cameraResourceId: verified.cameraResourceId,
    };
  } catch {
    return { ok: false, code: 401, reason: 'invalid_ticket' };
  }
}

function wsPathname(urlValue: string | undefined): string {
  return (urlValue ?? '').split('?')[0] ?? '';
}

server.on('upgrade', (req, socket, head) => {
  const pathname = wsPathname(req.url);

  if (pathname === '/signaling/events') {
    void (async () => {
      const validation = await validateTicketUpgrade(req, 'signaling-events');
      if (!validation.ok) {
        rejectUpgrade(socket, validation.code, `events_${validation.reason}`);
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        (ws as TenantAwareWebSocket).tenantId = validation.tenantId;
        (ws as TenantAwareWebSocket).principalPermissions = validation.permissions;
        (ws as TenantAwareWebSocket).cameraResourceId = validation.cameraResourceId;
        (ws as TenantAwareWebSocket).principalPermissionsExpireAtMs =
          validation.permissionsExpireAtMs;
        // The socket does not outlive the ticket that opened it. It used to: the permission claim
        // expired on schedule and NOTHING closed the connection, so a browser tab left open kept
        // receiving signalling events for as long as the client cared to hold it -- long after an
        // operator had suspended the customer. `permissionsExpireAtMs` is the ticket's own `exp`.
        closeSocketWhenTicketExpires(ws, validation.permissionsExpireAtMs);
        wss.emit('connection', ws, req);
      });
    })().catch(() => {
      rejectUpgrade(socket, 500, 'events_upgrade_error');
    });
    return;
  }

  if (pathname === '/ws/alerts') {
    void (async () => {
      const validation = await validateTicketUpgrade(req, 'alerts');
      if (!validation.ok) {
        log('warn', 'alerts_ws_reject', { reason: validation.reason });
        rejectUpgrade(socket, validation.code, `alerts_${validation.reason}`);
        return;
      }
      alertsWss.handleUpgrade(req, socket, head, (ws) => {
        (ws as TenantAwareWebSocket).tenantId = validation.tenantId;
        // Same bound. This path is not reachable through the public edge today (`/ws/alerts` routes
        // to the api-gateway), but it is the same ticket and the same socket, and an unbounded one
        // here is a hole waiting for a routing change nobody would connect to this file.
        closeSocketWhenTicketExpires(ws, validation.permissionsExpireAtMs);
        alertsWss.emit('connection', ws, req);
      });
    })().catch(() => {
      rejectUpgrade(socket, 500, 'alerts_upgrade_error');
    });
    return;
  }

  rejectUpgrade(socket, 404, `unknown_path_${pathname || 'empty'}`);
});

alertsWss.on('connection', (ws: WebSocket) => {
  log('info', 'alerts_ws_connection', {
    clients: alertsWss.clients.size,
    tenantId: (ws as TenantAwareWebSocket).tenantId ?? 'unknown',
  });
});

function broadcastAlertRealtime(envelope: AlertRealtimeEnvelope) {
  if (!envelope || envelope.kind !== 'alert' || !envelope.payload) {
    return;
  }
  const tenantId =
    typeof envelope.tenantId === 'string' && envelope.tenantId.trim()
      ? normalizeTenantId(envelope.tenantId)
      : '';
  if (!tenantId) {
    log('warn', 'alerts_realtime_missing_tenant', {
      alertId: envelope.payload['id'],
    });
    return;
  }
  const payload = envelope.payload;
  const out = JSON.stringify({
    kind: 'alert',
    id: payload['id'],
    cameraId: payload['cameraId'],
    ts: payload['ts'] ?? Date.now(),
    type: payload['type'],
    category: payload['category'],
    severity: payload['severity'],
    payload: payload['payload'],
    snapshotUrl: payload['snapshotUrl'],
    alertRecordingUrl: payload['alertRecordingUrl'],
    watchlistPersonId: payload['watchlistPersonId'],
    notifications: payload['notifications'],
    cameraName: payload['cameraName'],
    zoneName: payload['zoneName'],
    floorName: payload['floorName'],
  });

  for (const ws of alertsWss.clients) {
    const client = ws as TenantAwareWebSocket;
    if (client.readyState !== client.OPEN) continue;
    if (client.tenantId !== tenantId) continue;
    client.send(out);
  }
}

wss.on('connection', (ws) => {
  log('info', 'ws_connection', { clients: wss.clients.size });
  wsPolicyStates.set(ws, createWsMessagePolicyState());

  ws.on('message', async (buf) => {
    const normalizedMessage =
      typeof buf === 'string'
        ? buf
        : Buffer.isBuffer(buf)
          ? buf
          : Array.isArray(buf)
            ? Buffer.concat(buf.map((item) => Buffer.from(item)))
            : Buffer.from(buf);
    const policyState = wsPolicyStates.get(ws) ?? createWsMessagePolicyState();
    wsPolicyStates.set(ws, policyState);
    const policy = enforceWsMessagePolicy(normalizedMessage, policyState, wsMessagePolicyConfig);
    if (!policy.ok) {
      log('warn', `ws_${policy.reason}`, { message: policy.detail });
      if (policy.reason === 'message_too_large' || policy.reason === 'rate_limited') {
        ws.close(1008, policy.reason);
      }
      return;
    }

    const { type, payload } = policy.envelope;

    switch (type) {
      case EVENTS.JOIN: {
        const tenantId = (ws as TenantAwareWebSocket).tenantId;
        if (!tenantId) {
          send(ws, { type: 'error', payload: { reason: 'tenant_required' } });
          return;
        }
        let room = typeof payload?.room === 'string' ? payload.room.trim() : '';
        if (!room) {
          send(ws, { type: 'error', payload: { reason: 'room_required' } });
          return;
        }
        const requestedId =
          typeof payload?.id === 'string' && payload.id.trim().length ? payload.id.trim() : uuid();
        const role = toRole(payload?.role);
        const meta =
          payload && typeof payload.meta === 'object' && payload.meta !== null
            ? (payload.meta as Record<string, unknown>)
            : undefined;
        const metaTenantId =
          typeof meta?.tenantId === 'string' && meta.tenantId.trim()
            ? normalizeTenantId(meta.tenantId)
            : '';
        if (metaTenantId && metaTenantId !== tenantId) {
          send(ws, { type: 'error', payload: { reason: 'tenant_mismatch' } });
          return;
        }

        // A connector introduction is authorised HERE, before a room exists.
        // Creating the room and then rejecting the offer would disclose whether
        // that camera exists to a principal not allowed to know: the refusal
        // must be indistinguishable from the same refusal for a camera that was
        // never there. Nothing below this point may run on a refusal.
        const carriedPermissions = (ws as TenantAwareWebSocket).principalPermissions ?? [];
        const livePermissions = activePrincipalPermissions({
          permissions: carriedPermissions,
          expiresAtMs: (ws as TenantAwareWebSocket).principalPermissionsExpireAtMs,
        });
        const connectorJoin = resolveConnectorJoin({
          tenantId,
          room,
          peerType: typeof payload?.peerType === 'string' ? payload.peerType : undefined,
          cameraId: typeof payload?.cameraId === 'string' ? payload.cameraId : undefined,
          principalPermissions: livePermissions,
          authorizedResourceId: (ws as TenantAwareWebSocket).cameraResourceId,
        });
        if (connectorJoin.connector) {
          if (!['p2p', 'turn'].every((route) => viewerDeliveryPolicy.variants.sd.includes(route as 'p2p' | 'turn'))) {
            send(ws, { type: 'error', payload: { reason: 'viewer_route_not_allowed' } });
            return;
          }
          // Human bearer tickets cannot impersonate the enrolled connector.
          // Connector media responses arrive over the certificate-bound MQTT channel.
          if (role !== 'viewer') {
            send(ws, { type: 'error', payload: { reason: 'permission_denied' } });
            return;
          }
          if (!connectorJoin.decision.allowed) {
            log('warn', 'connector_join_refused', {
              tenantId,
              reason: connectorJoin.decision.reason,
              // Separates "this operator was never allowed" from "this ticket's
              // permission window has passed, ask for a fresh one". Both refuse
              // the client identically; only the log tells them apart.
              permissionsStale: carriedPermissions.length > 0 && livePermissions.length === 0,
            });
            send(ws, { type: 'error', payload: { reason: connectorJoin.decision.reason } });
            return;
          }
          // Pinned to the room the authority computed, never the one asked for.
          room = connectorJoin.decision.room;
        }

        const roomKey = tenantRoomKey(tenantId, room);
        const members = rooms.get(roomKey) ?? new Map<string, Participant>();
        if (members.has(requestedId)) {
          // drop previous participant with same id
          const previous = members.get(requestedId);
          if (previous) {
            previous.ws.close(4000, 'duplicate_id');
            void cleanupParticipant(previous).catch((error) =>
              log('warn', 'participant_cleanup_failed', {
                room,
                id: requestedId,
                message: error instanceof Error ? error.message : 'cleanup_failed',
              }),
            );
          }
        }

        const participant: Participant = {
          id: requestedId,
          tenantId,
          room,
          role,
          ws,
          meta,
          joinedAt: Date.now(),
          lastHeartbeat: Date.now(),
        };

        members.set(requestedId, participant);
        rooms.set(roomKey, members);
        sockets.set(ws, participant);
        sessions.set(tenantParticipantKey(tenantId, requestedId), participant);

        send(ws, {
          type: 'joined',
          payload: {
            room,
            id: requestedId,
            role,
            participants: await listParticipants(tenantId, room, requestedId),
          },
        });
        try {
          await registerPresence(participant);
          await publishClusterSignal({
            source: INSTANCE_ID,
            type: 'participant-joined',
            tenantId,
            room,
            from: requestedId,
            participant: {
              id: requestedId,
              role,
              room,
              meta: meta ?? {},
            },
          });
        } catch (error) {
          log('warn', 'participant_join_failed', {
            room,
            id: requestedId,
            message: error instanceof Error ? error.message : 'error',
          });
          send(ws, { type: 'error', payload: { reason: 'signaling_unavailable' } });
          await cleanupParticipant(participant);
          return;
        }

        for (const peer of members.values()) {
          if (peer.id === requestedId) continue;
          send(peer.ws, {
            type: 'participant-joined',
            payload: {
              room,
              participant: { id: requestedId, role, meta: meta ?? {} },
            },
          });
        }

        log('info', 'participant_joined', { room, id: requestedId, role });
        break;
      }
      case EVENTS.HEARTBEAT: {
        const participant = sockets.get(ws);
        if (!participant) return;
        participant.lastHeartbeat = Date.now();
        send(ws, { type: 'heartbeat', payload: { ts: participant.lastHeartbeat } });
        try {
          await touchPresence(participant);
        } catch {
          log('warn', 'heartbeat_presence_failed', { id: participant.id });
        }
        break;
      }
      case EVENTS.SIGNAL: {
        const participant = sockets.get(ws);
        if (!participant) return;
        if (participant.room.startsWith('connector:') &&
          !['p2p', 'turn'].every((route) => viewerDeliveryPolicy.variants.sd.includes(route as 'p2p' | 'turn'))) {
          send(ws, { type: 'error', payload: { reason: 'viewer_route_not_allowed' } });
          return;
        }
        participant.lastHeartbeat = Date.now();
        const room = typeof payload?.room === 'string' ? payload.room : participant.room;
        const targetId =
          typeof payload?.targetId === 'string' && payload.targetId.trim()
            ? payload.targetId.trim()
            : undefined;
        const data =
          payload && typeof payload.data === 'object' ? (payload.data as SignalData) : undefined;

        if (!targetId || !data) {
          log('warn', 'signal_invalid', { room, sender: participant.id });
          return;
        }
        const localMembers = rooms.get(tenantRoomKey(participant.tenantId, room));
        if (!localMembers) {
          log('warn', 'signal_no_room', { room, sender: participant.id });
        } else {
          const target = localMembers.get(targetId);
          if (target) {
            send(target.ws, {
              type: EVENTS.SIGNAL,
              payload: {
                room,
                from: participant.id,
                data,
              },
            });
            log('info', 'signal_delivered_local', {
              room,
              sender: participant.id,
              targetId,
            });
          } else {
            try {
              await publishClusterSignal({
                source: INSTANCE_ID,
                tenantId: participant.tenantId,
                type: data.type === 'candidate' ? 'ice' : 'signal',
                room,
                targetId,
                from: participant.id,
                data: {
                  type: data.type,
                  candidate: data.candidate,
                  sdp: data.sdp,
                  correlationId: data.correlationId,
                },
              });
            } catch {
              log('warn', 'signal_cluster_publish_failed', {
                room,
                sender: participant.id,
                targetId,
              });
            }
            log('warn', 'signal_forwarded_cluster', {
              room,
              sender: participant.id,
              targetId,
              kind: data.type,
            });
          }
        }

        // Bridge viewer ICE to MQTT so agents not connected via WS still receive it
        if (participant.role === 'viewer' && data.type === 'candidate') {
          publishIceFromHub(
            participant.tenantId,
            targetId,
            room,
            participant.id,
            data.candidate ?? null,
          );
        }

        if (participant.role === 'agent' && data.type === 'answer' && data.correlationId) {
          if (typeof data.sdp === 'string' && data.sdp.length) {
            const roomHint =
              typeof data.room === 'string' && data.room.trim().length
                ? data.room.trim()
                : undefined;
            resolvePendingOfferBySession(
              participant.tenantId,
              roomHint,
              data.correlationId,
              data.sdp,
            );
          } else {
            const roomHint =
              typeof data.room === 'string' && data.room.trim().length
                ? data.room.trim()
                : undefined;
            rejectPendingOfferBySession(
              participant.tenantId,
              roomHint,
              data.correlationId,
              'invalid_answer',
            );
          }
        }

        if (participant.role === 'agent' && data.type === 'error' && data.correlationId) {
          const roomHint =
            typeof data.room === 'string' && data.room.trim().length ? data.room.trim() : undefined;
          rejectPendingOfferBySession(
            participant.tenantId,
            roomHint,
            data.correlationId,
            'agent_error',
          );
        }
        break;
      }
      default:
        log('warn', 'unknown_ws_event', { type });
        break;
    }
  });

  ws.on('close', () => {
    const participant = sockets.get(ws);
    if (participant) {
      log('info', 'ws_connection_closed', { id: participant.id, room: participant.room });
      void cleanupParticipant(participant).catch((error) =>
        log('warn', 'participant_cleanup_failed', {
          room: participant.room,
          id: participant.id,
          message: error instanceof Error ? error.message : 'cleanup_failed',
        }),
      );
    } else {
      log('info', 'ws_connection_closed', { reason: 'no_participant' });
    }
  });

  ws.on('error', (err) => {
    log('warn', 'ws_connection_error', { message: err?.message ?? 'unknown error' });
  });
});

// ---------- MQTT bridge (agent <-> signaling) ----------
const mqttOpts: IClientOptions = {
  username: MQTT_USERNAME,
  password: MQTT_PASSWORD,
  reconnectPeriod: 1000,
  protocolVersion: 5,
  ...buildMqttTlsOptions(),
};

const mq = mqtt.connect(MQTT_URL, mqttOpts);

const liveControlStore = new RedisLiveControlStore(() => requireRedis('live-control'));
const aiSessionOwner = new AiSessionOwner(() => requireRedis('ai-session-authority'));
app.use(
  '/internal/live-control',
  createAiSessionRouter(aiSessionOwner, SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN, (input) =>
    aiSessionRevocation.reconcileCertificates(input),
  ),
);
const liveControlService = new LiveControlService(
  liveControlStore,
  async ({ tenantId, topic, payload }) => {
    if (!mq.connected) {
      throw new Error('mqtt unavailable');
    }
    await new Promise<void>((resolve, reject) => {
      mq.publish(
        topic,
        JSON.stringify(payload),
        {
          qos: 1,
          retain: false,
          properties: { userProperties: { tenantId } },
        },
        (error) => (error ? reject(error) : resolve()),
      );
    });
  },
  () => Date.now(),
  {
    hdMaxTtlSec: Number(
      process.env.LIVE_HD_LEASE_MAX_TTL_SEC ?? process.env.LIVE_HD_MAX_TTL_SEC ?? 600,
    ),
    sdMaxTtlSec: Number(process.env.LIVE_SD_H264_LEASE_MAX_TTL_SEC ?? 180),
    sdEnabled: process.env.SD_H264_TRANSCODE_ENABLED !== 'false',
  },
);
const mediaReadinessService = new MediaReadinessService();
app.use(
  '/internal/live-control',
  createLiveControlRouter(
    liveControlService,
    SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN,
    mediaReadinessService,
    new PublisherControlService(),
    new LiveProjectionService(mediaReadinessService),
  ),
);

const viewerSessionStore = new RedisViewerSessionStore(() => requireRedis('viewer-authority'));
function parseViewerTenantQuotas(raw: string | undefined) {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).flatMap(([tenantId, value]) => {
        if (
          !/^[A-Za-z0-9._:-]{1,160}$/.test(tenantId) ||
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value)
        ) {
          return [];
        }
        const quota = value as Record<string, unknown>;
        return [
          [
            tenantId,
            {
              ...(quota.human && typeof quota.human === 'object' ? { human: quota.human } : {}),
              ...(quota.machine && typeof quota.machine === 'object'
                ? { machine: quota.machine }
                : {}),
              ...(quota.surfaces && typeof quota.surfaces === 'object'
                ? { surfaces: quota.surfaces }
                : {}),
            },
          ],
        ];
      }),
    );
  } catch {
    return {};
  }
}
const viewerReaderAuthority = new ViewerReaderAuthority(
  viewerSessionStore,
  new MediaMtxReaderControl(),
  {
    perTenantLimit: Number(process.env.LIVE_READER_MAX_PER_TENANT ?? 2_000),
    perSubjectLimit: Number(process.env.LIVE_READER_MAX_PER_SUBJECT ?? 16),
    humanPerTenantLimit: Number(process.env.LIVE_READER_HUMAN_MAX_PER_TENANT ?? 2_000),
    humanPerSubjectLimit: Number(process.env.LIVE_READER_HUMAN_MAX_PER_SUBJECT ?? 16),
    webPerSubjectLimit: Number(process.env.LIVE_READER_WEB_MAX_PER_SUBJECT ?? 16),
    mobilePerSubjectLimit: Number(process.env.LIVE_READER_MOBILE_MAX_PER_SUBJECT ?? 16),
    machinePerTenantLimit: Number(process.env.LIVE_READER_MACHINE_MAX_PER_TENANT ?? 500),
    machinePerSubjectLimit: Number(process.env.LIVE_READER_MACHINE_MAX_PER_SUBJECT ?? 64),
    maxTicketTtlMs: Number(process.env.LIVE_READER_MAX_TICKET_TTL_MS ?? 120_000),
    humanLeaseTtlMs: Number(process.env.LIVE_READER_HUMAN_LEASE_TTL_MS ?? 30_000),
    machineLeaseTtlMs: Number(process.env.LIVE_READER_MACHINE_LEASE_TTL_MS ?? 3_600_000),
    batchSize: Number(process.env.LIVE_READER_EXPIRY_BATCH_SIZE ?? 100),
    concurrency: Number(process.env.LIVE_READER_KICK_CONCURRENCY ?? 8),
    recoveryGraceMs: Number(process.env.LIVE_READER_RECOVERY_GRACE_MS ?? 60_000),
    rolloutObservationMs: Number(process.env.LIVE_READER_ROLLOUT_OBSERVATION_MS ?? 90_000),
    unknownRequiredPasses: Number(process.env.LIVE_READER_UNKNOWN_REQUIRED_PASSES ?? 2),
    tenantQuotaByTenant: parseViewerTenantQuotas(process.env.LIVE_READER_TENANT_QUOTAS_JSON),
  },
);
const viewerSecurityStream = new RedisViewerSecurityEventStream(
  () => requireViewerSecurityRedis(),
  {
    stream: process.env.IAM_LIVE_READER_SECURITY_STREAM?.trim() || 'iam:security-events:v1',
    group:
      process.env.SIGNALING_LIVE_READER_SECURITY_CONSUMER_GROUP?.trim() ||
      'signaling-live-readers-v1',
    consumer: INSTANCE_ID,
  },
);
const aiSessionRevocation = new AiSessionRevocationFanout(
  aiSessionOwner,
  () => requireRedis('ai-revocation-outbox'),
  SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN,
);
const viewerSecurityConsumer = new ViewerSecurityEventConsumer(
  viewerSecurityStream,
  viewerReaderAuthority,
  IAM_LIVE_READER_SECURITY_SIGNING_SECRET,
  { onAppliedEvent: (event) => aiSessionRevocation.apply(event) },
);
const viewerReaderScheduler = new ViewerReaderScheduler(
  viewerReaderAuthority,
  Number(process.env.LIVE_READER_EXPIRY_INTERVAL_MS ?? 250),
  Number(process.env.LIVE_READER_RECOVERY_INTERVAL_MS ?? 5_000),
);
const viewerSecurityScheduler = new ViewerSecurityEventScheduler(
  viewerSecurityConsumer,
  Number(process.env.LIVE_READER_SECURITY_DRAIN_INTERVAL_MS ?? 250),
);
app.use(
  '/internal/live-control',
  createViewerReaderRouter(viewerReaderAuthority, SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN),
);
// Mounted separately from `createLiveControlRouter` only because the viewer
// session store is constructed after it. Same path prefix, same internal token.
app.use(
  '/internal/live-control',
  createSdDemandRouter(
    new SdDemandAggregator(
      viewerSessionStore,
      liveControlStore,
      {
        scard: (key: string) => requireRedis('sd-demand').scard(key),
        get: (key: string) => requireRedis('sd-demand').get(key),
        set: (key: string, value: string, mode: 'NX') =>
          requireRedis('sd-demand').set(key, value, mode),
      },
      {
        fallbackDemandKeyPrefix: process.env.MQTT_BRIDGE_FALLBACK_DEMAND_KEY_PREFIX,
        viewerSessionPageSize: Number(process.env.SD_DEMAND_VIEWER_PAGE_SIZE ?? 500),
        viewerSessionMaxPages: Number(process.env.SD_DEMAND_VIEWER_MAX_PAGES ?? 200),
        storeSettleMs: Number(process.env.SD_DEMAND_STORE_SETTLE_MS ?? 600_000),
      },
    ),
    SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN,
  ),
);
app.use(
  '/internal/live-reader',
  createViewerSecurityDrainRouter(
    viewerSecurityConsumer,
    SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN,
  ),
);

async function startSignalingRuntime() {
  await waitForRedisReady();
  if (viewerSecurityRedis?.status === 'wait') await viewerSecurityRedis.connect();
  if (viewerSecurityRedis?.status !== 'ready') {
    throw new Error('viewer security redis did not become ready');
  }
  await viewerSecurityConsumer.initialize();
  viewerReaderScheduler.start();
  viewerSecurityScheduler.start();
  server.listen(port, host, () => {
    log('info', 'signaling_ready', {
      http: `http://localhost:${port}`,
      paths: ['/signaling/ice', '/signaling/offer', 'WS /signaling/events'],
      liveReaderAuthority: 'ready',
    });
  });
}

async function waitForRedisReady() {
  const deadline = Date.now() + 5_000;
  while (!redisReady() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!redisReady()) throw new Error('signaling redis did not become ready');
}

void startSignalingRuntime().catch((error: unknown) => {
  log('error', 'signaling_viewer_authority_start_failed', {
    message: error instanceof Error ? error.message : 'startup_failed',
  });
  process.exit(1);
});

let stopCameraAnswerSubscription: (() => void) | undefined;
mq.on('connect', () => {
  stopCameraAnswerSubscription?.();
  stopCameraAnswerSubscription = subscribeCameraAnswers(mq);
  log('info', 'mqtt_connected', { broker: MQTT_URL, service: 'signaling' });
  mq.subscribe([
    'tenants/+/agents/+/webrtc/answer',
    'tenants/+/agents/+/webrtc/ice/from-agent',
    OFFER_RESULT_TOPIC,
  ]);
});

mq.on('message', (topic: string, payload: Buffer, _packet: Packet) => {
  if (topic === OFFER_RESULT_TOPIC) {
    try {
      const result = JSON.parse(payload.toString('utf8')) as {
        tenantId?: string;
        cameraId?: string;
        sessionId?: string;
        sdp?: string;
      };
      const cameraId = typeof result.cameraId === 'string' ? result.cameraId.trim() : '';
      const sessionId = typeof result.sessionId === 'string' ? result.sessionId.trim() : '';
      const sdp = typeof result.sdp === 'string' ? result.sdp : '';
      if (!cameraId || !sessionId || !sdp) {
        return;
      }
      const tenantId =
        typeof result.tenantId === 'string' && result.tenantId.trim()
          ? normalizeTenantId(result.tenantId)
          : '';
      if (!tenantId) {
        log('warn', 'offer_result_missing_tenant', { cameraId, sessionId });
        return;
      }
      const resolved = resolvePendingOffer(tenantId, cameraId, sessionId, sdp);
      if (!resolved) {
        void publishOfferResponse(tenantId, cameraId, sessionId, sdp).catch((error: unknown) => {
          log('warn', 'offer_result_routed_cluster_publish_failed', {
            room: cameraId,
            sessionId,
            message: error instanceof Error ? error.message : String(error),
          });
        });
      }
      log('info', 'offer_result_routed', { cameraId, sessionId });
    } catch {
      // ignore parse errors
    }
    return;
  }

  const parsedTopic = parseConnectorTopic(topic);
  if (!parsedTopic) return;
  const { tenantId, agentId, leaf } = parsedTopic;

  try {
    const json = JSON.parse(payload.toString('utf8')) as SignalPayload;
    const cameraId = typeof json.cameraId === 'string' ? json.cameraId : undefined;
    const sessionId = typeof json.sessionId === 'string' ? json.sessionId : undefined;
    if (!cameraId || !sessionId) return;
    if (parsedTopic.cameraId && parsedTopic.cameraId !== cameraId) return;
    if (json.tenantId && json.tenantId !== tenantId) return;
    const mqttBinding: ConnectorMqttBinding = { agentId, cameraId, scope: parsedTopic.scope };

    if (leaf === 'webrtc/answer') {
      if (typeof json.error === 'string' && json.error) {
        if (
          !settleMqttAnswer(
            tenantId,
            cameraId,
            sessionId,
            mqttBinding,
            undefined,
            'connector_offer_refused',
          )
        )
          void publishOfferResponse(
            tenantId,
            cameraId,
            sessionId,
            undefined,
            'connector_offer_refused',
            mqttBinding,
          ).catch(() => log('warn', 'connector_error_routing_failed'));
        return;
      }
      const sdpRaw = typeof json.sdp === 'string' ? json.sdp : '';
      let sdp = String(sdpRaw);
      // Allow agents that send base64-encoded SDP: auto-detect and decode
      if (sdp && !sdp.startsWith('v=')) {
        try {
          const decoded = Buffer.from(sdp, 'base64').toString('utf8');
          if (decoded.startsWith('v=')) sdp = decoded;
        } catch {
          // leave as-is
        }
      }
      const payloadTenantId =
        typeof json.tenantId === 'string' && json.tenantId.trim()
          ? normalizeTenantId(json.tenantId)
          : '';
      if (payloadTenantId && payloadTenantId !== tenantId) {
        log('warn', 'mqtt_answer_tenant_mismatch', {
          topicTenantId: tenantId,
          payloadTenantId,
          agentId,
          cameraId,
          sessionId,
        });
        return;
      }
      const resolved = settleMqttAnswer(tenantId, cameraId, sessionId, mqttBinding, sdp);
      if (!resolved) {
        void publishOfferResponse(tenantId, cameraId, sessionId, sdp, undefined, mqttBinding).catch(
          (error: unknown) => {
            log('warn', 'offer_answer_orphan_cluster_publish_failed', {
              room: cameraId,
              sessionId,
              message: error instanceof Error ? error.message : String(error),
            });
          },
        );
      }
      log('info', resolved ? 'mqtt_answer_matched' : 'mqtt_answer_orphan', {
        cameraId,
        sessionId,
        agentId,
      });
      return;
    }

    if (leaf === 'webrtc/ice/from-agent') {
      const candidate =
        json.candidate && typeof json.candidate === 'object'
          ? (json.candidate as Record<string, unknown>)
          : null;
      const viewer = sessions.get(tenantParticipantKey(tenantId, sessionId));
      if (!viewer) {
        try {
          publishClusterSignal({
            source: INSTANCE_ID,
            type: 'ice',
            tenantId,
            room: cameraId,
            targetId: sessionId,
            from: agentId,
            data: {
              type: 'candidate',
              candidate,
            },
          }).catch(() => {
            log('warn', 'ice_forward_cluster_failed', { room: cameraId, sessionId });
          });
        } catch {
          log('warn', 'ice_forward_cluster_failed', { room: cameraId, sessionId });
        }
        return;
      }
      send(viewer.ws, {
        type: EVENTS.SIGNAL,
        payload: {
          room: cameraId,
          from: agentId,
          data: {
            type: 'candidate',
            candidate,
          },
        },
      });
      return;
    }
  } catch {
    // ignore parse errors
  }
});

if (redisSubscriber) {
  redisSubscriber.on('message', (_channel, message) => {
    const channel = String(_channel);
    if (channel === CLUSTER_SIGNAL_CHANNEL) {
      void handleClusterSignalSafe(message);
    } else if (channel === OFFER_RESPONSE_CHANNEL) {
      void handleOfferResponseSafe(message);
    } else if (channel === ALERTS_EVENT_CHANNEL) {
      try {
        const envelope = JSON.parse(message.toString()) as AlertRealtimeEnvelope;
        broadcastAlertRealtime(envelope);
      } catch {
        // ignore malformed alert payloads
      }
    }
  });
  redisSubscriber.on('error', (err) => {
    log('warn', 'signaling_cluster_subscribe_error', {
      message: err instanceof Error ? err.message : String(err),
    });
  });
  redisSubscriber
    .subscribe(CLUSTER_SIGNAL_CHANNEL)
    .then(() => {
      log('info', 'signaling_cluster_subscribed', { channel: CLUSTER_SIGNAL_CHANNEL });
    })
    .catch((err: unknown) => {
      log('warn', 'signaling_cluster_subscribe_failed', {
        message: err instanceof Error ? err.message : String(err),
      });
    });
  redisSubscriber
    .subscribe(OFFER_RESPONSE_CHANNEL)
    .then(() => {
      log('info', 'signaling_offer_response_subscribed', {
        channel: OFFER_RESPONSE_CHANNEL,
      });
    })
    .catch((err: unknown) => {
      log('warn', 'signaling_offer_response_subscribe_failed', {
        message: err instanceof Error ? err.message : String(err),
      });
    });
  redisSubscriber
    .subscribe(ALERTS_EVENT_CHANNEL)
    .then(() => {
      log('info', 'signaling_alerts_realtime_subscribed', {
        channel: ALERTS_EVENT_CHANNEL,
      });
    })
    .catch((err: unknown) => {
      log('warn', 'signaling_alerts_realtime_subscribe_failed', {
        message: err instanceof Error ? err.message : String(err),
      });
    });
}

async function handleClusterSignalSafe(message: string | Buffer) {
  try {
    const payload = JSON.parse(message.toString()) as ClusterSignalPayload;
    await handleClusterSignal(payload);
  } catch {
    // ignore malformed cluster messages
  }
}

async function handleOfferResponseSafe(message: string | Buffer) {
  try {
    const payload = JSON.parse(message.toString()) as OfferResponsePayload;
    if (payload.type === 'offer-response') {
      handleOfferResponse(payload);
    }
  } catch {
    // ignore malformed offer responses
  }
}

function publishOffer(
  tenantId: string,
  agentId: string,
  cameraId: string,
  sessionId: string,
  sdp: string,
  ice?: unknown[],
  ticket?: string,
  resourceId?: string,
  scope: ConnectorSignalingScope = 'agent',
  admission?: { variant: 'sd' | 'hd_source'; route: 'p2p' | 'turn'; policyRevision: number },
) {
  const topic = connectorOfferTopic(tenantId, { agentId, cameraId, scope });
  const payload = JSON.stringify({
    tenantId,
    cameraId,
    sessionId,
    resourceId,
    ticket,
    sdp,
    ice: ice || [],
    ...admission,
  });
  mq.publish(topic, payload, { qos: 1, retain: false });
}

function publishIceFromHub(
  tenantId: string,
  agentId: string,
  cameraId: string,
  sessionId: string,
  candidate: unknown,
) {
  const topic = agentWebrtcTopic(tenantId, agentId, 'ice/from-hub');
  const payload = JSON.stringify({ tenantId, cameraId, sessionId, candidate });
  mq.publish(topic, payload, { qos: 1, retain: false });
}

let signalingShutdownStarted = false;
async function shutdownSignalingRuntime(signal: 'SIGINT' | 'SIGTERM') {
  if (signalingShutdownStarted) return;
  signalingShutdownStarted = true;
  stopCameraAnswerSubscription?.();
  viewerSecurityScheduler.stop();
  viewerReaderScheduler.stop();
  if (server.listening) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await new Promise<void>((resolve) => mq.end(false, {}, () => resolve()));
  await Promise.all(
    [redisSubscriber, viewerSecurityRedis, redisClient].map(async (client) => {
      if (!client) return;
      try {
        if (client.status === 'ready' || client.status === 'connecting') await client.quit();
        else client.disconnect(false);
      } catch {
        client.disconnect(false);
      }
    }),
  );
  log('info', 'signaling_shutdown_complete', { signal });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void shutdownSignalingRuntime(signal)
      .then(() => {
        process.exitCode = 0;
      })
      .catch(() => {
        process.exitCode = 1;
      });
  });
}
