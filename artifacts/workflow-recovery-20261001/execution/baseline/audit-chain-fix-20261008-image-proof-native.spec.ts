import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Pool, type PoolClient } from 'pg';
const { PolicyAuditRuntimeService } = require('./audit-chain-fix-20261008-image-proof-extract/dist/policy-audit-runtime.service.js');
const { archiveOwnedSchema } = require('./audit-chain-fix-20261008-image-proof-archive.cjs');

const connectionString = process.env.POLICY_AUDIT_TEST_DB_URL;
(connectionString ? describe : describe.skip)('policy audit native append order', () => {
  it('keeps delayed concurrent writers chronological when the clock moves backward', async () => {
    const target = new URL(connectionString!);
    expect(target.hostname).toBe('127.0.0.1');
    expect(target.port).toBe('51470');
    expect(target.pathname).toBe('/workflow_forensics_root');
    const schema = 'policy_audit_test_' + randomUUID().replace(/-/g, '');
    expect(schema).toMatch(/^policy_audit_test_[a-f0-9]{32}$/);
    const admin = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000 });
    let pool: Pool | undefined;
    let created = false;
    let releaseFirst = () => {};
    let first: Promise<unknown> | undefined;
    const failures: unknown[] = [];
    const receipt: Record<string, unknown> = {
      schema,
      target: '127.0.0.1:51470/workflow_forensics_root',
    };
    const service = new PolicyAuditRuntimeService();
    try {
      expect(
        (
          await admin.query('select count(*)::int as n from pg_namespace where nspname=$1', [
            schema,
          ])
        ).rows[0].n,
      ).toBe(0);
      await admin.query('create schema ' + schema);
      created = true;
      pool = new Pool({
        connectionString,
        max: 3,
        connectionTimeoutMillis: 5000,
        options: '-c search_path=' + schema,
      });
      expect((await pool.query('select current_schema() as schema')).rows[0].schema).toBe(schema);
      Reflect.set(service, 'pool', pool);
      await Reflect.get(service, 'ensureSchema').call(service);
      let enteredFirst = () => {};
      const entered = new Promise<void>((resolve) => {
        enteredFirst = resolve;
      });
      const paused = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      const lock = Reflect.get(service, 'lockTenantAuditChain').bind(service);
      let lockCalls = 0;
      Reflect.set(service, 'lockTenantAuditChain', async (client: PoolClient, tenantId: string) => {
        if (++lockCalls === 1) {
          enteredFirst();
          await paused;
        }
        await lock(client, tenantId);
      });
      jest.useFakeTimers({
        doNotFake: [
          'nextTick',
          'setImmediate',
          'setTimeout',
          'setInterval',
          'performance',
          'hrtime',
          'queueMicrotask',
        ],
      });
      const base = Date.parse('2026-10-08T00:00:00.000Z');
      jest.setSystemTime(base);
      const input = {
        tenantId: 'owned-concurrency',
        actorId: 'synthetic-test',
        action: 'test.append',
        decision: 'allow' as const,
      };
      first = service.record({ ...input, requestId: 'delayed' });
      await entered;
      jest.setSystemTime(base + 13);
      await service.record({ ...input, requestId: 'later-first' });
      jest.setSystemTime(base);
      releaseFirst();
      await first;
      await service.record({ ...input, requestId: 'backward-clock' });
      const rows = (await pool.query('select * from policy_audit_entries order by created_at,id'))
        .rows;
      const chain = await service.verifyChain({ tenantId: input.tenantId });
      receipt.syntheticRows = rows;
      receipt.chain = chain;
      receipt.lockCalls = lockCalls;
      if (process.env.POLICY_AUDIT_APPEND_ORDER_RECEIPT)
        writeFileSync(
          process.env.POLICY_AUDIT_APPEND_ORDER_RECEIPT + '.rows.json',
          JSON.stringify(receipt, null, 2) + '\n',
          { flag: 'wx' },
        );
      expect(chain).toEqual({ status: 'valid', entriesChecked: 3, invalidEntries: 0 });
      expect(rows.map((row) => row.request_id)).toEqual([
        'later-first',
        'delayed',
        'backward-clock',
      ]);
      expect(rows.map((row) => row.created_at.toISOString())).toEqual([
        '2026-10-08T00:00:00.013Z',
        '2026-10-08T00:00:00.014Z',
        '2026-10-08T00:00:00.015Z',
      ]);
      expect(
        rows.every((row) => row.expires_at.getTime() - row.created_at.getTime() === 365 * 86400000),
      ).toBe(true);
    } catch (error) {
      failures.push(error);
    } finally {
      jest.useRealTimers();
      releaseFirst();
      if (first) await first.catch((error) => failures.push(error));
      for (const close of [
        async () => {
          if (pool) {
            await service.onModuleDestroy();
            receipt.poolClosed = true;
          }
        },
        async () => {
          if (created) {
            if (!/^policy_audit_test_[a-f0-9]{32}$/.test(schema)) throw Error('owned_schema_guard');
            receipt.schemaArchive = await archiveOwnedSchema(admin, schema);
            await admin.query('drop schema ' + schema + ' cascade');
            receipt.schemaAbsent =
              (
                await admin.query('select count(*)::int as n from pg_namespace where nspname=$1', [
                  schema,
                ])
              ).rows[0].n === 0;
            expect(receipt.schemaAbsent).toBe(true);
          }
        },
        async () => {
          await admin.end();
          receipt.adminClosed = true;
        },
      ]) {
        try {
          await close();
        } catch (error) {
          failures.push(error);
        }
      }
      if (process.env.POLICY_AUDIT_APPEND_ORDER_RECEIPT)
        writeFileSync(
          process.env.POLICY_AUDIT_APPEND_ORDER_RECEIPT,
          JSON.stringify(receipt, null, 2) + '\n',
          { flag: 'wx' },
        );
    }
    if (failures.length)
      throw new AggregateError(failures, 'Native append order or owned cleanup failed');
  }, 30000);
});
