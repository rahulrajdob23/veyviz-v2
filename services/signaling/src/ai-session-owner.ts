import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import type Redis from 'ioredis';

const LEASE_SECONDS = 300;
const RETENTION_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PART = /^[A-Za-z0-9._-]{1,180}$/;

export type AiSession = {
  tenantId: string;
  clientId: string;
  agentId: string;
  cameraId: string;
  resourceId: string;
  sessionId: string;
  createdAt: number;
  revision: number;
  issuedAt: number;
  leaseExpiresAt: number;
  appliedRevision: number;
  appliedLeaseExpiresAt: number;
  state: 'pending' | 'active' | 'closed';
};

type RedisClient = Pick<Redis, 'get' | 'eval' | 'zrangebyscore'>;
const CAS = `
local current = redis.call('GET', KEYS[1]) or ''
if current ~= ARGV[1] then return 0 end
for i = 2, 3 do redis.call('ZREMRANGEBYSCORE', KEYS[i], '-inf', ARGV[4]) end
if current == '' then
  if redis.call('ZCARD', KEYS[2]) >= 500 then return -1 end
  if redis.call('ZCARD', KEYS[3]) >= 64 then return -2 end
end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
for i = 2, 3 do
  if ARGV[6] == 'closed' then redis.call('ZREM', KEYS[i], ARGV[7])
  else redis.call('ZADD', KEYS[i], ARGV[5], ARGV[7]) end
  redis.call('PEXPIRE', KEYS[i], ARGV[3])
end
return 1
`;

class AiSessionError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/** Signaling owns session state; Gateway authorizes and signs each proposed revision.
 * Pending authorization never extends the last connector-confirmed lease. */
export class AiSessionOwner {
  private readonly redis: () => RedisClient;
  private readonly now: () => number;
  constructor(redis: () => RedisClient, now: () => number = Date.now) {
    this.redis = redis;
    this.now = now;
  }

  private seconds() {
    return Math.floor(this.now() / 1000);
  }
  private key(tenantId: string, sessionId: string) {
    return `live:ai-session:v1:${tenantId}:${sessionId}`;
  }
  private identity(input: Record<string, unknown>) {
    const tenantId = part(input.tenantId);
    const clientId = part(input.clientId);
    const sessionId = uuid(input.sessionId ?? input.idempotencyKey);
    return { tenantId, clientId, sessionId };
  }
  private bound(record: AiSession, input: ReturnType<AiSessionOwner['identity']>) {
    if (
      record.tenantId !== input.tenantId ||
      record.clientId !== input.clientId ||
      record.sessionId !== input.sessionId
    )
      throw new AiSessionError(403, 'ai_session_identity_denied');
  }
  private decode(raw: string): AiSession {
    try {
      const record = JSON.parse(raw) as AiSession;
      if (
        !record ||
        !['pending', 'active', 'closed'].includes(record.state) ||
        !Number.isSafeInteger(record.revision) ||
        record.revision < 1 ||
        !Number.isSafeInteger(record.leaseExpiresAt) ||
        !Number.isSafeInteger(record.issuedAt) ||
        !Number.isSafeInteger(record.createdAt) ||
        record.createdAt > record.issuedAt ||
        record.leaseExpiresAt - record.issuedAt !== LEASE_SECONDS ||
        !Number.isSafeInteger(record.appliedRevision) ||
        record.appliedRevision < 0 ||
        record.appliedRevision > record.revision ||
        !Number.isSafeInteger(record.appliedLeaseExpiresAt) ||
        record.appliedLeaseExpiresAt < 0 ||
        record.appliedLeaseExpiresAt > record.leaseExpiresAt
      )
        throw new Error();
      for (const value of [
        record.tenantId,
        record.clientId,
        record.agentId,
        record.cameraId,
        record.resourceId,
      ])
        part(value);
      uuid(record.sessionId);
      return record;
    } catch {
      throw new AiSessionError(503, 'ai_session_state_unavailable');
    }
  }
  private async mutate(
    input: Record<string, unknown>,
    change: (record: AiSession | null) => AiSession,
  ): Promise<AiSession> {
    const identity = this.identity(input);
    const key = this.key(identity.tenantId, identity.sessionId);
    for (let attempt = 0; attempt < 8; attempt++) {
      const raw = await this.redis().get(key);
      const record = raw === null ? null : this.decode(raw);
      if (record) this.bound(record, identity);
      const next = change(record);
      if (record && JSON.stringify(next) === JSON.stringify(record)) return record;
      const changed = await this.redis().eval(
        CAS,
        3,
        key,
        `live:ai-session-index:v1:${identity.tenantId}`,
        `live:ai-session-index:v1:${identity.tenantId}:${identity.clientId}`,
        raw ?? '',
        JSON.stringify(next),
        RETENTION_MS,
        this.seconds(),
        next.leaseExpiresAt,
        next.state,
        next.sessionId,
      );
      if (Number(changed) < 0) throw new AiSessionError(429, 'ai_session_capacity_exceeded');
      if (Number(changed) === 1) return next;
    }
    throw new AiSessionError(409, 'ai_session_revision_conflict');
  }

