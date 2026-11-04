import { OperationsLedgerTenantPurgeService } from './tenant-purge.service';

/**
 * Restated from `TENANT_PURGE_OWNED_COLLECTIONS['operations-ledger.tenant.purge']`
 * (`libs/contracts/src/tenancy-commands.ts`), same as the iam reference spec restates
 * `PURGED_COLLECTIONS`. Adding a collection to the service without adding it here goes red.
 */
const OWNED_COLLECTIONS = ['ledgerEvents', 'rules', 'contexts', 'evidenceHealth', 'ledgerReports', 'alertTriageTransitions', 'taskWorkflows', 'visits'];

function execResult<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

function collectionModels(deletedCount = 2) {
  return OWNED_COLLECTIONS.map(() => ({
    deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })),
  }));
}

function buildService(models = collectionModels()) {
  Object.assign(models[0], { db: { model: () => models[7] } });
  const triageProjection = { purgeTenant: jest.fn(async (tenantId: string) =>
    (await models[5].deleteMany({ tenantId }).exec()).deletedCount) };
  // Positional, in the same order `tenant-purge.service.ts` pairs against OWNED_COLLECTIONS --
  // written out rather than spread so a swap here would be visible in the diff.
  const service = new OperationsLedgerTenantPurgeService(
    models[0] as never,
    models[1] as never,
    models[2] as never,
    models[3] as never,
    models[4] as never,
    triageProjection as never,
    models[6] as never,
  );
  return { service, models, triageProjection };
}

describe('operations-ledger.tenant.purge', () => {
  // MUTATION PROOF: widen any of the five filters from `{ tenantId }` to `{}` (or to another
  // tenant's id) and this goes red -- every model must be called with EXACTLY the tenant it was
  // given, never a broader or different filter. Reproduced RED against the widened filter before
  // restoring: `git diff` shows the collection unmodified.
  it('scopes every delete to exactly the tenant it was given -- another tenant is never touched', async () => {
    const { service, models } = buildService();

    await service.purgeTenant('acme-corp');

    for (const model of models) {
      expect(model.deleteMany).toHaveBeenCalledTimes(1);
      expect(model.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-corp' });
      // Never called with a different tenant, an unscoped filter, or anything wider.
      expect(model.deleteMany).not.toHaveBeenCalledWith({});
      expect(model.deleteMany).not.toHaveBeenCalledWith({ tenantId: 'other-tenant' });
    }
  });

  // MUTATION PROOF: drop any entry from `tenantScopedModels()`'s pairing and this goes red on the
  // reported key set -- a collection silently left out of the purge while the reply still says ok.
  it('reports a count for exactly the declared owned collections, never fewer, never more', async () => {
    const { service } = buildService();

    const result = await service.purgeTenant('acme-corp');

    expect(result.ok).toBe(true);
    expect(Object.keys((result as { deleted: Record<string, number> }).deleted).sort()).toEqual(
      [...OWNED_COLLECTIONS].sort(),
    );
  });

  it('carries the real counts through, per collection', async () => {
    const models = OWNED_COLLECTIONS.map((_, index) => ({
      deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount: index + 1 })),
    }));
    const { service } = buildService(models);

    const result = await service.purgeTenant('acme-corp');

    expect(result).toEqual({
      ok: true,
      deleted: {
        ledgerEvents: 1,
        rules: 2,
        contexts: 3,
        evidenceHealth: 4,
        ledgerReports: 5,
        alertTriageTransitions: 6,
        taskWorkflows: 7,
        visits: 8,
      },
    });
  });

  // A re-drive (already purged, or a tenant that never wrote a row) must answer ok with zero
  // counts, not a failure -- that is what makes the purge chain safely resumable.
  it('is idempotent: a second call against an already-empty tenant answers ok with all zeros', async () => {
    const { service } = buildService(collectionModels(0));

    const result = await service.purgeTenant('acme-corp');

    expect(result).toEqual({
      ok: true,
      deleted: {
        ledgerEvents: 0,
        rules: 0,
        contexts: 0,
        evidenceHealth: 0,
        ledgerReports: 0,
        alertTriageTransitions: 0,
        taskWorkflows: 0,
        visits: 0,
      },
    });
  });

  // MUTATION PROOF: swallow the thrown error and return `{ok: true, deleted: {}}` instead of this
  // refusal, and this goes red -- a store failure mid-walk must never be reported as a purge that
  // happened, which is the exact hole `readPurgeResult` was written to close.
  it('a store failure mid-walk is a terminal refusal, not a fake success', async () => {
    const models = collectionModels();
    models[2].deleteMany = jest.fn().mockReturnValue({
      exec: jest.fn().mockRejectedValue(new Error('connection lost')),
    });
    const { service } = buildService(models);

    expect(await service.purgeTenant('acme-corp')).toEqual({
      ok: false,
      reason: 'operations_ledger_purge_store_unavailable',
    });
  });

  // A BLANK TENANT IS REFUSED HERE, NOT ONLY AT THE CALLER. `operations-ledger.service.ts`
  // `requireAuthorizedPayload` already answers TENANT_REQUIRED before this method is reached, so
  // this is defence in depth -- but it is the exact place where Mongoose's undefined-key stripping
  // would turn `deleteMany({ tenantId })` into `deleteMany({})`, which is every tenant's ledger.
  // MUTATION PROOF: drop the guard and this goes red on the models having been called.
  it.each(['', '   ', undefined])(
    'refuses the tenantId %p before touching any collection',
    async (tenantId) => {
      const { service, models } = buildService();

      const result = await service.purgeTenant(tenantId as never);

      expect(result).toEqual({ ok: false, reason: 'operations_ledger_purge_tenant_required' });
      for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
    },
  );
});
