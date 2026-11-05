import { REDIS_PUBLISHER_ALLOWED_STREAMS, REDIS_PUBLISHER_DEFAULT_COMMANDS } from '@veyviz/shared';

export type RedisPublisherStatus = 'active' | 'revoked' | string;

export type RedisPublisherSummary = {
  measurementServiceClientId?:string;
  tenantId?: string;
  publisherId: string;
  displayName: string;
  vendor?: string;
  owner?: string;
  contactEmail?: string;
  environment?: string;
  status: RedisPublisherStatus;
  username: string;
  allowedStreams: string[];
  allowedCommands: string[];
  redisDb: number;
  expiresAt?: string;
  createdAt?: string;
  createdBy?: string;
  updatedAt?: string;
  updatedBy?: string;
  revokedAt?: string;
  revokedBy?: string;
  lastRotatedAt?: string;
  lastRotatedBy?: string;
};

export type RedisPublisherCreateInput = {
  measurementServiceClientId?:string;
  publisherId: string;
  displayName: string;
  vendor?: string;
  owner?: string;
  contactEmail?: string;
  environment?: string;
  allowedStreams: string[];
  redisDb?: number;
  expiresAt?: string;
};

export type RedisPublisherCreateResult = {
  publisher: RedisPublisherSummary;
  oneTimePassword?: string;
};

export type RedisPublisherRotateResult = RedisPublisherCreateResult;

export type RedisPublisherHandoff = {
  tenantId?: string;
  publisherId: string;
  username: string;
  redisHost: string;
  redisPort: number;
  redisDb: number;
  allowedStreams: string[];
  tlsRequired: boolean;
  caCertificateRecommended: boolean;
  /** v2 keys carry the publisher username; absent or v1 is the old tenant-only key shape. */
  keySchema?: 'v1' | 'v2';
  redisUrlExample?: string;
  runtimeStatus?: RedisPublisherRuntimeStatus;
};

export type RedisPublisherRuntimeState =
  | 'ready'
  | 'registered_inactive'
  | 'pending'
  | 'revoked'
  | 'expired'
  | 'failed'
  | string;

export type RedisPublisherRuntimeStatus = {
  tenantId?: string;
  publisherId: string;
  username: string;
  state: RedisPublisherRuntimeState;
  reasonCode: string;
  dataPlaneEnabled: boolean;
  gatewayReachable: boolean;
  aclStatus: string;
  allowedStreams: string[];
  gatewayHost?: string;
  gatewayPort?: number;
  lastAclRevision?: string;
  lastAcceptedEventAt?: string;
  lastRejectedEventAt?: string;
  deadLetterCount?: number;
};

export type RedisPublisherCanaryResult = {
  tenantId?: string;
  publisherId: string;
  status: 'passed' | 'blocked' | 'failed' | string;
  reasonCode: string;
  customerVisibleWrite: boolean;
  checkedAt?: string;
};

export type RedisAclFragmentResult = {
  aclFragment: string;
  users: Array<{
    publisherId?: string;
    username: string;
    allowedStreams: string[];
    allowedCommands: string[];
  }>;
};

export type RedisPublisherCaCertificate = {
  filename: string;
  pem: string;
  sha256Hex?: string;
};

type RecordLike = Record<string, unknown>;

export const REDIS_ALLOWED_STREAM_OPTIONS = REDIS_PUBLISHER_ALLOWED_STREAMS.map((value) => ({
  value,
  label: formatRedisStreamLabel(value),
  description: redisStreamDescription(value),
}));

const DEFAULT_REDIS_CA_CERT_FILENAME = 'veyviz-redis-ca.crt';

function asObject(value: unknown): RecordLike | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordLike) : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asBoolean(value: unknown, fallback = false): boolean {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0') return false;
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function unwrapRecord(value: unknown): RecordLike | null {
  const obj = asObject(value);
  if (!obj) return null;

  for (const key of ['data', 'item', 'publisher', 'result']) {
    const nested = asObject(obj[key]);
    if (nested) return nested;
  }

  return obj;
}

function unwrapArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const obj = asObject(value);
  if (!obj) return [];

  for (const key of ['data', 'items', 'publishers', 'rows', 'results']) {
    const nested = obj[key];
    if (Array.isArray(nested)) return nested;
  }
  return [];
}

function normalizeStringArray(value: unknown): string[] {
  const array = Array.isArray(value) ? value : unwrapArray(value);
  return Array.from(
    new Set(
      array
        .map((entry) => {
          if (typeof entry === 'string') return entry.trim();
          if (typeof entry === 'number') return String(entry);
          const obj = asObject(entry);
          return obj
            ? asString(obj.value) || asString(obj.key) || asString(obj.id) || asString(obj.name)
            : '';
        })
        .filter(Boolean),
    ),
  );
}