  async get(input: Record<string, unknown>): Promise<AiSession> {
    const identity = this.identity(input);
    const raw = await this.redis().get(this.key(identity.tenantId, identity.sessionId));
    if (!raw) throw new AiSessionError(404, 'ai_session_not_found');
    const record = this.decode(raw);
    this.bound(record, identity);
    return record;
  }

  async list(input: Record<string, unknown>): Promise<AiSession[]> {
    const tenantId = part(input.tenantId);
    const clientId = input.clientId === undefined ? undefined : part(input.clientId);
    const key = `live:ai-session-index:v1:${tenantId}${clientId ? `:${clientId}` : ''}`;
    const ids = await this.redis().zrangebyscore(
      key,
      `(${this.seconds()}`,
      '+inf',
      'LIMIT',
      0,
      501,
    );
    if (ids.length > 500) throw new AiSessionError(503, 'ai_session_index_over_capacity');
    const records: AiSession[] = [];
    for (const id of ids) {
      const raw = await this.redis().get(this.key(tenantId, uuid(id)));
      if (!raw) continue;
      const record = this.decode(raw);
      if (record.tenantId !== tenantId || (clientId && record.clientId !== clientId))
        throw new AiSessionError(503, 'ai_session_index_invalid');
      if (
        record.state !== 'closed' &&
        record.leaseExpiresAt > this.seconds() &&
        (input.agentId === undefined || record.agentId === part(input.agentId)) &&
        (input.cameraId === undefined || record.cameraId === part(input.cameraId))
      )
        records.push(record);
    }
    return records;
  }

  async prepare(input: Record<string, unknown>): Promise<AiSession> {
    const identity = this.identity(input);
    const binding = {
      agentId: part(input.agentId),
      cameraId: part(input.cameraId),
      resourceId: part(input.resourceId),
    };
    return this.mutate(input, (record) => {
      if (record) {
        if (
          record.agentId !== binding.agentId ||
          record.cameraId !== binding.cameraId ||
          record.resourceId !== binding.resourceId
        )
          throw new AiSessionError(409, 'ai_session_target_conflict');
        if (record.state === 'closed' || record.leaseExpiresAt <= this.seconds())
          throw new AiSessionError(409, 'ai_session_expired_or_closed');
        if (record.state === 'pending' && record.issuedAt + 30 <= this.seconds()) {
          const issuedAt = this.seconds();
          return {
            ...record,
            revision: record.revision + 1,
            issuedAt,
            leaseExpiresAt: issuedAt + LEASE_SECONDS,
          };
        }
        return record;
      }
      const issuedAt = this.seconds();
      return {
        ...identity,
        ...binding,
        revision: 1,
        createdAt: issuedAt,
        issuedAt,
        leaseExpiresAt: issuedAt + LEASE_SECONDS,
        appliedRevision: 0,
        appliedLeaseExpiresAt: 0,
        state: 'pending',
      };
    });
  }

