import { BadRequestException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { existsSync, readFileSync } from 'node:fs';
import { Pool, type PoolClient, type PoolConfig } from 'pg';
import {
  computePolicyAuditEntryHash,
  type PolicyAuditVerificationRow,
  verifyPolicyAuditChainBatch,
} from './policy-audit-chain-integrity';
import { cleanupExpiredPolicyAudit, type PolicyAuditExpiryCursor } from './policy-audit-retention';

export type PolicyAuditRecordInput = {
  tenantId: string;
  actorId: string;
  action: string;
  decision: 'allow' | 'deny';
  reason?: string;
  context?: Record<string, unknown>;
  writeSource?: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
};

export type PolicyAuditListInput = {
  tenantId: string;
  limit?: number;
};

@Injectable()
export class PolicyAuditRuntimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PolicyAuditRuntimeService.name);
  private pool?: Pool;
  private cleanupTimer?: ReturnType<typeof setTimeout>;
  private cleanupInFlight?: Promise<void>;
  private cleanupCursor?: PolicyAuditExpiryCursor;
  private stopping = false;

  async onModuleInit() {
    if (!this.hasDbConfig()) return;
    this.pool = new Pool(this.resolvePoolConfig());
    await this.ensureSchema();
    if (process.env.POLICY_AUDIT_CLEANUP_ENABLED === 'true') this.scheduleCleanup();
  }

  async onModuleDestroy() {
    this.stopping = true;
    clearTimeout(this.cleanupTimer);
    await this.cleanupInFlight;
    await this.pool?.end();
  }

  async record(input: PolicyAuditRecordInput) {
    const pool = this.requirePool();
    const tenantId = requireTrimmed(input.tenantId, 'tenantId');
    const actorId = requireTrimmed(input.actorId, 'actorId');
    const action = requireTrimmed(input.action, 'action');
    if (input.decision !== 'allow' && input.decision !== 'deny') {
      throw new BadRequestException('decision must be allow|deny');
    }

    const retentionDays = this.retentionDays();
    const writeSource = input.writeSource?.trim() || 'policy-audit-service';
    const contextJson = JSON.stringify(input.context ?? {});
    const client = await pool.connect();
    try {
      await client.query('begin');
      await this.lockTenantAuditChain(client, tenantId);
      const previous = await client.query<{ entry_hash: string; created_at: Date }>(
        `select entry_hash, created_at from (
           (select id, entry_hash, created_at from policy_audit_entries
             where tenant_id = $1 order by created_at desc, id desc limit 1)
           union all
           (select id, entry_hash, created_at from policy_audit_expired_links
             where tenant_id = $1 order by created_at desc, id desc limit 1)
         ) as previous order by created_at desc, id desc limit 1`,
        [tenantId],
      );
      const predecessor = previous.rows[0];
      // Assign time under the tenant lock so lock waiters and clock rollback cannot reorder links.
      const now = new Date(
        Math.max(Date.now(), predecessor ? predecessor.created_at.getTime() + 1 : 0),
      );
      const expiresAt = new Date(now.getTime() + retentionDays * 24 * 60 * 60 * 1000);
      const prevHash = predecessor?.entry_hash || '';
      const recordedAt = now.toISOString();
      const entryHash = computePolicyAuditEntryHash(
        {
          tenantId,
          actorId,
          action,
          decision: input.decision,
          reason: input.reason ?? '',
          context: JSON.parse(contextJson),
          writeSource,
          requestId: input.requestId ?? '',
          sourceIp: input.sourceIp ?? '',
          userAgent: input.userAgent ?? '',
          prevHash,
          recordedAt,
        },
        2,
      );

      await client.query(
        `insert into policy_audit_entries (
          tenant_id, actor_id, action, decision, reason, context_json, write_source,
          request_id, source_ip, user_agent, prev_hash, entry_hash, expires_at, created_at,
          entry_hash_version
        ) values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          tenantId,
          actorId,
          action,
          input.decision,
          input.reason,
          contextJson,
          writeSource,
          input.requestId,
          input.sourceIp,
          input.userAgent,
          prevHash || null,
          entryHash,
          expiresAt,
          now,
          2,
        ],
      );
      await client.query('commit');
    } catch (error) {
      await rollbackQuietly(client);
      throw error;
    } finally {
      client.release();
    }

    return { ok: true };
  }

  async list(input: PolicyAuditListInput) {
    const pool = this.requirePool();
    const tenantId = requireTrimmed(input.tenantId, 'tenantId');
    const result = await pool.query(
      `select * from policy_audit_entries
       where tenant_id = $1
       order by created_at desc, id desc
       limit $2`,
      [tenantId, safeLimit(input.limit)],
    );
    return { data: result.rows.map(mapRow) };
  }

  async listByAction(input: PolicyAuditListInput & { actionPrefix: string }) {
    const pool = this.requirePool();
    const tenantId = requireTrimmed(input.tenantId, 'tenantId');
    const actionPrefix = requireTrimmed(input.actionPrefix, 'actionPrefix');
    const result = await pool.query(
      `select * from policy_audit_entries
       where tenant_id = $1 and action like $2
       order by created_at desc, id desc
       limit $3`,
      [tenantId, `${escapeLike(actionPrefix)}%`, safeLimit(input.limit)],
    );
    return { data: result.rows.map(mapRow) };
  }

  async listByActions(
    input: PolicyAuditListInput & { actionPrefixes: string[]; actorId?: string },
  ) {
    const pool = this.requirePool();
    const tenantId = requireTrimmed(input.tenantId, 'tenantId');
    const prefixes = (input.actionPrefixes ?? []).map((value) => value.trim()).filter(Boolean);
    if (!prefixes.length) return { data: [] };

    const conditions = prefixes.map((_, index) => `action like $${index + 2}`).join(' or ');
    const values: unknown[] = [tenantId, ...prefixes.map((prefix) => `${escapeLike(prefix)}%`)];
    let actorClause = '';
    if (input.actorId?.trim()) {
      values.push(input.actorId.trim());
      actorClause = ` and actor_id = $${values.length}`;
    }
    values.push(safeLimit(input.limit));
    const result = await pool.query(
      `select * from policy_audit_entries
       where tenant_id = $1 and (${conditions})${actorClause}
       order by created_at desc, id desc
       limit $${values.length}`,
      values,
    );
    return { data: result.rows.map(mapRow) };
  }

  async verifyChain(input: { tenantId: string }) {
    const pool = this.requirePool();
    const tenantId = requireTrimmed(input.tenantId, 'tenantId');
    const batchSize = 500;
    let cursorCreatedAt: Date | string | undefined;
    let cursorId = '0';
    let expectedPrevHash = '';
    let entriesChecked = 0;
    let invalidEntries = 0;
    let expiredLinksChecked = 0;

    while (true) {
      const result = await pool.query<PolicyAuditVerificationRow & { id: string }>(
        `select id, tenant_id, actor_id, action, decision, reason, context_json, write_source,
                request_id, source_ip, user_agent, prev_hash, entry_hash, entry_hash_version, created_at, expired
         from (
           select id, tenant_id, actor_id, action, decision, reason, context_json, write_source,
                  request_id, source_ip, user_agent, prev_hash, entry_hash, entry_hash_version, created_at, false as expired
           from policy_audit_entries where tenant_id = $1
           union all
           select id, tenant_id, null, null, null, null, null, null,
                  null, null, null, prev_hash, entry_hash, null, created_at, true
           from policy_audit_expired_links where tenant_id = $1
         ) as chain
         where ($2::timestamptz is null or (created_at, id) > ($2::timestamptz, $3::bigint))
         order by created_at asc, id asc
         limit $4`,
        [tenantId, cursorCreatedAt ?? null, cursorId, batchSize],
      );
      if (!result.rows.length) break;

      const batch = verifyPolicyAuditChainBatch(result.rows, expectedPrevHash);
      entriesChecked += batch.entriesChecked;
      invalidEntries += batch.invalidEntries;
      expiredLinksChecked += result.rows.filter((row) => row.expired).length;
      expectedPrevHash = batch.lastEntryHash;

      const last = result.rows[result.rows.length - 1];
      cursorCreatedAt = last.created_at;
      cursorId = last.id;
      if (result.rows.length < batchSize) break;
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    return {
      status: invalidEntries === 0 ? ('valid' as const) : ('invalid' as const),
      entriesChecked,
      invalidEntries,
      ...(expiredLinksChecked > 0 ? { expiredLinksChecked } : {}),
    };
  }

  private async ensureSchema() {
    const pool = this.requirePool();
    await pool.query(`
      create table if not exists policy_audit_entries (
        id bigserial primary key,
        tenant_id text not null,
        actor_id text not null,
        action text not null,
        decision text not null check (decision in ('allow', 'deny')),
        reason text,
        context_json jsonb not null default '{}'::jsonb,
        write_source text not null,
        request_id text,
        source_ip text,
        user_agent text,
        prev_hash text,
        entry_hash text not null,
        entry_hash_version smallint not null default 1 check (entry_hash_version in (1, 2)),
        expires_at timestamptz not null,
        created_at timestamptz not null default now()
      )
    `);
    // Existing rows and old writers remain v1; never rewrite their stored hashes.
    // Old verifiers cannot verify v2 rows. Legacy v1 mismatches remain invalid.
    await pool.query(
      'alter table policy_audit_entries add column if not exists entry_hash_version smallint not null default 1 check (entry_hash_version in (1, 2))',
    );
    await pool.query(
      'create index if not exists policy_audit_entries_tenant_created_idx on policy_audit_entries (tenant_id, created_at desc, id desc)',
    );
    await pool.query(
      'create index if not exists policy_audit_entries_tenant_action_idx on policy_audit_entries (tenant_id, action, created_at desc)',
    );
    await pool.query(`
      create table if not exists policy_audit_expired_links (
        id bigint primary key,
        tenant_id text not null,
        prev_hash text,
        entry_hash text not null,
        created_at timestamptz not null
      )
    `);
    await pool.query(
      'create index if not exists policy_audit_expired_links_tenant_created_idx on policy_audit_expired_links (tenant_id, created_at desc, id desc)',
    );
  }

  private scheduleCleanup() {
    this.cleanupTimer = setTimeout(() => {
      this.cleanupInFlight = cleanupExpiredPolicyAudit(this.requirePool(), this.cleanupCursor)
        .then(({ expired, invalid, cursor }) => {
          this.cleanupCursor = cursor;
          if (expired || invalid) this.logger.log({ event: 'policy_audit_cleanup', expired, invalid });
        })
        .catch(() => this.logger.warn('Policy Audit expiry batch failed'))
        .finally(() => {
          this.cleanupInFlight = undefined;
          if (!this.stopping) this.scheduleCleanup();
        });
    }, 60_000);
    this.cleanupTimer.unref();
  }

  private requirePool() {
    if (!this.pool) {
      throw new Error('POLICY_AUDIT_DB configuration is required for policy-audit persistence.');
    }
    return this.pool;
  }

  private async lockTenantAuditChain(client: PoolClient, tenantId: string) {
    await client.query('select pg_advisory_xact_lock(927314, hashtext($1))', [tenantId]);
  }

  private hasDbConfig() {
    return Boolean(
      process.env.POLICY_AUDIT_DB_URL?.trim() ||
        process.env.POLICY_AUDIT_DB_URL_FILE?.trim() ||
        (process.env.POLICY_AUDIT_DB_HOST?.trim() &&
          process.env.POLICY_AUDIT_DB_NAME?.trim() &&
          process.env.POLICY_AUDIT_DB_USER?.trim()),
    );
  }

  private resolvePoolConfig(): PoolConfig {
    const connectionString =
      process.env.POLICY_AUDIT_DB_URL?.trim() ||
      readSecretFile(process.env.POLICY_AUDIT_DB_URL_FILE);
    if (connectionString) return { connectionString };

    return {
      host: process.env.POLICY_AUDIT_DB_HOST?.trim(),
      port: Number(process.env.POLICY_AUDIT_DB_PORT?.trim() || 5432),
      database: process.env.POLICY_AUDIT_DB_NAME?.trim(),
      user: process.env.POLICY_AUDIT_DB_USER?.trim(),
      password:
        process.env.POLICY_AUDIT_DB_PASSWORD?.trim() ||
        readSecretFile(process.env.POLICY_AUDIT_DB_PASSWORD_FILE),
    };
  }

  private retentionDays() {
    const raw = Number(process.env.POLICY_AUDIT_RETENTION_DAYS ?? '90');
    return Number.isInteger(raw) && raw > 0 ? raw : 90;
  }
}

function requireTrimmed(value: string | undefined, field: string) {
  const resolved = value?.trim();
  if (!resolved) throw new BadRequestException(`${field} is required`);
  return resolved;
}

function safeLimit(limit: unknown) {
  const parsed =
    typeof limit === 'number' ? limit : typeof limit === 'string' ? Number(limit) : 100;
  return Math.max(1, Math.min(500, Number.isFinite(parsed) ? Math.floor(parsed) : 100));
}

function readSecretFile(filePath: string | undefined) {
  const resolved = filePath?.trim();
  if (!resolved) return undefined;
  if (!existsSync(resolved)) return undefined;
  return readFileSync(resolved, 'utf8').trim() || undefined;
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

function mapRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    tenantId: row.tenant_id,
    actorId: row.actor_id,
    action: row.action,
    decision: row.decision,
    reason: row.reason,
    context: row.context_json,
    writeSource: row.write_source,
    requestId: row.request_id,
    sourceIp: row.source_ip,
    userAgent: row.user_agent,
    prevHash: row.prev_hash,
    entryHash: row.entry_hash,
    entryHashVersion: row.entry_hash_version ?? 1,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

async function rollbackQuietly(client: PoolClient) {
  try {
    await client.query('rollback');
  } catch {
    // Preserve the original write failure for the caller.
  }
}
