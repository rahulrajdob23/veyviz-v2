import { ForbiddenException } from '@nestjs/common';
import { AlertsDomainService } from './alerts.service';

const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

beforeEach(() => {
  process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
});

afterAll(() => {
  process.env.INTERNAL_SERVICE_TOKEN = originalToken;
});

function execResult<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

/**
 * `deleteMany` records the filter it was called with, so the scoping assertions below check the
 * FILTER a real tenant purge sends, not merely that some `deleteMany` happened.
 */
function fakeModel(deletedCount: number) {
  return {
    deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })),
  };
}

function buildService(
  options: {
    alertModel?: ReturnType<typeof fakeModel>;
    alertTypeModel?: ReturnType<typeof fakeModel>;
    incidentChanges?: { purgeTenant: jest.Mock };
  } = {},
) {
  const alertModel = options.alertModel ?? fakeModel(0);
  const alertTypeModel = options.alertTypeModel ?? fakeModel(0);
  const service = new AlertsDomainService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    undefined,
    undefined,
    alertModel as any,
    alertTypeModel as any,
    options.incidentChanges as any,
  );
  return { service, alertModel, alertTypeModel };
}

describe('alerts.tenant.purge', () => {
  it('refuses a call with no internal token', async () => {
    const { service } = buildService();
    await expect(
      service.purgeTenant({ tenantId: 'tenant-a', purgeId: 'purge-1' } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a call with no tenantId', async () => {
    const { service } = buildService();
    await expect(
      service.purgeTenant({
        internalToken: 'internal-test-token',
        purgeId: 'purge-1',
      } as any),
    ).rejects.toThrow('tenantId is required');
  });

  // MUTATION PROOF: widen either filter to `{}` (or drop `tenantId` from it) and this goes RED —
  // another tenant's rows would be counted as this tenant's purge. `alerts.deleteMany` and
  // `alertTypes.deleteMany` are the whole invariant this handler exists to uphold.
  it('scopes every delete to the requesting tenant only, never another tenant', async () => {
    const { service, alertModel, alertTypeModel } = buildService({
      alertModel: fakeModel(3),
      alertTypeModel: fakeModel(1),
    });

    const result = await service.purgeTenant({
      internalToken: 'internal-test-token',
      tenantId: 'tenant-a',
      purgeId: 'purge-1',
    });

    expect(alertModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
    });
    expect(alertTypeModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
    });
    // Never a filter that could also match tenant-b's rows.
    expect(alertModel.deleteMany).not.toHaveBeenCalledWith({});
    expect(alertModel.deleteMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-b' }),
    );
    expect(result).toEqual({
      ok: true,
      deleted: { alerts: 3, alertTypes: 1 },
    });
  });

  // Coverage: the reply's `deleted` map must name exactly the collections
  // `TENANT_PURGE_OWNED_COLLECTIONS['alerts.tenant.purge']` declares — `['alerts', 'alertTypes']` —
  // or `readPurgeResult` on the tenancy driver refuses the whole reply as unreadable.
  it('reports a count for every owned collection, never a subset', async () => {
    const { service } = buildService();
    const result = await service.purgeTenant({
      internalToken: 'internal-test-token',
      tenantId: 'tenant-a',
      purgeId: 'purge-1',
    });
    expect(result.ok).toBe(true);
    expect(result.ok && Object.keys(result.deleted).sort()).toEqual([
      'alertTypes',
      'alerts',
    ]);
  });

  it('also clears the tenant change journal without changing the public purge result contract', async () => {
    const incidentChanges = {
      purgeTenant: jest.fn().mockResolvedValue({ events: 2, cursors: 1 }),
    };
    const { service } = buildService({ incidentChanges });
    const result = await service.purgeTenant({
      internalToken: 'internal-test-token',
      tenantId: 'tenant-a',
      purgeId: 'purge-1',
    });

    expect(incidentChanges.purgeTenant).toHaveBeenCalledWith('tenant-a');
    expect(result).toMatchObject({ deleted: { alerts: 0, alertTypes: 0 } });
    if (!result.ok) throw new Error('tenant purge failed');
    expect(Object.keys(result.deleted).sort()).toEqual([
      'alertTypes',
      'alerts',
    ]);
  });

  it('is idempotent: a second call against an already-purged tenant answers ok with zero counts', async () => {
    const { service } = buildService({
      alertModel: fakeModel(0),
      alertTypeModel: fakeModel(0),
    });
    const result = await service.purgeTenant({
      internalToken: 'internal-test-token',
      tenantId: 'tenant-a',
      purgeId: 'purge-1',
    });
    expect(result).toEqual({
      ok: true,
      deleted: { alerts: 0, alertTypes: 0 },
    });
  });

  it('refuses rather than claims success when the models are not wired', async () => {
    const service = new AlertsDomainService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const result = await service.purgeTenant({
      internalToken: 'internal-test-token',
      tenantId: 'tenant-a',
      purgeId: 'purge-1',
    });
    expect(result).toEqual({
      ok: false,
      reason: 'alerts_purge_service_not_wired',
    });
  });
});