  async prepareRenew(input: Record<string, unknown>): Promise<AiSession> {
    return this.mutate(input, (record) => {
      if (!record) throw new AiSessionError(404, 'ai_session_not_found');
      if (record.state === 'closed' || record.appliedLeaseExpiresAt <= this.seconds())
        throw new AiSessionError(409, 'ai_session_expired_or_closed');
      if (record.state === 'pending' && record.issuedAt + 30 > this.seconds()) return record;
      const issuedAt = this.seconds();
      return {
        ...record,
        revision: record.revision + 1,
        issuedAt,
        leaseExpiresAt: issuedAt + LEASE_SECONDS,
        state: 'pending',
      };
    });
  }

  async applied(input: Record<string, unknown>): Promise<AiSession> {
    if (!Number.isSafeInteger(input.revision) || !Number.isSafeInteger(input.appliedExpiry))
      throw new AiSessionError(400, 'ai_session_ack_invalid');
    return this.mutate(input, (record) => {
      if (!record) throw new AiSessionError(404, 'ai_session_not_found');
      if (record.state === 'closed' || record.leaseExpiresAt <= this.seconds())
        throw new AiSessionError(409, 'ai_session_expired_or_closed');
      if (input.revision !== record.revision || input.appliedExpiry !== record.leaseExpiresAt)
        throw new AiSessionError(409, 'ai_session_ack_mismatch');
      return {
        ...record,
        appliedRevision: record.revision,
        appliedLeaseExpiresAt: record.leaseExpiresAt,
        state: 'active',
      };
    });
  }

  async close(input: Record<string, unknown>): Promise<AiSession> {
    return this.mutate(input, (record) => {
      if (!record) throw new AiSessionError(404, 'ai_session_not_found');
      if (record.state === 'closed' && this.seconds() - record.issuedAt < 30) return record;
      const issuedAt = this.seconds();
      return {
        ...record,
        revision: record.revision + 1,
        issuedAt,
        leaseExpiresAt: issuedAt + LEASE_SECONDS,
        state: 'closed',
      };
    });
  }
}

export function createAiSessionRouter(owner: AiSessionOwner, token: string,
  reconcileCertificates?: (input: Record<string, unknown>) => Promise<{ applied: boolean }>): Router {
  const router = Router();
  router.use((req, res, next) => {
    const provided = Buffer.from(String(req.header('x-internal-token') || ''));
    const expected = Buffer.from(token);
    if (
      !expected.length ||
      provided.length !== expected.length ||
      !timingSafeEqual(provided, expected)
    ) {
      res.status(401).json({ code: 'internal_token_required' });
      return;
    }
    next();
  });
  const route = (
    path: string,
    action: (input: Record<string, unknown>) => Promise<AiSession | AiSession[] | { applied: boolean }>,
  ) =>
    router.post(path, async (req, res) => {
      try {
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))
          throw new AiSessionError(400, 'ai_session_input_invalid');
        res.json({ data: await action(req.body) });
      } catch (error) {
        const known = error instanceof AiSessionError;
        res
          .status(known ? error.status : 503)
          .json({ code: known ? error.code : 'ai_session_owner_unavailable' });
      }
    });
  route('/ai-sessions/list', (input) => owner.list(input));
  if (reconcileCertificates) route('/ai-sessions/reconcile-certificates', reconcileCertificates);
  route('/ai-sessions/prepare', (input) => owner.prepare(input));
  route('/ai-sessions/get', (input) => owner.get(input));
  route('/ai-sessions/prepare-renew', (input) => owner.prepareRenew(input));
  route('/ai-sessions/applied', (input) => owner.applied(input));
  route('/ai-sessions/close', (input) => owner.close(input));
  return router;
}

function part(value: unknown): string {
  if (typeof value !== 'string' || !PART.test(value))
    throw new AiSessionError(400, 'ai_session_binding_invalid');
  return value;
}
function uuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value))
    throw new AiSessionError(400, 'ai_session_id_invalid');
  return value.toLowerCase();
}
