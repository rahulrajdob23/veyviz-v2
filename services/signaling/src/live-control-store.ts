import { createHash } from 'node:crypto';
import type Redis from 'ioredis';
import type {
  LiveControlLease,
  LiveControlStore,
  LiveLeaseKind,
  TranscoderTargetClaim,
} from './live-control-types.js';

const PREFIX: Record<LiveLeaseKind, string> = {
  hd: 'live:viewer-hd',
  sd_h264: 'live:sd-h264',
  sd_viewer: 'live:sd-viewer',
};

const CLAIM_IDEMPOTENT_LEASE_SCRIPT = `
local current = redis.call('GET', KEYS[1])
local legacy = redis.call('GET', KEYS[2])

local function liveLease(mapping)
  if not mapping then return nil end
  local raw = redis.call('GET', ARGV[1] .. mapping)
  if raw then
    local ok, lease = pcall(cjson.decode, raw)
    if ok and lease and lease.tenantId == ARGV[5] and
       (not lease.kind or lease.kind == ARGV[6]) then
      return mapping
    end
  end
  if redis.call('GET', KEYS[3]) == mapping then return mapping end
  return nil
end

local winner = liveLease(current) or liveLease(legacy)
if winner then
  if current ~= winner then redis.call('SET', KEYS[1], winner, 'PX', ARGV[3]) end
  if legacy then redis.call('DEL', KEYS[2]) end
  return winner
end

redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
redis.call('SET', KEYS[3], ARGV[2], 'PX', ARGV[4])
if legacy then redis.call('DEL', KEYS[2]) end
return ARGV[2]
`;

const REFRESH_VIEWER_LEASE_SCRIPT = `
local winner = redis.call('GET', KEYS[2]) or redis.call('GET', KEYS[3])
if winner ~= ARGV[1] or not redis.call('GET', KEYS[1]) then return 0 end

redis.call('ZADD', KEYS[4], ARGV[4], ARGV[1])
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
redis.call('SET', KEYS[2], ARGV[1], 'PX', ARGV[3])
return 1
`;

const CLAIM_TRANSCODER_TARGET_SCRIPT = `
local currentRaw = redis.call('GET', KEYS[1])
if currentRaw then
  local ok, current = pcall(cjson.decode, currentRaw)
  if ok and current and current.ownerId == ARGV[1] and current.claimId == ARGV[2] then
    current.expiresAt = tonumber(ARGV[4])
    redis.call('SET', KEYS[1], cjson.encode(current), 'PX', ARGV[3])
    current.acquired = false
    return cjson.encode(current)
  end
  return ''
end

local fence = redis.call('INCR', KEYS[2])
local claim = {
  targetPath = ARGV[5],
  ownerId = ARGV[1],
  claimId = ARGV[2],
  fence = fence,
  expiresAt = tonumber(ARGV[4])
}
redis.call('SET', KEYS[1], cjson.encode(claim), 'PX', ARGV[3])
claim.acquired = true
return cjson.encode(claim)
`;

const RELEASE_TRANSCODER_TARGET_SCRIPT = `
local currentRaw = redis.call('GET', KEYS[1])
if not currentRaw then return 0 end
local ok, current = pcall(cjson.decode, currentRaw)
if not ok or not current then return 0 end
if current.ownerId ~= ARGV[1] or current.claimId ~= ARGV[2] then return 0 end
redis.call('DEL', KEYS[1])
return 1
`;

export class RedisLiveControlStore implements LiveControlStore {
  private readonly redisProvider: () => Redis;

  constructor(redisProvider: () => Redis) {
    this.redisProvider = redisProvider;
  }

