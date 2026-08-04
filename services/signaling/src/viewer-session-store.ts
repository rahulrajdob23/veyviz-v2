import type Redis from 'ioredis';
import type {
  ViewerCapacityLimits,
  ViewerSecurityEvent,
  ViewerSessionRecord,
  ViewerSessionSelector,
  ViewerSessionStore,
} from './viewer-session-types.js';

class ViewerAuthorityError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const PREFIX = 'live:viewer-session:v1';

const REGISTER_SCRIPT = `
local existingGrant = redis.call('GET', KEYS[2])
if existingGrant and existingGrant ~= ARGV[1] then return 'grant_replayed' end
local existingRaw = redis.call('GET', KEYS[1])
if existingRaw then
  local ok, existing = pcall(cjson.decode, existingRaw)
  if not ok then return 'session_conflict' end
  if existing.state == 'active' and existing.tenantId == ARGV[2] and
     existing.grantJtiHash == ARGV[3] and
     existing.path == ARGV[4] and existing.subjectHash == ARGV[5] then
    return 'idempotent'
  end
  if existingGrant then return 'grant_replayed' end
  return 'session_conflict'
end
if existingGrant then return 'grant_replayed' end
if redis.call('SCARD', KEYS[10]) >= tonumber(ARGV[10]) then return ARGV[13] end
if redis.call('SCARD', KEYS[11]) >= tonumber(ARGV[11]) then return ARGV[14] end
if redis.call('SCARD', KEYS[12]) >= tonumber(ARGV[12]) then return ARGV[15] end
redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[9])
redis.call('SET', KEYS[1], ARGV[6], 'PX', ARGV[9])
redis.call('ZADD', KEYS[3], ARGV[7], ARGV[1])
for i = 4, #KEYS do
  if KEYS[i] ~= '' then
    redis.call('SADD', KEYS[i], ARGV[1])
    local ttl = redis.call('PTTL', KEYS[i])
    local requested = tonumber(ARGV[9])
    if ttl < 0 or ttl < requested then
      redis.call('PEXPIRE', KEYS[i], requested)
    end
  end
end
return 'created'
`;

const RENEW_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return nil end
local ok, record = pcall(cjson.decode, raw)
if not ok or record.tenantId ~= ARGV[1] or record.subjectHash ~= ARGV[2] then return nil end
if record.state ~= 'active' then return nil end
record.expiresAt = tonumber(ARGV[3])
record.updatedAt = tonumber(ARGV[4])
record.renewedAt = tonumber(ARGV[4])
record.renewalCount = tonumber(record.renewalCount or 0) + 1
local encoded = cjson.encode(record)
redis.call('SET', KEYS[1], encoded, 'PX', ARGV[5])
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[6])
for i = 3, #KEYS do
  if KEYS[i] ~= '' then
    local ttl = redis.call('PTTL', KEYS[i])
    local requested = tonumber(ARGV[5])
    if ttl < 0 or ttl < requested then
      redis.call('PEXPIRE', KEYS[i], requested)
    end
  end
end
return encoded
`;
const MARK_PENDING_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return nil end
local ok, record = pcall(cjson.decode, raw)
if not ok or record.tenantId ~= ARGV[1] then return nil end
if record.state == 'terminated' then return raw end
record.state = 'termination_pending'
record.terminationReason = ARGV[2]
record.updatedAt = tonumber(ARGV[3])
local encoded = cjson.encode(record)
redis.call('SET', KEYS[1], encoded, 'KEEPTTL')
redis.call('ZADD', KEYS[2], ARGV[3], ARGV[4])
return encoded
`;

const MARK_TERMINATED_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if not raw then return 0 end
local ok, record = pcall(cjson.decode, raw)
if not ok or record.tenantId ~= ARGV[1] then return 0 end
record.state = 'terminated'
record.terminationReason = ARGV[2]
record.terminatedAt = tonumber(ARGV[3])
record.updatedAt = tonumber(ARGV[3])
redis.call('SET', KEYS[1], cjson.encode(record), 'PX', ARGV[4])
redis.call('ZREM', KEYS[2], ARGV[5])
redis.call('ZREM', KEYS[3], ARGV[5])
for i = 4, #KEYS do
  if KEYS[i] ~= '' then redis.call('SREM', KEYS[i], ARGV[5]) end
end
return 1
`;

const RELEASE_LOCK_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
return 0
`;