function normalizeCommands(value: unknown): string[] {
  const commands = normalizeStringArray(value);
  return commands.length ? commands : [...REDIS_PUBLISHER_DEFAULT_COMMANDS];
}

function stripSensitiveKeys<T extends RecordLike>(obj: T): RecordLike {
  const copy: RecordLike = { ...obj };
  delete copy.password;
  delete copy.oneTimePassword;
  delete copy.passwordSha256Hex;
  delete copy.passwordHash;
  delete copy.redisPassword;
  return copy;
}

export function normalizeRedisPublisherCollection(value: unknown): RedisPublisherSummary[] {
  return unwrapArray(value)
    .map(normalizeRedisPublisherDetail)
    .filter((entry): entry is RedisPublisherSummary => Boolean(entry));
}

export function normalizeRedisPublisherDetail(value: unknown): RedisPublisherSummary | null {
  const raw = unwrapRecord(value);
  if (!raw) return null;
  const obj = stripSensitiveKeys(raw);
  const publisherId = asString(obj.publisherId);
  const username = asString(obj.username);
  if (!publisherId || !username) return null;

  return {
    tenantId: asString(obj.tenantId) || undefined,
    publisherId,
    displayName: asString(obj.displayName) || publisherId,
    ...(asString(obj.measurementServiceClientId)?{measurementServiceClientId:asString(obj.measurementServiceClientId)}:{}),
    vendor: asString(obj.vendor) || undefined,
    owner: asString(obj.owner) || undefined,
    contactEmail: asString(obj.contactEmail) || undefined,
    environment: asString(obj.environment) || undefined,
    status: asString(obj.status) || 'active',
    username,
    allowedStreams: normalizeStringArray(obj.allowedStreams),
    allowedCommands: normalizeCommands(obj.allowedCommands),
    redisDb: asNumber(obj.redisDb, 0),
    expiresAt: asString(obj.expiresAt) || undefined,
    createdAt: asString(obj.createdAt) || undefined,
    createdBy: asString(obj.createdBy) || undefined,
    updatedAt: asString(obj.updatedAt) || undefined,
    updatedBy: asString(obj.updatedBy) || undefined,
    revokedAt: asString(obj.revokedAt) || undefined,
    revokedBy: asString(obj.revokedBy) || undefined,
    lastRotatedAt: asString(obj.lastRotatedAt) || undefined,
    lastRotatedBy: asString(obj.lastRotatedBy) || undefined,
  };
}

export function normalizeRedisPublisherCreateResult(
  value: unknown,
): RedisPublisherCreateResult | null {
  const wrapper = unwrapRecord(value);
  if (!wrapper) return null;
  const publisher = normalizeRedisPublisherDetail(wrapper.publisher ?? wrapper.data ?? value);
  if (!publisher) return null;
  return {
    publisher,
    oneTimePassword: asString(wrapper.oneTimePassword) || undefined,
  };
}

export function normalizeRedisPublisherRotateResult(
  value: unknown,
): RedisPublisherRotateResult | null {
  return normalizeRedisPublisherCreateResult(value);
}

export function normalizeRedisPublisherHandoff(value: unknown): RedisPublisherHandoff | null {
  const raw = unwrapRecord(value);
  if (!raw) return null;
  const obj = stripSensitiveKeys(raw);
  const publisherId = asString(obj.publisherId);
  const username = asString(obj.username);
  if (!publisherId || !username) return null;
  // Only an absent field means v1. Coercing an unrecognised value to v1 would print the vendor
  // a v1 stream key their own v2 ACL denies, and tell them to keep sending the payload
  // publisher_username the bridge no longer trusts. Refuse the handoff instead: the caller
  // surfaces the failure, so nobody hands out instructions built from a guess.
  const keySchema = obj.keySchema === undefined ? 'v1' : asString(obj.keySchema);
  if (keySchema !== 'v1' && keySchema !== 'v2') return null;

  return {
    tenantId: asString(obj.tenantId) || undefined,
    publisherId,
    username,
    redisHost: asString(obj.redisHost) || 'redis.example.test',
    redisPort: asNumber(obj.redisPort, 16379),
    redisDb: asNumber(obj.redisDb, 0),
    allowedStreams: normalizeStringArray(obj.allowedStreams),
    tlsRequired: asBoolean(obj.tlsRequired, true),
    caCertificateRecommended: asBoolean(obj.caCertificateRecommended, true),
    keySchema,
    redisUrlExample: sanitizeRedisUrlExample(asString(obj.redisUrlExample), username),
    runtimeStatus: normalizeRedisPublisherRuntimeStatus(obj.runtimeStatus) ?? undefined,
  };
}

