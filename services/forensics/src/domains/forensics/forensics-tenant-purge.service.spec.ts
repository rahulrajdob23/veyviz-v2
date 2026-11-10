import { ForensicsTenantPurgeService } from './forensics-tenant-purge.service';

/**
 * The two collections `forensics.tenant.purge` owns, per
 * `TENANT_PURGE_OWNED_COLLECTIONS['forensics']` in `libs/contracts/src/tenancy-commands.ts`.
 * Restated here on purpose: `readPurgeResult` on the driver side refuses a success reply that does
 * not name every one of these, so a handler that quietly stops reporting one goes red here first.
 */
const authority = { send: jest.fn(async () => ({ allowed: true, authorizedUntil: Date.now() + 20000 })) };
const OWNED_COLLECTIONS = [
  'forensicsAiJobs',
  'forensicsAiNotices',
  'forensicsAiExecutionConfigs',
  'forensicsPhotoPolicies',
  'forensicsPhotoSubjects',
  'forensicsOutbox',
  'forensicsSearches',
];

/**
 * A tiny in-memory stand-in for the two tables this handler touches, wired to a `client.query` that
 * only understands the exact statements the service sends. Any query it does not recognise throws —
 * including a mutation that drops the `WHERE tenant_id = $1` clause — so this is a behavioural
 * scoping proof, not a string match: a filter-widening mutation either deletes across the tenant
 * boundary (caught by the row assertions below) or fails to match the fake's grammar and turns the
 * whole purge into a refusal (caught by the `ok` assertion).
 */
function makeFakeDb(input: {
  forensics_ai_jobs?: Array<{ tenant_id: string }>;
  forensics_ai_notices?: Array<{ tenant_id: string }>;
  forensics_ai_execution_configurations?: Array<{ tenant_id: string }>;
  forensics_dispatch_outbox: Array<{ tenant_id: string }>;
  forensics_searches: Array<{ tenant_id: string }>;
  forensics_photo_subjects?: Array<{ tenant_id: string }>;
  forensics_photo_policies?: Array<{ tenant_id: string }>;
}) {
  const rows = {
    forensics_ai_jobs: [] as Array<{ tenant_id: string }>,
    forensics_ai_notices: [] as Array<{ tenant_id: string }>,
    forensics_ai_execution_configurations: [] as Array<{ tenant_id: string }>,
    forensics_photo_subjects: [] as Array<{ tenant_id: string }>,
    forensics_photo_policies: [] as Array<{ tenant_id: string }>,
    ...input,
  };
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (normalized === 'SELECT record_json FROM forensics_photo_subjects WHERE tenant_id=$1 ORDER BY subject_ref FOR UPDATE')
      return { rows: rows.forensics_photo_subjects.filter(row => row.tenant_id === params[0]), rowCount: 0 };
    if (
      normalized.startsWith('SELECT pg_advisory_xact_lock') ||
      normalized.startsWith('INSERT INTO forensics_ai_tenant_fences') ||
      normalized === 'SELECT search_id FROM forensics_searches WHERE tenant_id=$1 ORDER BY search_id FOR UPDATE' ||
      normalized === 'SELECT search_id,task_id,task_json FROM forensics_search_tasks WHERE tenant_id=$1 ORDER BY task_id' ||
      normalized.startsWith('SELECT result_json AS media_json FROM forensics_search_results WHERE tenant_id=$1')
    )
      return { rows: [], rowCount: 0 };
    const match = normalized.match(
      /^DELETE FROM (forensics_ai_jobs|forensics_ai_notices|forensics_ai_execution_configurations|forensics_photo_subjects|forensics_photo_policies|forensics_dispatch_outbox|forensics_searches) WHERE tenant_id = \$1$/,
    );
    if (!match) {
      throw new Error(`unexpected query in test fake: ${normalized}`);
    }
    const table = match[1] as keyof typeof rows;
    const tenant = params[0];
    const before = rows[table];
    const kept = before.filter((row) => row.tenant_id !== tenant);
    const removed = before.length - kept.length;
    rows[table] = kept;
    return { rowCount: removed };
  });
  const db = {
    transaction: jest.fn(async (handler: (client: { query: typeof query }) => unknown) =>
      handler({ query }),
    ),
  };
  return { db, query, rows };
}

