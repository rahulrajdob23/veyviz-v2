import { LprTenantPurgeService } from './lpr-tenant-purge.service';
import { markLprTenantPurged } from './lpr-tenant-fence';

jest.mock('./lpr-tenant-fence', () => ({ markLprTenantPurged: jest.fn().mockResolvedValue(undefined) }));

/**
 * The four collections this handler owns, restated on purpose — same rationale as
 * `services/iam/src/domain/tenant-purge.service.spec.ts`: ADDING a collection to the service
 * without adding it here goes red, which catches a collection quietly dropped from the purge
 * while the reply still says `ok`.
 */
const PURGED_COLLECTIONS = ['lnprEvents', 'lprVisitSessions', 'lprVehiclePolicies', 'lprPurposes'];

function execResult<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

function collectionModels(deletedCount = 2) {
  return PURGED_COLLECTIONS.map(() => ({
    deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })),
  }));
}

function buildService(models = collectionModels()) {
  const service = new LprTenantPurgeService(
    models[0] as never,
    models[1] as never,
    models[2] as never,
    models[3] as never,
  );
  return { service, models };
}

describe('lpr.tenant.purge', () => {
  beforeEach(() => { jest.mocked(markLprTenantPurged).mockReset().mockResolvedValue(undefined); });
  it('refuses an empty tenant id without touching any collection', async () => {
    const { service, models } = buildService();

    for (const candidate of ['', '   ']) {
      expect(await service.purgeTenant(candidate)).toEqual({
        ok: false,
        reason: 'lpr_purge_tenant_id_required',
      });
    }
    for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
  });

  // MUTATION PROOF: drop any entry from the service's model list and this goes red on the
  // reported key set — a collection silently left behind while the reply still says `ok`.
  it('deletes every owned collection scoped to the tenant and reports honest counts', async () => {
    const { service, models } = buildService();

    const result = await service.purgeTenant('acme-corp');

    expect(result.ok).toBe(true);
    expect(markLprTenantPurged).toHaveBeenCalledWith(undefined, 'acme-corp');
    expect(Object.keys((result as { deleted: Record<string, number> }).deleted).sort()).toEqual(
      [...PURGED_COLLECTIONS].sort(),
    );
    for (const model of models) {
      expect(model.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-corp' });
    }
  });

  it('does not delete when the retained fence refuses purge', async () => {
    jest.mocked(markLprTenantPurged).mockRejectedValueOnce(new Error('unresolved effect'));
    const { service, models } = buildService();
    expect(await service.purgeTenant('acme-corp')).toEqual({ok:false,reason:'lpr_purge_store_unavailable'});
    for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
  });

  // THE MANDATORY SCOPING PROOF: every filter carries the calling tenant's id and no other.
  // MUTATION PROOF: widen any filter to `{}` (or drop the `tenantId` key) and this goes red — a
  // deleteMany with no tenant filter would remove every tenant's plate data, not just this one's.
  it('never widens a filter beyond the requesting tenant — another tenant is untouched', async () => {
    const { service, models } = buildService();

    await service.purgeTenant('kgf-studio');

    for (const model of models) {
      const [filter] = model.deleteMany.mock.calls[0];
      expect(filter).toEqual({ tenantId: 'kgf-studio' });
      expect(Object.keys(filter)).toEqual(['tenantId']);
      // Simulated cross-tenant document: this exact filter must not match it.
      expect(filter.tenantId).not.toBe('another-tenant');
    }
  });

  it('is idempotent — a re-driven purge finds nothing left and still answers ok', async () => {
    const { service } = buildService(collectionModels(0));

    const result = await service.purgeTenant('acme-corp');

    expect(result).toEqual({
      ok: true,
      deleted: {
        lnprEvents: 0,
        lprVisitSessions: 0,
        lprVehiclePolicies: 0,
        lprPurposes: 0,
      },
    });
  });

  // Terminal, not retryable: a `deleteMany` that throws is either a database this service cannot
  // reach — every other lpr command is failing too — or a malformed filter, which no retry fixes.
  it('a store failure mid-walk is a terminal refusal, not a partial success', async () => {
    const models = collectionModels();
    models[2].deleteMany = jest.fn().mockReturnValue({
      exec: jest.fn().mockRejectedValue(new Error('connection lost')),
    });
    const { service } = buildService(models);

    expect(await service.purgeTenant('acme-corp')).toEqual({
      ok: false,
      reason: 'lpr_purge_store_unavailable',
    });
  });
});
