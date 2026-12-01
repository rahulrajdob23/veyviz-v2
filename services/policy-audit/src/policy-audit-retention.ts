import type { Pool } from 'pg';
import { type PolicyAuditChainRow, verifyPolicyAuditChainBatch } from './policy-audit-chain-integrity';

const batchSize = 500;

export async function cleanupExpiredPolicyAudit(pool: Pick<Pool, 'connect'>) {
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
      return { expired: 0, invalid: 0 };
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

    const candidates = await client.query<PolicyAuditChainRow & { id: string }>(
      `select id, tenant_id, actor_id, action, decision, reason, context_json, write_source,
              request_id, source_ip, user_agent, prev_hash, entry_hash, entry_hash_version, created_at
       from policy_audit_entries
       where expires_at <= statement_timestamp()
       order by expires_at, id
       limit $1 for update skip locked`,
      [batchSize],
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
    return { expired: ids.length, invalid: candidates.rows.length - ids.length };
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
