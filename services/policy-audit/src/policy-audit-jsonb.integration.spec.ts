import { randomUUID } from 'crypto';
import { Pool } from 'pg';
import { computePolicyAuditEntryHash } from './policy-audit-chain-integrity';
import { PolicyAuditRuntimeService } from './policy-audit-runtime.service';

// Opt-in: root supplies an owned local test database; never use the audit database URL.
const connectionString = process.env.POLICY_AUDIT_TEST_DB_URL;
(connectionString ? describe : describe.skip)(
  'policy audit real PostgreSQL JSONB integrity',
  () => {
    it('migrates legacy rows without rewriting hashes and persists verifiable v2 chains', async () => {
      const schema = `policy_audit_test_${randomUUID().replace(/-/g, '')}`;
      const admin = new Pool({ connectionString, max: 1 });
      let pool: Pool | undefined;
      let schemaCreated = false;
      const failures: unknown[] = [];
      const service = new PolicyAuditRuntimeService();
      try {
        await admin.query(`create schema ${schema}`);
        schemaCreated = true;
        pool = new Pool({ connectionString, max: 1, options: `-c search_path=${schema}` });
        Reflect.set(service, 'pool', pool);
        // The pre-version schema is migrated through the actual native schema owner.
        await pool.query(`create table policy_audit_entries (
        id bigserial primary key, tenant_id text not null, actor_id text not null,
        action text not null, decision text not null, reason text, context_json jsonb not null,
        write_source text not null, request_id text, source_ip text, user_agent text,
        prev_hash text, entry_hash text not null, expires_at timestamptz not null,
        created_at timestamptz not null)`);
        const fields = {
          tenantId: 'legacy',
          actorId: 'operator',
          action: 'legacy.record',
          decision: 'allow' as const,
          reason: '',
          context: { zz: 1, a: 2 },
          writeSource: 'policy-audit-service',
          requestId: '',
          sourceIp: '',
          userAgent: '',
          prevHash: '',
          recordedAt: '2026-01-01T00:00:00.000Z',
        };
        const legacyHash = computePolicyAuditEntryHash(fields);
        await pool.query(
          `insert into policy_audit_entries
        (tenant_id,actor_id,action,decision,context_json,write_source,entry_hash,expires_at,created_at)
        values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9)`,
          [
            fields.tenantId,
            fields.actorId,
            fields.action,
            fields.decision,
            JSON.stringify(fields.context),
            fields.writeSource,
            legacyHash,
            '2030-01-01T00:00:00Z',
            fields.recordedAt,
          ],
        );
        await Reflect.get(service, 'ensureSchema').call(service);
        await Reflect.get(service, 'ensureSchema').call(service);
        const migrated = (
          await pool.query('select entry_hash,entry_hash_version from policy_audit_entries')
        ).rows[0];
        expect(migrated).toEqual({ entry_hash: legacyHash, entry_hash_version: 1 });

        const input = {
          tenantId: 'v2',
          actorId: 'operator',
          action: 'camera.update',
          decision: 'allow' as const,
          context: {
            zz: { zz: true, a: null },
            a: [{ zz: 3, a: 1 }, undefined],
            omitted: undefined,
          },
        };
        await service.record(input);
        await service.record({
          ...input,
          context: { a: [{ a: 1, zz: 3 }, null], zz: { a: null, zz: true } },
        });
        expect(await service.verifyChain({ tenantId: 'v2' })).toEqual({
          status: 'valid',
          entriesChecked: 2,
          invalidEntries: 0,
        });
        expect(
          (await service.list({ tenantId: 'v2' })).data.every((row) => row.entryHashVersion === 2),
        ).toBe(true);
        const secondId = (
          await pool.query(
            "select id from policy_audit_entries where tenant_id='v2' order by created_at,id",
          )
        ).rows[1].id;
        const contextTamper = await pool.query(
          "update policy_audit_entries set context_json=jsonb_set(context_json,'{zz,a}','true') where id=$1 and tenant_id='v2'",
          [secondId],
        );
        expect(contextTamper.rowCount).toBe(1);
        expect((await service.verifyChain({ tenantId: 'v2' })).invalidEntries).toBe(1);

        await service.record({ ...input, tenantId: 'legacy' });
        const mixed = (
          await pool.query(
            "select entry_hash,prev_hash,entry_hash_version from policy_audit_entries where tenant_id='legacy' order by created_at,id",
          )
        ).rows;
        expect(mixed[0]).toMatchObject({ entry_hash: legacyHash, entry_hash_version: 1 });
        expect(mixed[1]).toMatchObject({ prev_hash: legacyHash, entry_hash_version: 2 });
        // JSONB changed v1 key order: retain and disclose the mismatch, never repair it.
        expect(await service.verifyChain({ tenantId: 'legacy' })).toEqual({
          status: 'invalid',
          entriesChecked: 2,
          invalidEntries: 1,
        });
        const linkTamper = await pool.query(
          "update policy_audit_entries set prev_hash='tampered' where tenant_id='legacy' and entry_hash_version=2",
        );
        expect(linkTamper.rowCount).toBe(1);
        expect((await service.verifyChain({ tenantId: 'legacy' })).invalidEntries).toBe(2);
      } catch (error) {
        failures.push(error);
      } finally {
        for (const close of [
          async () => {
            if (pool) await service.onModuleDestroy();
          },
          async () => {
            if (schemaCreated) await admin.query(`drop schema if exists ${schema} cascade`);
          },
          async () => {
            await admin.end();
          },
        ]) {
          try {
            await close();
          } catch (error) {
            failures.push(error);
          }
        }
      }
      if (failures.length) throw new AggregateError(failures, 'Audit JSONB test or cleanup failed');
    }, 30000);
  },
);