export function normalizeRedisPublisherRuntimeStatus(
  value: unknown,
): RedisPublisherRuntimeStatus | null {
  const raw = unwrapRecord(value);
  if (!raw) return null;
  const publisherId = asString(raw.publisherId);
  const username = asString(raw.username);
  if (!publisherId || !username) return null;
  return {
    tenantId: asString(raw.tenantId) || undefined,
    publisherId,
    username,
    state: asString(raw.state) || 'registered_inactive',
    reasonCode: asString(raw.reasonCode) || 'redis_publisher_status_unknown',
    dataPlaneEnabled: asBoolean(raw.dataPlaneEnabled, false),
    gatewayReachable: asBoolean(raw.gatewayReachable, false),
    aclStatus: asString(raw.aclStatus) || 'not_applicable',
    allowedStreams: normalizeStringArray(raw.allowedStreams),
    gatewayHost: asString(raw.gatewayHost) || undefined,
    gatewayPort: raw.gatewayPort === undefined ? undefined : asNumber(raw.gatewayPort, 0),
    lastAclRevision: asString(raw.lastAclRevision) || undefined,
    lastAcceptedEventAt: asString(raw.lastAcceptedEventAt) || undefined,
    lastRejectedEventAt: asString(raw.lastRejectedEventAt) || undefined,
    deadLetterCount:
      raw.deadLetterCount === undefined ? undefined : asNumber(raw.deadLetterCount, 0),
  };
}

export function normalizeRedisPublisherRuntimeStatusCollection(
  value: unknown,
): RedisPublisherRuntimeStatus[] {
  return unwrapArray(value)
    .map(normalizeRedisPublisherRuntimeStatus)
    .filter((entry): entry is RedisPublisherRuntimeStatus => Boolean(entry));
}

export function normalizeRedisPublisherCanaryResult(
  value: unknown,
): RedisPublisherCanaryResult | null {
  const raw = unwrapRecord(value);
  if (!raw) return null;
  const publisherId = asString(raw.publisherId);
  if (!publisherId) return null;
  return {
    tenantId: asString(raw.tenantId) || undefined,
    publisherId,
    status: asString(raw.status) || 'failed',
    reasonCode: asString(raw.reasonCode) || 'redis_publisher_canary_unknown',
    customerVisibleWrite: asBoolean(raw.customerVisibleWrite, false),
    checkedAt: asString(raw.checkedAt) || undefined,
  };
}

export function normalizeAclFragment(value: unknown): RedisAclFragmentResult | null {
  const obj = unwrapRecord(value);
  if (!obj) return null;
  return {
    aclFragment: asString(obj.aclFragment),
    users: unwrapArray(obj.users).map((entry) => {
      const user = asObject(entry) ?? {};
      return {
        publisherId: asString(user.publisherId) || undefined,
        username: asString(user.username),
        allowedStreams: normalizeStringArray(user.allowedStreams),
        allowedCommands: normalizeCommands(user.allowedCommands),
      };
    }),
  };
}

export function normalizeRedisPublisherCaCertificate(
  value: unknown,
): RedisPublisherCaCertificate | null {
  const raw = unwrapRecord(value);
  if (!raw) return null;
  const pem = asString(raw.pem);
  if (!pem.includes('-----BEGIN CERTIFICATE-----') || /PRIVATE KEY/i.test(pem)) {
    return null;
  }
  const filename = asString(raw.filename) || DEFAULT_REDIS_CA_CERT_FILENAME;
  return {
    filename: /^[a-zA-Z0-9._-]+$/.test(filename) ? filename : DEFAULT_REDIS_CA_CERT_FILENAME,
    pem: `${pem.trim()}\n`,
    sha256Hex: asString(raw.sha256Hex) || undefined,
  };
}

export function hasOneTimePassword(
  value: RedisPublisherCreateResult | RedisPublisherRotateResult | null | undefined,
): boolean {
  return Boolean(value?.oneTimePassword?.trim());
}