const CLAIM_EVENT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 'duplicate' end
local version = tonumber(ARGV[1])
if version and version > 0 then
  local current = tonumber(redis.call('GET', KEYS[2]) or '0')
  if version < current then
    redis.call('SET', KEYS[1], 'stale', 'PX', ARGV[2])
    return 'stale'
  end
  if version > current then redis.call('SET', KEYS[2], version, 'PX', ARGV[2]) end
end
redis.call('SET', KEYS[1], 'claimed', 'PX', ARGV[2])
return 'claimed'
`;

export class RedisViewerSessionStore implements ViewerSessionStore {
  private readonly redisProvider: () => Redis;

  constructor(redisProvider: () => Redis) {
    this.redisProvider = redisProvider;
  }

  async register(record: ViewerSessionRecord, limits: ViewerCapacityLimits) {
    const retentionMs = Math.max(1_000, record.expiresAt - Date.now() + limits.tombstoneTtlMs);
    const leaseClass = leaseClassOf(record);
    const legacy = limits as ViewerCapacityLimits & { perTenant?: number; perSubject?: number };
    const classCapacity = limits[leaseClass] ?? {
      perTenant: legacy.perTenant ?? 2_000,
      perSubject: legacy.perSubject ?? 16,
    };
    const surfaceCapacity = limits.surfaces?.[surfaceOf(record)]?.perSubject;
    const capacity = {
      perTenant: classCapacity.perTenant,
      perSubject: classCapacity.perSubject,
      perSurfaceSubject: Math.max(
        1,
        Math.min(
          surfaceCapacity ?? classCapacity.perSubject,
          record.readerQuota ?? Number.MAX_SAFE_INTEGER,
        ),
      ),
    };
    const result = String(
      await this.redisProvider().eval(
        REGISTER_SCRIPT,
        12,
        sessionKey(record.mediaSessionId),
        grantKey(record.grantJtiHash),
        expiryKey(),
        tenantKey(record.tenantId),
        subjectKey(record.tenantId, record.subjectHash),
        record.sidHash ? sidKey(record.tenantId, record.sidHash) : '',
        record.jtiHash ? jtiKey(record.tenantId, record.jtiHash) : '',
        cameraKey(record.tenantId, record.agentId, record.cameraId),
        activeKey(),
        classTenantKey(record.tenantId, leaseClass),
        classSubjectKey(record.tenantId, record.subjectHash, leaseClass),
        surfaceSubjectKey(record.tenantId, record.subjectHash, surfaceOf(record)),
        record.mediaSessionId,
        record.tenantId,
        record.grantJtiHash,
        record.path,
        record.subjectHash,
        JSON.stringify(record),
        String(record.expiresAt),
        String(record.createdAt),
        String(retentionMs),
        String(capacity.perTenant),
        String(capacity.perSubject),
        String(capacity.perSurfaceSubject),
        `viewer_${leaseClass}_tenant_capacity`,
        `viewer_${leaseClass}_subject_capacity`,
        `viewer_${surfaceOf(record)}_subject_capacity`,
      ),
    );
    if (result === 'created' || result === 'idempotent') return result;
    if (result === 'grant_replayed') {
      throw new ViewerAuthorityError(
        409,
        'viewer grant was already claimed',
        'viewer_grant_replayed',
      );
    }
    if (result.startsWith('viewer_') && result.endsWith('_capacity')) {
      throw new ViewerAuthorityError(429, 'active viewer capacity reached', result);
    }
    throw new ViewerAuthorityError(
      409,
      'viewer session conflicts with an existing claim',
      'viewer_session_conflict',
    );
  }

  async get(mediaSessionId: string) {
    return parseRecord(await this.redisProvider().get(sessionKey(mediaSessionId)));
  }

  async renew(
    mediaSessionId: string,
    tenantId: string,
    subjectHash: string,
    expiresAt: number,
    nowMs: number,
    tombstoneTtlMs: number,
  ) {
    const current = await this.get(mediaSessionId);
    if (!current) return null;
    const retentionMs = Math.max(1_000, expiresAt - nowMs + tombstoneTtlMs);
    const raw = await this.redisProvider().eval(
      RENEW_SCRIPT,
      11,
      sessionKey(mediaSessionId),
      expiryKey(),
      tenantKey(current.tenantId),
      subjectKey(current.tenantId, current.subjectHash),
      current.sidHash ? sidKey(current.tenantId, current.sidHash) : '',
      current.jtiHash ? jtiKey(current.tenantId, current.jtiHash) : '',
      cameraKey(current.tenantId, current.agentId, current.cameraId),
      activeKey(),
      classTenantKey(current.tenantId, leaseClassOf(current)),
      classSubjectKey(current.tenantId, current.subjectHash, leaseClassOf(current)),
      surfaceSubjectKey(current.tenantId, current.subjectHash, surfaceOf(current)),
      tenantId,
      subjectHash,
      String(expiresAt),
      String(nowMs),
      String(retentionMs),
      mediaSessionId,
    );
    return parseRecord(typeof raw === 'string' ? raw : null);
  }
  async listActive(limit: number) {
    const ids = (await this.redisProvider().smembers(activeKey())).slice(
      0,
      bounded(limit, 1, 10_000),
    );
    if (!ids.length) return [];
    const values = await this.redisProvider().mget(ids.map(sessionKey));
    const records = values
      .map(parseRecord)
      .filter((value): value is ViewerSessionRecord => Boolean(value))
      .filter((record) => record.state !== 'terminated');
    await this.backfillIndexes(records);
    return records;
  }

  async list(selector: ViewerSessionSelector, limit: number) {
    const key = selectorKey(selector);
    const ids = (await this.redisProvider().smembers(key)).slice(0, bounded(limit, 1, 10_000));
    if (!ids.length) return [];
    const values = await this.redisProvider().mget(ids.map(sessionKey));
    const records = values
      .map(parseRecord)
      .filter((value): value is ViewerSessionRecord => Boolean(value))
      .filter((record) => matchesSelector(record, selector) && record.state !== 'terminated');
    await this.backfillIndexes(records);
    return records;
  }

  /**
   * Security revocation must be exhaustive. SSCAN avoids an unbounded SMEMBERS
   * operation and lets the authority continue past a single failed termination.
   *
   * `strict` exists for the SD demand poll, which turns a camera off when this
   * page reports nobody. Default (revocation) behaviour is unchanged and must
   * stay unchanged: revocation has to keep terminating the sessions it CAN read
   * even when one row is unreadable, because stopping there would leave a
   * revoked viewer streaming. A counter needs the opposite -- a page it cannot
   * fully read is not a page of zero viewers -- so under `strict` an indexed id
   * whose stored record is present but unreadable fails the whole read.
   *
   * An id whose record is ABSENT is not corruption and is not refused in either
   * mode: the session key's own TTL is what expires a viewer, and the index
   * member outlives it until the set's TTL catches up, so a missing key is the
   * ordinary way a viewer stops being a viewer. Refusing on that would refuse
   * every page forever and the feature would never turn anything off.
   */
  async listPage(
    selector: ViewerSessionSelector,
    cursor: string | undefined,
    limit: number,
    options: { strict?: boolean } = {},
  ) {
    const [next, ids] = await this.redisProvider().sscan(
      selectorKey(selector),
      cursor ?? '0',
      'COUNT',
      String(bounded(limit, 1, 1_000)),
    );
    if (!ids.length) {
      return { records: [], ...(next !== '0' ? { cursor: next } : {}) };
    }
    const values = await this.redisProvider().mget(ids.map(sessionKey));
    const records: ViewerSessionRecord[] = [];
    for (const value of values) {
      const record = parseRecord(value);
      if (!record) {
        if (options.strict && value !== null && value !== undefined) {
          throw new ViewerAuthorityError(
            503,
            'viewer session record could not be read',
            'viewer_session_record_unreadable',
          );
        }
        continue;
      }
      if (matchesSelector(record, selector) && record.state !== 'terminated') records.push(record);
    }
    await this.backfillIndexes(records);
    return { records, ...(next !== '0' ? { cursor: next } : {}) };
  }

  async listDue(nowMs: number, limit: number) {
    const ids = await this.redisProvider().zrangebyscore(
      expiryKey(),
      0,
      nowMs,
      'LIMIT',
      0,
      bounded(limit, 1, 1_000),
    );
    if (!ids.length) return [];
    const values = await this.redisProvider().mget(ids.map(sessionKey));
    return values
      .map(parseRecord)
      .filter((value): value is ViewerSessionRecord => Boolean(value))
      .filter((record) => record.state !== 'terminated' && record.expiresAt <= nowMs);
  }

  async markTerminationPending(
    mediaSessionId: string,
    tenantId: string,
    reason: string,
    nowMs: number,
  ) {
    const raw = await this.redisProvider().eval(
      MARK_PENDING_SCRIPT,
      2,
      sessionKey(mediaSessionId),
      pendingKey(),
      tenantId,
      reason,
      String(nowMs),
      mediaSessionId,
    );
    return parseRecord(typeof raw === 'string' ? raw : null);
  }

  async markTerminated(
    mediaSessionId: string,
    tenantId: string,
    reason: string,
    nowMs: number,
    tombstoneTtlMs: number,
  ) {
    const current = await this.get(mediaSessionId);
    if (!current || current.tenantId !== tenantId) return;
    await this.redisProvider().eval(
      MARK_TERMINATED_SCRIPT,
      12,
      sessionKey(mediaSessionId),
      expiryKey(),
      pendingKey(),
      tenantKey(current.tenantId),
      subjectKey(current.tenantId, current.subjectHash),
      current.sidHash ? sidKey(current.tenantId, current.sidHash) : '',
      current.jtiHash ? jtiKey(current.tenantId, current.jtiHash) : '',
      cameraKey(current.tenantId, current.agentId, current.cameraId),
      activeKey(),
      classTenantKey(current.tenantId, leaseClassOf(current)),
      classSubjectKey(current.tenantId, current.subjectHash, leaseClassOf(current)),
      surfaceSubjectKey(current.tenantId, current.subjectHash, surfaceOf(current)),
      current.tenantId,
      reason,
      String(nowMs),
      String(Math.max(1_000, tombstoneTtlMs)),
      mediaSessionId,
    );
  }

  async acquireKickLock(mediaSessionId: string, owner: string, ttlMs: number) {
    return (
      (await this.redisProvider().set(
        lockKey(mediaSessionId),
        owner,
        'PX',
        Math.max(1_000, ttlMs),
        'NX',
      )) === 'OK'
    );
  }

  async releaseKickLock(mediaSessionId: string, owner: string) {
    await this.redisProvider().eval(RELEASE_LOCK_SCRIPT, 1, lockKey(mediaSessionId), owner);
  }

  async claimSecurityEvent(event: ViewerSecurityEvent, retentionMs: number) {
    return String(
      await this.redisProvider().eval(
        CLAIM_EVENT_SCRIPT,
        2,
        eventKey(event.eventId),
        eventVersionKey(event),
        String(event.authzVersion ?? 0),
        String(Math.max(60_000, retentionMs)),
      ),
    ) as 'claimed' | 'duplicate' | 'stale';
  }

  async noteUntrackedSession(
    mediaSessionId: string,
    nowMs: number,
    graceMs: number,
    requiredPasses: number,
    rolloutEpoch = 'legacy',
    correlationId = mediaSessionId,
  ) {
    const key = recoveryKey(mediaSessionId);
    const first = await this.redisProvider().set(
      key,
      JSON.stringify({ firstSeen: nowMs, passes: 1, rolloutEpoch, correlationId }),
      'PX',
      Math.max(graceMs * 4, 60_000),
      'NX',
    );
    if (first === 'OK') return false;
    const raw = await this.redisProvider().get(key);
    let observation: {
      firstSeen: number;
      passes: number;
      rolloutEpoch?: string;
      correlationId?: string;
    };
    try {
      observation = JSON.parse(raw || '') as { firstSeen: number; passes: number };
    } catch {
      observation = { firstSeen: nowMs, passes: 0 };
    }
    if (observation.rolloutEpoch !== rolloutEpoch) {
      observation = { firstSeen: nowMs, passes: 1, rolloutEpoch, correlationId };
    } else {
      observation.passes += 1;
      observation.correlationId = correlationId;
    }
    await this.redisProvider().set(
      key,
      JSON.stringify(observation),
      'PX',
      Math.max(graceMs * 4, 60_000),
    );
    return nowMs - observation.firstSeen >= graceMs && observation.passes >= requiredPasses;
  }

  private async backfillIndexes(records: ViewerSessionRecord[]) {
    const redis = this.redisProvider();
    for (const record of records) {
      const retentionMs = Math.max(60_000, record.expiresAt - Date.now() + 300_000);
      const keys = [
        activeKey(),
        tenantKey(record.tenantId),
        subjectKey(record.tenantId, record.subjectHash),
        classTenantKey(record.tenantId, leaseClassOf(record)),
        classSubjectKey(record.tenantId, record.subjectHash, leaseClassOf(record)),
        surfaceSubjectKey(record.tenantId, record.subjectHash, surfaceOf(record)),
      ];
      for (const key of keys) {
        await redis.sadd(key, record.mediaSessionId);
        const ttl = await redis.pttl(key);
        if (ttl < 0 || ttl < retentionMs) {
          await redis.pexpire(key, retentionMs);
        }
      }
    }
  }
}

function selectorKey(selector: ViewerSessionSelector) {
  if (selector.kind === 'tenant') return tenantKey(selector.tenantId);
  if (selector.kind === 'sid') return sidKey(selector.tenantId, selector.hash);
  if (selector.kind === 'jti') return jtiKey(selector.tenantId, selector.hash);
  return subjectKey(selector.tenantId, selector.hash);
}

function matchesSelector(record: ViewerSessionRecord, selector: ViewerSessionSelector) {
  if (record.tenantId !== selector.tenantId) return false;
  if (selector.kind === 'tenant') return true;
  if (selector.kind === 'sid') return record.sidHash === selector.hash;
  if (selector.kind === 'jti') return record.jtiHash === selector.hash;
  if (selector.kind === 'subject-camera') {
    return record.subjectHash === selector.hash && record.cameraId === selector.cameraId;
  }
  return record.subjectHash === selector.hash;
}

const sessionKey = (id: string) => `${PREFIX}:session:${id}`;
const grantKey = (hash: string) => `${PREFIX}:grant:${hash}`;
const expiryKey = () => `${PREFIX}:expiry`;
const pendingKey = () => `${PREFIX}:pending`;
const activeKey = () => `${PREFIX}:active`;
const tenantKey = (tenant: string) => `${PREFIX}:tenant:${tenant}`;
const subjectKey = (tenant: string, hash: string) => `${PREFIX}:subject:${tenant}:${hash}`;
const leaseClassOf = (record: ViewerSessionRecord) =>
  record.leaseClass ?? (record.principalType === 'user' ? 'human' : 'machine');
const classTenantKey = (tenant: string, leaseClass: string) =>
  `${PREFIX}:quota:${leaseClass}:tenant:${tenant}`;
const classSubjectKey = (tenant: string, hash: string, leaseClass: string) =>
  `${PREFIX}:quota:${leaseClass}:subject:${tenant}:${hash}`;
const surfaceSubjectKey = (tenant: string, hash: string, surface: string) =>
  `${PREFIX}:quota:surface:${surface}:subject:${tenant}:${hash}`;
const sidKey = (tenant: string, hash: string) => `${PREFIX}:sid:${tenant}:${hash}`;
const jtiKey = (tenant: string, hash: string) => `${PREFIX}:jti:${tenant}:${hash}`;
const cameraKey = (tenant: string, agent: string, camera: string) =>
  `${PREFIX}:camera:${tenant}:${agent}:${camera}`;
const lockKey = (id: string) => `${PREFIX}:kick-lock:${id}`;
const recoveryKey = (id: string) => `${PREFIX}:recovery:${id}`;
const eventKey = (id: string) => `${PREFIX}:event:${id}`;
const eventVersionKey = (event: ViewerSecurityEvent) => {
  const target = event.principalIdHash || event.sidHash || event.jtiHash || 'tenant';
  return `${PREFIX}:event-version:${event.tenantId}:${event.type}:${target}`;
};

function parseRecord(raw: string | null): ViewerSessionRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as ViewerSessionRecord;
    if (!value || typeof value !== 'object') return null;
    const expiresAt = Number(value.expiresAt);
    if (!Number.isFinite(expiresAt)) return null;
    const leaseClass = leaseClassOf(value);
    return {
      ...value,
      leaseClass,
      clientSurface: surfaceOf(value),
      protocol: value.protocol === 'rtsp' ? 'rtsp' : 'webrtc',
      admissionExpiresAt: Number(value.admissionExpiresAt) || expiresAt,
      renewalCount: Number(value.renewalCount) || 0,
      // Legacy rows retain their original deadline; migration must never extend access.
      expiresAt,
    };
  } catch {
    return null;
  }
}

function surfaceOf(record: Partial<ViewerSessionRecord>) {
  if (record.clientSurface === 'mobile' || record.clientSurface === 'machine') {
    return record.clientSurface;
  }
  return record.principalType === 'client' || record.principalType === 'device' ? 'machine' : 'web';
}

function bounded(value: number, minimum: number, maximum: number) {
  return Math.max(minimum, Math.min(maximum, Math.floor(value)));
}