describe('forensics.tenant.purge', () => {
  it('holds tenant purge when a photo subject record is malformed', async () => {
    const { db, rows } = makeFakeDb({ forensics_dispatch_outbox: [], forensics_searches: [{ tenant_id: 'tenant-a' }],
      forensics_photo_subjects: [{ tenant_id: 'tenant-a' }] });
    const result = await new ForensicsTenantPurgeService(db as never, authority as never).purgeTenant('tenant-a', 'purge-test');
    expect(result).toMatchObject({ ok: false, reason: 'forensics_purge_store_or_media_unavailable' });
    expect(rows.forensics_searches).toHaveLength(1);
  });
  it('fences and removes AI jobs and notices only for the selected tenant', async () => {
    const { db, rows, query } = makeFakeDb({
      forensics_dispatch_outbox: [],
      forensics_searches: [],
      forensics_ai_jobs: [{ tenant_id: 'tenant-a' }, { tenant_id: 'tenant-b' }],
      forensics_ai_notices: [{ tenant_id: 'tenant-a' }, { tenant_id: 'tenant-b' }],
      forensics_ai_execution_configurations: [{ tenant_id: 'tenant-a' }, { tenant_id: 'tenant-b' }],
    });
    const result = await new ForensicsTenantPurgeService(db as never, authority as never).purgeTenant('tenant-a', 'purge-test');
    expect(result).toEqual({
      ok: true,
      deleted: {
        forensicsAiJobs: 1,
        forensicsAiNotices: 1,
        forensicsAiExecutionConfigs: 1,
        forensicsPhotoSubjects: 0,
        forensicsPhotoPolicies: 0,
        forensicsOutbox: 0,
        forensicsSearches: 0,
      },
    });
    expect(rows.forensics_ai_jobs).toEqual([{ tenant_id: 'tenant-b' }]);
    expect(rows.forensics_ai_notices).toEqual([{ tenant_id: 'tenant-b' }]);
    expect(rows.forensics_ai_execution_configurations).toEqual([{ tenant_id: 'tenant-b' }]);
    expect(query.mock.calls[0][0]).toContain('pg_advisory_xact_lock');
    expect(query.mock.calls[1][0]).toContain('INSERT INTO forensics_ai_tenant_fences');
  });
  it('deletes only the named tenant, in both owned tables, and leaves every other tenant untouched', async () => {
    const { db, rows } = makeFakeDb({
      forensics_dispatch_outbox: [
        { tenant_id: 'tenant-a' },
        { tenant_id: 'tenant-a' },
        { tenant_id: 'tenant-b' },
      ],
      forensics_searches: [
        { tenant_id: 'tenant-a' },
        { tenant_id: 'tenant-b' },
        { tenant_id: 'tenant-b' },
      ],
    });
    const service = new ForensicsTenantPurgeService(db as never, authority as never);

    const result = await service.purgeTenant('tenant-a', 'purge-test');

    expect(result).toEqual({
      ok: true,
      deleted: {
        forensicsAiJobs: 0,
        forensicsAiNotices: 0,
        forensicsAiExecutionConfigs: 0,
        forensicsPhotoSubjects: 0,
        forensicsPhotoPolicies: 0,
        forensicsOutbox: 2,
        forensicsSearches: 1,
      },
    });
    // ANOTHER TENANT'S ROWS SURVIVE. This is the one invariant above all the others.
    expect(rows.forensics_dispatch_outbox).toEqual([{ tenant_id: 'tenant-b' }]);
    expect(rows.forensics_searches).toEqual([{ tenant_id: 'tenant-b' }, { tenant_id: 'tenant-b' }]);
  });

  // MUTATION PROOF (applied by hand, run, reverted — not a permanent second test): widen either
  // DELETE to drop its `WHERE tenant_id = $1` clause and this test goes red — the fake's grammar no
  // longer matches, the transaction throws, and the handler answers `{ok:false}` instead of the
  // scoped counts above, rather than silently deleting across tenants.

  it("reports the exact owned collection set, matching TENANT_PURGE_OWNED_COLLECTIONS['forensics']", async () => {
    const { db } = makeFakeDb({
      forensics_dispatch_outbox: [{ tenant_id: 'tenant-a' }],
      forensics_searches: [],
    });
    const service = new ForensicsTenantPurgeService(db as never, authority as never);

    const result = await service.purgeTenant('tenant-a', 'purge-test');

    expect(result.ok).toBe(true);
    expect(Object.keys((result as { deleted: Record<string, number> }).deleted).sort()).toEqual(
      [...OWNED_COLLECTIONS].sort(),
    );
  });

  it('is idempotent: a re-drive against an already-purged tenant answers ok with all-zero counts', async () => {
    const { db } = makeFakeDb({
      forensics_dispatch_outbox: [{ tenant_id: 'tenant-a' }],
      forensics_searches: [{ tenant_id: 'tenant-a' }],
    });
    const service = new ForensicsTenantPurgeService(db as never, authority as never);

    const first = await service.purgeTenant('tenant-a', 'purge-test');
    const second = await service.purgeTenant('tenant-a', 'purge-test');

    expect(first).toEqual({
      ok: true,
      deleted: {
        forensicsAiJobs: 0,
        forensicsAiNotices: 0,
        forensicsAiExecutionConfigs: 0,
        forensicsPhotoSubjects: 0,
        forensicsPhotoPolicies: 0,
        forensicsOutbox: 1,
        forensicsSearches: 1,
      },
    });
    // ALL-ZERO IS A LEGITIMATE SUCCESS, not a fault: nothing was left to find.
    expect(second).toEqual({
      ok: true,
      deleted: {
        forensicsAiJobs: 0,
        forensicsAiNotices: 0,
        forensicsAiExecutionConfigs: 0,
        forensicsPhotoSubjects: 0,
        forensicsPhotoPolicies: 0,
        forensicsOutbox: 0,
        forensicsSearches: 0,
      },
    });
  });

  it('refuses rather than deletes when the tenant id is missing', async () => {
    const { db, query } = makeFakeDb({ forensics_dispatch_outbox: [], forensics_searches: [] });
    const service = new ForensicsTenantPurgeService(db as never, authority as never);

    await expect(service.purgeTenant('  ')).resolves.toEqual({
      ok: false,
      reason: 'forensics_purge_tenant_id_required',
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('is a terminal refusal, not a fake success, when the store throws mid-transaction', async () => {
    const db = {
      transaction: jest.fn(async () => {
        throw new Error('connection lost');
      }),
    };
    const service = new ForensicsTenantPurgeService(db as never, authority as never);

    await expect(service.purgeTenant('tenant-a', 'purge-test')).resolves.toEqual({
      ok: false,
      reason: 'forensics_purge_store_or_media_unavailable',
      retryable: true,
    });
  });
});


describe('Forensics purge authority', () => {
  it('does not read or mutate SQL without a current persisted operator proof', async () => {
    const { db, query } = makeFakeDb({ forensics_dispatch_outbox: [], forensics_searches: [] });
    const denied = { send: jest.fn(async () => ({ allowed: false })) };
    expect(await new ForensicsTenantPurgeService(db as never, denied as never).purgeTenant('tenant-a', 'purge-denied'))
      .toEqual({ ok: false, reason: 'forensics_purge_not_authorized', retryable: true });
    expect(query).not.toHaveBeenCalled();
  });
});
