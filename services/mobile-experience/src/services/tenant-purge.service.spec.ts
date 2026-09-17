import { MobileExperienceTenantPurgeService } from './tenant-purge.service';

/**
 * The two collections this handler actually empties, restated on purpose — as `iam`'s reference
 * spec does — so ADDING a collection to the service without adding it here goes red rather than
 * silently walking a shorter list than the reply claims.
 */
const PURGED_COLLECTIONS = ['mobileNotifications', 'mobileNotificationReceipts'];

/**
 * A real in-memory collection, not a call-arg mock: `deleteMany({tenantId})` genuinely removes only
 * the matching rows. This is what makes the scoping test below a behavioural proof — a filter widened
 * to `{}` (or dropped) is caught by another tenant's row actually disappearing, not merely by an
 * argument assertion that a refactor could keep green while breaking the real query.
 */
class FakeTenantScopedModel<T extends { tenantId: string }> {
  rows: T[];
  constructor(rows: T[]) {
    this.rows = rows;
  }
  deleteMany(filter: { tenantId: string }) {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => row.tenantId !== filter.tenantId);
    const deletedCount = before - this.rows.length;
    return { exec: () => Promise.resolve({ deletedCount }) };
  }
}

function buildService(notifications: { tenantId: string }[], receipts: { tenantId: string }[]) {
  const notificationsModel = new FakeTenantScopedModel(notifications);
  const receiptsModel = new FakeTenantScopedModel(receipts);
  const service = new MobileExperienceTenantPurgeService(
    notificationsModel as never,
    receiptsModel as never,
  );
  return { service, notificationsModel, receiptsModel };
}

describe('mobile-experience.tenant.purge', () => {
  // MUTATION PROOF: widen `deleteMany({tenantId: scope})` to `deleteMany({})` (or drop the filter
  // entirely) and this goes red — tenant-b's rows are gone too, deleting another tenant's data is
  // the worst defect this contract exists to refuse.
  it('deletes only the target tenant, and another tenant survives', async () => {
    const { service, notificationsModel, receiptsModel } = buildService(
      [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }],
      [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }, { tenantId: 'tenant-b' }],
    );

    const result = await service.purgeTenant('tenant-a');

    expect(result).toEqual({
      ok: true,
      deleted: { mobileNotifications: 2, mobileNotificationReceipts: 1 },
    });
    // The other tenant's rows are untouched, in the actual store, not merely unasserted.
    expect(notificationsModel.rows).toEqual([{ tenantId: 'tenant-b' }]);
    expect(receiptsModel.rows).toEqual([{ tenantId: 'tenant-b' }, { tenantId: 'tenant-b' }]);
  });

  // MUTATION PROOF: drop an entry from the service's `PURGED_COLLECTIONS`/model pair and this goes
  // red on the reported key set — a collection silently left out of the reply while it still says `ok`.
  it('reports a key for every owned collection', async () => {
    const { service } = buildService([], []);

    const result = await service.purgeTenant('tenant-a');

    expect(result.ok).toBe(true);
    expect(Object.keys((result as { deleted: Record<string, number> }).deleted).sort()).toEqual(
      [...PURGED_COLLECTIONS].sort(),
    );
  });

  it('a second call against an already-purged tenant answers ok with zero counts', async () => {
    const { service } = buildService([{ tenantId: 'tenant-a' }], [{ tenantId: 'tenant-a' }]);

    await service.purgeTenant('tenant-a');
    const result = await service.purgeTenant('tenant-a');

    expect(result).toEqual({
      ok: true,
      deleted: { mobileNotifications: 0, mobileNotificationReceipts: 0 },
    });
  });

  it('refuses an empty tenant id rather than deleting unscoped', async () => {
    const { service, notificationsModel, receiptsModel } = buildService(
      [{ tenantId: 'tenant-a' }],
      [{ tenantId: 'tenant-a' }],
    );

    expect(await service.purgeTenant('   ')).toEqual({
      ok: false,
      reason: 'mobile_experience_purge_tenant_id_required',
    });
    expect(notificationsModel.rows).toHaveLength(1);
    expect(receiptsModel.rows).toHaveLength(1);
  });

  it('a store failure mid-walk is a terminal refusal, not a partial success', async () => {
    const { notificationsModel, receiptsModel } = buildService([], []);
    notificationsModel.deleteMany = () => ({
      exec: () => Promise.reject(new Error('connection lost')),
    });
    const service = new MobileExperienceTenantPurgeService(
      notificationsModel as never,
      receiptsModel as never,
    );

    expect(await service.purgeTenant('tenant-a')).toEqual({
      ok: false,
      reason: 'mobile_experience_purge_store_unavailable',
    });
  });
});
