import type { Pool } from 'pg';
import { type PolicyAuditChainRow, verifyPolicyAuditChainBatch } from './policy-audit-chain-integrity';

const batchSize = 500;

export type PolicyAuditExpiryCursor = { expiresAt: string; id: string };

export async function cleanupExpiredPolicyAudit(
  pool: Pick<Pool, 'connect'>,
  cursor?: PolicyAuditExpiryCursor,
) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query("set local lock_timeout = '250ms'");
    await client.query("set local statement_timeout = '5s'");
    const lock = await client.query<{ acquired: boolean }>(
      'select pg_try_advisory_xact_lock(927315, 1) as acquired',
    );
    if (!lock.rows[0]?.acquired) {
      await client.query('commit');
      return { expired: 0, invalid: 0, cursor };
    }
    const index = await client.query<{ ready: boolean }>(
      `select exists (
         select 1 from pg_index
         where indexrelid = to_regclass('policy_audit_entries_expiry_idx')
           and indrelid = to_regclass('policy_audit_entries')
           and indisvalid and indisready and indpred is null and indnatts = 2
           and pg_get_indexdef(indexrelid, 1, true) = 'expires_at'
           and pg_get_indexdef(indexrelid, 2, true) = 'id'
       ) as ready`,
    );
    if (!index.rows[0]?.ready) throw new Error('Policy Audit expiry index is required');

    const candidates = await client.query<PolicyAuditChainRow & { id: string; expiry_cursor: string }>(
      `select id, tenant_id, actor_id, action, decision, reason, context_json, write_source,
              request_id, source_ip, user_agent, prev_hash, entry_hash, entry_hash_version, created_at,
              expires_at::text as expiry_cursor
       from policy_audit_entries
       where expires_at <= statement_timestamp()
         and ($2::timestamptz is null or (expires_at, id) > ($2::timestamptz, $3::bigint))
       order by expires_at, id
       limit $1 for update skip locked`,
      [batchSize, cursor?.expiresAt ?? null, cursor?.id ?? null],
    );
    const ids = candidates.rows
      .filter((row) => verifyPolicyAuditChainBatch([row], row.prev_hash ?? '').invalidEntries === 0)
      .map((row) => row.id);
    if (ids.length) {
      const result = await client.query(
        `with expired as (
           delete from policy_audit_entries where id = any($1::bigint[])
           returning id, tenant_id, prev_hash, entry_hash, created_at
         )
         insert into policy_audit_expired_links (id, tenant_id, prev_hash, entry_hash, created_at)
         select id, tenant_id, prev_hash, entry_hash, created_at from expired`,
        [ids],
      );
      if (result.rowCount !== ids.length) throw new Error('Policy Audit expiry count changed');
    }
    await client.query('commit');
    const last = candidates.rows[candidates.rows.length - 1];
    // Revisit invalid entries on the next sweep without blocking later tenants.
    return {
      expired: ids.length,
      invalid: candidates.rows.length - ids.length,
      cursor: candidates.rows.length === batchSize && last
        ? { expiresAt: last.expiry_cursor, id: last.id }
        : undefined,
    };
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
