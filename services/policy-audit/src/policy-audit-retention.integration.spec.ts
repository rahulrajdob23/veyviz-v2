import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { cleanupExpiredPolicyAudit } from './policy-audit-retention';
import { PolicyAuditRuntimeService } from './policy-audit-runtime.service';

const connection = process.env.POLICY_AUDIT_RETENTION_TEST_DB_URL;

(connection ? describe : describe.skip)('Policy Audit PostgreSQL retention', () => {
  it('expires only eligible payloads, preserves mixed-policy chains and rolls back a failed move', async () => {
    const target = new URL(connection!);
    expect(['127.0.0.1', 'policy-audit-retention-postgres']).toContain(target.hostname);
    expect(target.pathname).toBe('/policy_audit_retention_fixture');
    const schema = 'policy_audit_retention_test_' + randomUUID().replace(/-/g, '');
    const admin = new Pool({ connectionString: connection });
    const pool = new Pool({ connectionString: connection, options: '-c search_path=' + schema });
    const service = new PolicyAuditRuntimeService();
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now');
    const originalRetention = process.env.POLICY_AUDIT_RETENTION_DAYS;
    delete process.env.POLICY_AUDIT_RETENTION_DAYS;
    let schemaCreated = false;
    try {
      await admin.query('create schema ' + schema);
      schemaCreated = true;
      Reflect.set(service, 'pool', pool);
      await Reflect.get(service, 'ensureSchema').call(service);
      const record = async (tenantId: string, requestId: string, ageDays: number) => {
        clock.mockReturnValue(now - ageDays * 86_400_000);
        await service.record({ tenantId, requestId, actorId: 'fixture', action: 'fixture.test',
          decision: 'allow', context: { synthetic: requestId } });
      };
      await record('mixed', 'old-policy', 180);
      await pool.query(`update policy_audit_entries set expires_at = created_at + interval '365 days'
                        where request_id = 'old-policy'`);
      await record('mixed', 'due', 120);
      await record('mixed', 'fresh', 8);
      await record('only', 'only-due', 120);
      await record('corrupt', 'corrupt-due', 120);
      await pool.query(`update policy_audit_entries set context_json = '{}' where tenant_id = 'corrupt'`);
      const horizon = await pool.query<{ days: number }>(
        "select extract(day from expires_at - created_at)::int as days from policy_audit_entries where request_id = 'due'",
      );
      expect(horizon.rows[0].days).toBe(90);
      await expect(cleanupExpiredPolicyAudit(pool)).rejects.toThrow('expiry index');
      await pool.query(readFileSync(join(__dirname, '../migrations/001_expiry_index.sql'), 'utf8'));
      await pool.query('alter table policy_audit_expired_links add constraint fixture_block check (id < 0)');
      await expect(cleanupExpiredPolicyAudit(pool)).rejects.toThrow('fixture_block');
      expect((await service.list({ tenantId: 'mixed' })).data).toHaveLength(3);
      await pool.query('alter table policy_audit_expired_links drop constraint fixture_block');
      const batches = await Promise.all([cleanupExpiredPolicyAudit(pool), cleanupExpiredPolicyAudit(pool)]);
      expect(batches.reduce((sum, batch) => sum + batch.expired, 0)).toBe(2);
      expect(batches.some((batch) => batch.invalid === 1)).toBe(true);

      expect((await service.list({ tenantId: 'mixed' })).data.map((row) => row.requestId)).toEqual(['fresh', 'old-policy']);
      expect((await service.list({ tenantId: 'corrupt' })).data).toHaveLength(1);
      expect(await service.verifyChain({ tenantId: 'mixed' })).toEqual({
        status: 'valid', entriesChecked: 3, invalidEntries: 0, expiredLinksChecked: 1,
      });
      expect((await service.verifyChain({ tenantId: 'corrupt' })).status).toBe('invalid');
      await record('only', 'after-cleanup', 0);
      expect(await service.verifyChain({ tenantId: 'only' })).toEqual({
        status: 'valid', entriesChecked: 2, invalidEntries: 0, expiredLinksChecked: 1,
      });
      await pool.query(`update policy_audit_expired_links set prev_hash = repeat('0', 64) where tenant_id = 'mixed'`);
      expect((await service.verifyChain({ tenantId: 'mixed' })).status).toBe('invalid');

      await pool.query(`insert into policy_audit_entries
        (tenant_id, actor_id, action, decision, write_source, entry_hash, expires_at, created_at)
        select 'quarantined', 'fixture', 'fixture.test', 'allow', 'fixture',
               repeat('0', 64), now() - interval '500 days', now() - interval '501 days'
        from generate_series(1, 500)`);
      await record('due-after-corrupt', 'later-tenant', 120);
      const head = await cleanupExpiredPolicyAudit(pool);
      expect(head).toMatchObject({ expired: 0, invalid: 500, cursor: expect.any(Object) });
      const tail = await cleanupExpiredPolicyAudit(pool, head.cursor);
      expect(tail).toEqual({ expired: 1, invalid: 1, cursor: undefined });
      expect((await service.list({ tenantId: 'quarantined' })).data).not.toHaveLength(0);
    } finally {
      clock.mockRestore();
      if (originalRetention === undefined) delete process.env.POLICY_AUDIT_RETENTION_DAYS;
      else process.env.POLICY_AUDIT_RETENTION_DAYS = originalRetention;
      try {
        await pool.end();
        if (schemaCreated) await admin.query('drop schema ' + schema + ' cascade');
      } finally {
        await admin.end();
      }
    }
  }, 20_000);
});
