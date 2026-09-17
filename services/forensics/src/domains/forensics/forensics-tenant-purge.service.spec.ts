import { ForensicsTenantPurgeService } from './forensics-tenant-purge.service';

/**
 * The two collections `forensics.tenant.purge` owns, per
 * `TENANT_PURGE_OWNED_COLLECTIONS['forensics']` in `libs/contracts/src/tenancy-commands.ts`.
 * Restated here on purpose: `readPurgeResult` on the driver side refuses a success reply that does
 * not name every one of these, so a handler that quietly stops reporting one goes red here first.
 */
const OWNED_COLLECTIONS = ['forensicsOutbox', 'forensicsSearches'];

/**
 * A tiny in-memory stand-in for the two tables this handler touches, wired to a `client.query` that
 * only understands the exact statements the service sends. Any query it does not recognise throws —
 * including a mutation that drops the `WHERE tenant_id = $1` clause — so this is a behavioural
 * scoping proof, not a string match: a filter-widening mutation either deletes across the tenant
 * boundary (caught by the row assertions below) or fails to match the fake's grammar and turns the
 * whole purge into a refusal (caught by the `ok` assertion).
 */
function makeFakeDb(rows: {
  forensics_dispatch_outbox: Array<{ tenant_id: string }>;
  forensics_searches: Array<{ tenant_id: string }>;
}) {
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    const match = normalized.match(
      /^DELETE FROM (forensics_dispatch_outbox|forensics_searches) WHERE tenant_id = \$1$/,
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
    const service = new ForensicsTenantPurgeService(db as never);

    const result = await service.purgeTenant('tenant-a');

    expect(result).toEqual({
      ok: true,
      deleted: { forensicsOutbox: 2, forensicsSearches: 1 },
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
    const service = new ForensicsTenantPurgeService(db as never);

    const result = await service.purgeTenant('tenant-a');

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
    const service = new ForensicsTenantPurgeService(db as never);

    const first = await service.purgeTenant('tenant-a');
    const second = await service.purgeTenant('tenant-a');

    expect(first).toEqual({ ok: true, deleted: { forensicsOutbox: 1, forensicsSearches: 1 } });
    // ALL-ZERO IS A LEGITIMATE SUCCESS, not a fault: nothing was left to find.
    expect(second).toEqual({ ok: true, deleted: { forensicsOutbox: 0, forensicsSearches: 0 } });
  });

  it('refuses rather than deletes when the tenant id is missing', async () => {
    const { db, query } = makeFakeDb({ forensics_dispatch_outbox: [], forensics_searches: [] });
    const service = new ForensicsTenantPurgeService(db as never);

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
    const service = new ForensicsTenantPurgeService(db as never);

    await expect(service.purgeTenant('tenant-a')).resolves.toEqual({
      ok: false,
      reason: 'forensics_purge_store_unavailable',
    });
  });
});