  async getLease(kind: LiveLeaseKind, tenantId: string, leaseId: string) {
    const raw = await this.redisProvider().get(this.leaseKey(kind, tenantId, leaseId));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as LiveControlLease;
      if (parsed.tenantId !== tenantId) return null;
      if (parsed.kind && parsed.kind !== kind) return null;
      return parsed.kind ? parsed : { ...parsed, kind };
    } catch {
      return null;
    }
  }

  async setLease(lease: LiveControlLease) {
    await this.redisProvider().set(
      this.leaseKey(lease.kind, lease.tenantId, lease.leaseId),
      JSON.stringify(lease),
      'PX',
      this.ttlMs(lease.expiresAt),
    );
  }

  async deleteLease(kind: LiveLeaseKind, tenantId: string, leaseId: string) {
    await this.redisProvider().del(this.leaseKey(kind, tenantId, leaseId));
  }

  async getIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
  ) {
    const redis = this.redisProvider();
    return (
      (await redis.get(this.idempotencyKey(kind, tenantId, ownerSubject, key))) ||
      (await redis.get(this.legacyIdempotencyKey(kind, tenantId, ownerSubject, key)))
    );
  }

  async claimIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
    expiresAt: number,
  ) {
    const prefix = `${PREFIX[kind]}:lease:${tenantId}:`;
    const result = await this.redisProvider().eval(
      CLAIM_IDEMPOTENT_LEASE_SCRIPT,
      3,
      this.idempotencyKey(kind, tenantId, ownerSubject, key),
      this.legacyIdempotencyKey(kind, tenantId, ownerSubject, key),
      this.reservationKey(kind, tenantId, ownerSubject, key),
      prefix,
      leaseId,
      String(this.ttlMs(expiresAt)),
      '1000',
      tenantId,
      kind,
    );
    return String(result);
  }

  async setIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
    expiresAt: number,
  ) {
    await this.redisProvider().set(
      this.idempotencyKey(kind, tenantId, ownerSubject, key),
      leaseId,
      'PX',
      this.ttlMs(expiresAt),
    );
  }

  async refreshViewerLease(lease: LiveControlLease) {
    const kind = 'sd_viewer';
    const result = await this.redisProvider().eval(
      REFRESH_VIEWER_LEASE_SCRIPT,
      4,
      this.leaseKey(kind, lease.tenantId, lease.leaseId),
      this.idempotencyKey(kind, lease.tenantId, lease.ownerSubject, lease.idempotencyKey),
      this.legacyIdempotencyKey(kind, lease.tenantId, lease.ownerSubject, lease.idempotencyKey),
      this.cameraKey(kind, lease.tenantId, lease.agentId, lease.cameraId),
      lease.leaseId,
      JSON.stringify(lease),
      String(this.ttlMs(lease.expiresAt)),
      String(lease.expiresAt),
    );
    return result === 1;
  }

  async addCameraLease(lease: LiveControlLease) {
    await this.redisProvider().zadd(
      this.cameraKey(lease.kind, lease.tenantId, lease.agentId, lease.cameraId),
      lease.expiresAt,
      lease.leaseId,
    );
  }

  async removeCameraLease(lease: LiveControlLease) {
    await this.redisProvider().zrem(
      this.cameraKey(lease.kind, lease.tenantId, lease.agentId, lease.cameraId),
      lease.leaseId,
    );
  }

  async pruneCameraLeases(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ) {
    await this.redisProvider().zremrangebyscore(
      this.cameraKey(kind, tenantId, agentId, cameraId),
      0,
      nowMs,
    );
  }

  async listCameraLeaseIds(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ) {
    return await this.redisProvider().zrangebyscore(
      this.cameraKey(kind, tenantId, agentId, cameraId),
      nowMs + 1,
      '+inf',
    );
  }

  async claimTranscoderTarget(
    targetPath: string,
    ownerId: string,
    candidateClaimId: string,
    ttlMs: number,
    nowMs: number,
  ) {
    const result = await this.redisProvider().eval(
      CLAIM_TRANSCODER_TARGET_SCRIPT,
      2,
      this.transcoderTargetKey(targetPath),
      this.transcoderFenceKey(targetPath),
      ownerId,
      candidateClaimId,
      String(Math.max(1_000, ttlMs)),
      String(nowMs + Math.max(1_000, ttlMs)),
      targetPath,
    );
    if (!result) return null;
    try {
      const parsed = JSON.parse(String(result)) as TranscoderTargetClaim;
      if (
        parsed.targetPath !== targetPath ||
        parsed.ownerId !== ownerId ||
        parsed.claimId !== candidateClaimId ||
        !Number.isSafeInteger(parsed.fence) ||
        !Number.isFinite(parsed.expiresAt)
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async getTranscoderTargetClaim(targetPath: string) {
    const raw = await this.redisProvider().get(this.transcoderTargetKey(targetPath));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as TranscoderTargetClaim;
      if (
        parsed.targetPath !== targetPath ||
        !parsed.ownerId ||
        !parsed.claimId ||
        !Number.isSafeInteger(parsed.fence) ||
        !Number.isFinite(parsed.expiresAt)
      ) {
        return null;
      }
      return { ...parsed, acquired: false };
    } catch {
      return null;
    }
  }

  async releaseTranscoderTarget(targetPath: string, ownerId: string, claimId: string) {
    const result = await this.redisProvider().eval(
      RELEASE_TRANSCODER_TARGET_SCRIPT,
      1,
      this.transcoderTargetKey(targetPath),
      ownerId,
      claimId,
    );
    return Number(result) === 1;
  }

  private leaseKey(kind: LiveLeaseKind, tenantId: string, leaseId: string) {
    return `${PREFIX[kind]}:lease:${tenantId}:${leaseId}`;
  }

  private cameraKey(kind: LiveLeaseKind, tenantId: string, agentId: string, cameraId: string) {
    return `${PREFIX[kind]}:camera:${tenantId}:${agentId}:${cameraId}`;
  }

  private idempotencyKey(kind: LiveLeaseKind, tenantId: string, ownerSubject: string, key: string) {
    const digest = createHash('sha256').update(`${ownerSubject}\0${key}`).digest('hex');
    return `${PREFIX[kind]}:idempotency:${tenantId}:${digest}`;
  }

  private legacyIdempotencyKey(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
  ) {
    return `${PREFIX[kind]}:idempotency:${tenantId}:${ownerSubject}:${key}`;
  }

  private reservationKey(kind: LiveLeaseKind, tenantId: string, ownerSubject: string, key: string) {
    const digest = createHash('sha256').update(`${ownerSubject}\0${key}`).digest('hex');
    return `${PREFIX[kind]}:idempotency-reservation:${tenantId}:${digest}`;
  }

  private transcoderTargetKey(targetPath: string) {
    const digest = createHash('sha256').update(targetPath).digest('hex');
    return `live:transcoder-owner:${digest}`;
  }

  private transcoderFenceKey(targetPath: string) {
    const digest = createHash('sha256').update(targetPath).digest('hex');
    return `live:transcoder-fence:${digest}`;
  }

  private ttlMs(expiresAt: number) {
    return Math.max(1_000, expiresAt - Date.now() + 30_000);
  }
}
