import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { ForensicsDbService } from '../persistence/forensics-db.service';
import { FORENSICS_DB_MIGRATIONS } from '../persistence/forensics-migrations';
import { ForensicsStore } from '../services/forensics.store';
import { ForensicsDispatchOutboxStore } from './forensics-outbox.store';
import { ForensicsDispatchWorker } from '../workers/forensics-dispatch.worker';
import type { ForensicsSearchRecord } from '../services/forensics.types';

// Run only against a job-owned loopback PostgreSQL instance and disposable database.
const fixtureUrl = process.env.FORENSICS_TEST_POSTGRES_URL;
const integration = fixtureUrl ? describe : describe.skip;

integration('forensics dispatch PostgreSQL isolation', () => {
  const originalMode = process.env.AI_SERVICE_DEPLOYMENT_MODE;
  const originalTarget = process.env.FORENSICS_DISPATCH_TARGET;
  const schema = `e1_test_${randomBytes(12).toString('hex')}`;
  let admin: Pool;
  let pool: Pool;
  let createdSchema = false;
  let db: ForensicsDbService;
  let store: ForensicsStore;
  let outbox: ForensicsDispatchOutboxStore;

  beforeAll(async () => {
    const url = new URL(fixtureUrl!);
    if (url.protocol !== 'postgresql:' || url.hostname !== '127.0.0.1' || url.search || url.hash ||
        !/^\/veyviz_e1_test_[a-f0-9]{16,}$/.test(url.pathname)) {
      throw new Error('Forensics fixture requires a job-owned loopback database named veyviz_e1_test_<hex>');
    }
    admin = new Pool({ connectionString: fixtureUrl, max: 1 });
    const identity = await admin.query<{ db: string; raw_address: string; address: string }>(
      'SELECT current_database() AS db, inet_server_addr()::text AS raw_address, host(inet_server_addr()) AS address',
    );
    const actual = identity.rows[0];
    console.info(JSON.stringify({ kind: 'forensics-owned-fixture-identity',
      databaseMatches: actual?.db === url.pathname.slice(1), rawAddress: actual?.raw_address, host: actual?.address }));
    if (actual?.db !== url.pathname.slice(1) || actual?.address !== '127.0.0.1' ||
        !['127.0.0.1', '127.0.0.1/32'].includes(actual?.raw_address)) {
      throw new Error('Forensics fixture database or server identity mismatch');
    }
    await admin.query(`CREATE SCHEMA "${schema}"`);
    createdSchema = true;
    pool = new Pool({ connectionString: fixtureUrl, max: 4, options: `-c search_path=${schema}` });
    for (const migration of FORENSICS_DB_MIGRATIONS) {
      for (const statement of migration.statements) await pool.query(statement);
    }
    db = new ForensicsDbService();
    (db as unknown as { pool: Pool }).pool = pool;
    store = new ForensicsStore(db);
    outbox = new ForensicsDispatchOutboxStore(db, store);
    process.env.AI_SERVICE_DEPLOYMENT_MODE = 'cloud';
    process.env.FORENSICS_DISPATCH_TARGET = 'processor';
  }, 60_000);

  afterAll(async () => {
    if (originalMode === undefined) delete process.env.AI_SERVICE_DEPLOYMENT_MODE;
    else process.env.AI_SERVICE_DEPLOYMENT_MODE = originalMode;
    if (originalTarget === undefined) delete process.env.FORENSICS_DISPATCH_TARGET;
    else process.env.FORENSICS_DISPATCH_TARGET = originalTarget;
    if (pool) await pool.end();
    if (createdSchema) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    if (admin) await admin.end();
  });

  async function seed(suffix: string) {
    const now = new Date().toISOString();
    const person = { personId: `person-${suffix}`, personName: 'Test subject', faceUrl: 'https://example.com/face.jpg' };
    const source = { type: 'recording' as const, recordingId: `recording-${suffix}` };
    const search: ForensicsSearchRecord = {
      id: `search-${suffix}`, tenantId: 'e1-test', status: 'queued', createdAt: now, updatedAt: now,
      source, people: [person], tasks: [{ taskId: `task-${suffix}`, personId: person.personId,
        personName: person.personName, status: 'queued', internalStatus: 'dispatch_pending', submittedAt: now, updatedAt: now }],
      results: [], errors: [],
    };
    await outbox.persistSearchAndDispatches(search, [{ target: 'processor', tenantId: search.tenantId,
      searchId: search.id, taskId: search.tasks[0].taskId, source, person, callbackUrl: 'https://example.com/callback' }]);
    return search;
  }

  it('claims one durable job once across competing workers and holds expired ambiguity without resubmission', async () => {
    const search = await seed('competing');
    const competing = await Promise.all([outbox.claimDueDispatches(1, ['processor']), outbox.claimDueDispatches(1, ['processor'])]);
    const claims = competing.flat();
    expect(claims).toHaveLength(1);
    expect(claims[0].attemptCount).toBe(1);
    await db.query("UPDATE forensics_dispatch_attempts SET lease_until=NOW()-INTERVAL '1 second', next_attempt_at=NOW()-INTERVAL '1 second' WHERE outbox_id=$1", [claims[0].id]);
    const processor = { isEnabled: jest.fn(() => true), submitSearchTask: jest.fn() };
    const worker = new ForensicsDispatchWorker(outbox, { resolveProcessorEndpointUrl: jest.fn() } as never, processor as never, store);
    await worker.drainOnce();
    expect(processor.submitSearchTask).not.toHaveBeenCalled();
    expect(await outbox.claimDueDispatches(1, ['processor'])).toHaveLength(0);
    const row = await db.query<{ status: string; last_error: string }>(
      'SELECT status,last_error FROM forensics_dispatch_attempts WHERE outbox_id=$1', [claims[0].id],
    );
    expect(row.rows[0]).toEqual({ status: 'dead', last_error: 'processor_acceptance_unknown' });
    expect((await store.getSearch(search.tenantId, search.id))?.tasks[0].errorDetail).toMatchObject({
      code: 'processor_acceptance_unknown', retryable: false,
    });
  });

  it('rolls back accepted outbox state when the associated search update fails', async () => {
    const search = await seed('rollback');
    const [claim] = await outbox.claimDueDispatches(1, ['processor']);
    expect(claim).toBeDefined();
    await expect(outbox.markAccepted(claim, 'fixture-job', () => { throw new Error('fixture failure'); })).rejects.toThrow('fixture failure');
    const row = await db.query<{ status: string; external_job_id: string | null }>(
      'SELECT status,external_job_id FROM forensics_dispatch_attempts WHERE outbox_id=$1', [claim.id],
    );
    expect(row.rows[0]).toEqual({ status: 'processing', external_job_id: null });
    expect((await store.getSearch(search.tenantId, search.id))?.tasks[0].internalStatus).toBe('dispatch_pending');
  });
});