export function parseRedisPublisherRedisDb(value: string): number | null {
  const normalized = value.trim();
  if (!normalized) return 0;
  if (!/^\d+$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export function isRedisPublisherV1RedisDbSupported(redisDb: number): boolean {
  return redisDb === 0;
}

export function formatRedisPublisherStatus(status?: string | null): string {
  const normalized = status?.trim().toLowerCase();
  if (normalized === 'active') return 'Active';
  if (normalized === 'revoked') return 'Revoked';
  return normalized ? normalized.replace(/_/g, ' ') : 'Unknown';
}

export function formatRedisStreamLabel(stream: string): string {
  switch (stream) {
    case 'img:stream':
      return 'Image stream';
    case 'analytics:perimeter':
      return 'Perimeter analytics';
    case 'analytics:footfall':
      return 'Footfall analytics';
    case 'analytics:lnpr':
      return 'LNPR analytics';
    case 'analytics:stream':
      return 'General analytics stream';
    default:
      return stream;
  }
}

function redisStreamDescription(stream: string): string {
  switch (stream) {
    case 'img:stream':
      return 'Frame and image metadata from approved publishers.';
    case 'analytics:perimeter':
      return 'Perimeter detection events.';
    case 'analytics:footfall':
      return 'Footfall counting events.';
    case 'analytics:lnpr':
      return 'License plate recognition events.';
    case 'analytics:stream':
      return 'General analytics events.';
    default:
      return 'Approved Redis stream.';
  }
}

function sanitizeRedisUrlExample(value: string, username: string): string | undefined {
  if (!value) return undefined;
  return value.replace(/:\/\/([^:]+):([^@]+)@/, (_match, user) => {
    const safeUser = user || encodeURIComponent(username);
    return `://${safeUser}:<shown-once-password>@`;
  });
}

export function buildRedisPublisherHandoffText(handoff: RedisPublisherHandoff): string {
  const redissUrl =
    handoff.redisUrlExample ??
    `rediss://${encodeURIComponent(handoff.username)}:<shown-once-password>@${handoff.redisHost}:${handoff.redisPort}/${handoff.redisDb}`;
  const tenantId = handoff.tenantId?.trim();
  // v2 publishers may only write under their own username prefix; showing the v1 key would
  // hand the vendor a key their own Redis ACL denies.
  const toStreamKey = (stream: string) =>
    handoff.keySchema === 'v2'
      ? `tenant:${tenantId}:publisher:${handoff.username}:${stream}`
      : `tenant:${tenantId}:${stream}`;
  const allowedStreams = handoff.allowedStreams
    .map((stream) => (tenantId ? toStreamKey(stream) : stream))
    .join(', ');
  const exampleStream = tenantId
    ? toStreamKey(handoff.allowedStreams[0] ?? '<allowed-stream>')
    : '<tenant-scoped-stream>';
  return [
    'Veyviz Redis external publisher handoff',
    '',
    `Publisher ID: ${handoff.publisherId}`,
    `Username: ${handoff.username}`,
    `Redis host: ${handoff.redisHost}`,
    `Redis port: ${handoff.redisPort}`,
    `Redis DB: ${handoff.redisDb}`,
    `TLS required: ${handoff.tlsRequired ? 'yes' : 'no'}`,
    `CA verification recommended: ${handoff.caCertificateRecommended ? 'yes' : 'no'}`,
    `Redis CA certificate file: ${DEFAULT_REDIS_CA_CERT_FILENAME}`,
    `Allowed tenant-scoped streams: ${allowedStreams || 'none returned'}`,
    `Redis URL: ${redissUrl}`,
    '',
    'Write only to tenant-scoped Redis streams returned in this handoff.',
    'Do not write to raw shared streams such as analytics:lnpr or img:stream.',
    handoff.keySchema === 'v2'
      ? 'Veyviz maps the stream entry back to the registered publisher from the stream key prefix. A publisher_username field in the payload is ignored.'
      : `Every XADD must include publisher_username="${handoff.username}" so Veyviz can map the stream entry back to the registered publisher.`,
    `Example XADD stream: ${exampleStream}`,
    '',
    'Use the Redis CA certificate downloaded from the Veyviz Redis publisher screen.',
    'Do not use service-client-ca.pem for Redis. Service-client certificates are for /ingest-api, not Redis.',
    '',
    'Python example:',
    'import ssl',
    'import redis',
    '',
    'r = redis.Redis(',
    `    host="${handoff.redisHost}",`,
    `    port=${handoff.redisPort},`,
    `    db=${handoff.redisDb},`,
    `    username="${handoff.username}",`,
    '    password="PASTE_ONE_TIME_PASSWORD",',
    '    ssl=True,',
    '    ssl_cert_reqs=ssl.CERT_REQUIRED,',
    '    ssl_ca_certs="./veyviz-redis-ca.crt",',
    '    decode_responses=True,',
    ')',
    'print(r.ping())',
    handoff.keySchema === 'v2'
      ? `r.xadd("${exampleStream}", {"meta": "{...json payload...}"})`
      : `r.xadd("${exampleStream}", {"publisher_username": "${handoff.username}", "meta": "{...json payload...}"})`,
  ].join('\n');
}
