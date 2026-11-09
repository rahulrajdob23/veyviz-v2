import {
  TENANT_PURGE_DELEGATED_MARKER,
  TENANT_PURGE_OWNED_COLLECTIONS,
  TENANT_PURGE_UNCONFIGURED_MARKER,
} from '@veyviz/contracts';
import { TenantPurgeService } from './tenant-purge.service';

/**
 * The collections topology empties with a `tenantId` filter, in the order the service walks them.
 *
 * RESTATED HERE ON PURPOSE, against the rule that a restated list goes stale: it cannot go stale
 * silently, because the service reports the names it deleted from and every assertion below compares
 * this list to that report. Adding a collection to the service without adding it here goes red, which
 * is the direction that matters â€” a collection quietly dropped from the purge while the reply still
 * says `ok` is this repository's most expensive recurring defect.
 */
const TENANT_FILTERED_COLLECTIONS = [
  'agents',
  'cameras',
  'sites',
  'site_operator_fact_configurations',
  'zones',
  'cameraCalibrations',
  'aiRuleCriteria',
  'aiSyncReports',
  'topologySyncEvents',
  'drawingGeometryRevisions',
  'measurementBindingRevisions',
  'drawingRuleRevisions',
  'measurementConfigProjectionOutbox',
  'taxonomyFences',
  'cameraCalibrationAssignmentReadiness',
  'supervisionConfigurationHeads',
  'supervisionConfigurationRevisions',
  'cameraCalibrationFrames',
  'policyLocationHeads',
  'policyLocationRevisions',
  'generic_camera_scope_heads',
  'generic_camera_scope_commands',
];

/**
 * `sync_counters` is filtered on `_id`, not on `tenantId`, because the model has no `tenantId` field
 * â€” the tenant is encoded in the key as `tenant:<tenantId>:topology`. Held apart from the list above
 * so the two filters cannot be asserted as if they were one.
 */
/**
 * BOTH counter rows. pack-14 Phase B gave the measurement-config projection its own sequence, and a
 * purge that deletes one id and not the other leaves a row keyed to a customer who no longer exists
 * â€” reporting a count that looks correct, because the count it reports is of the row it did delete.
 */
const SYNC_COUNTER_IDS = ['tenant:tenant-a:topology', 'tenant:tenant-a:measurement-config', 'tenant:tenant-a:generic-camera-confirm'];

/** What the runtime-config owner reports back, relayed unedited. See the service header. */
const DELEGATED_COLLECTIONS = [
  'runtimeConfigTopologySnapshots',
  'runtimeConfigCameraStreamPolicies',
  'runtimeConfigStreamPolicyOutbox',
];

function execResult<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

function deletingModel(deletedCount: number) {
  return { deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })) };
}

function runtimeConfigReturning(deletedCount: number) {
  return {
    purgeTenant: jest.fn().mockResolvedValue({
      ok: true,
      deleted: Object.fromEntries(DELEGATED_COLLECTIONS.map((name) => [name, deletedCount])),
    }),
  };
}

function buildService({
  deletedCount = 2,
  counterCount = 1,
  runtimeConfig = runtimeConfigReturning(1),
  authority = { purgeState: jest.fn(async (tenantId: string) => ({ version: 1, tenantId, generation: 1, purgedAt: 1234 })) },
  commands = { markTenantPurged: jest.fn().mockResolvedValue(undefined) },
}: {
  deletedCount?: number;
  counterCount?: number;
  runtimeConfig?: { purgeTenant: jest.Mock };
  authority?: { purgeState: jest.Mock };
  commands?: { markTenantPurged: jest.Mock };
} = {}) {
  const models = TENANT_FILTERED_COLLECTIONS.map(() => deletingModel(deletedCount));
  const syncCounters = deletingModel(counterCount);
  // Positional, not spread: the constructor takes named models and a spread of an array cannot
  // satisfy a fixed arity. Written out so the ORDER is visible here too â€” it is the order the service
  // pairs against its own collection list, and a swap would make the reported counts name the wrong
  // collection while every assertion still passed.
  const service = new TenantPurgeService(
    models[0] as never,
    models[1] as never,
    models[2] as never,
    models[3] as never,
    models[4] as never,
    models[5] as never,
    models[6] as never,
    models[7] as never,
    models[8] as never,
    models[9] as never,
    models[10] as never,
    models[11] as never,
    models[12] as never,
    syncCounters as never,
    runtimeConfig as never,
    models[13] as never,
    models[14] as never,
    models[15] as never,
    models[16] as never,
    models[17] as never,
    models[18] as never,
    models[19] as never,
    models[20] as never,
    models[21] as never,
    authority as never,
    commands as never,
  );
  return { service, models, syncCounters, runtimeConfig, authority, commands };
}

function deletedOf(result: unknown) {
  return (result as { deleted: Record<string, number> }).deleted;
}

describe('topology.tenant.purge', () => {
  // The point of the 2026-08-18 re-assignment: topology now accounts for the two sync collections
  // that were misfiled under `runtime-config`, and for the three that authority delegates to it. If
  // this diverges, `readPurgeResult` refuses the reply on the live cell as unreadable.
  it('reports exactly the collections the contract declares for this command', async () => {
    const { service } = buildService();

    const result = await service.purgeTenant('acme-corp');

    expect(result.ok).toBe(true);
    expect(Object.keys(deletedOf(result)).sort()).toEqual(
      [...TENANT_PURGE_OWNED_COLLECTIONS['topology.tenant.purge']].sort(),
    );
    expect(Object.keys(deletedOf(result)).sort()).toEqual(
      [...TENANT_FILTERED_COLLECTIONS, 'syncCounters', 'generic_camera_scope_tenant_guards', ...DELEGATED_COLLECTIONS].sort(),
    );
    expect(deletedOf(result).generic_camera_scope_tenant_guards).toBe(0);
  });

  it.each([
    ['missing tombstone', { version: 1, tenantId: 'tenant-a', generation: 1, purgedAt: null }, 'topology_purge_alerts_tombstone_missing'],
    ['foreign proof', { version: 1, tenantId: 'tenant-b', generation: 1, purgedAt: 1234 }, 'topology_purge_alerts_state_unavailable'],
    ['malformed proof', { version: 1, tenantId: 'tenant-a', generation: 1, purgedAt: '1234' }, 'topology_purge_alerts_state_unavailable'],
  ])('refuses %s before any deletion', async (_name, proof, reason) => {
    const { service, models, syncCounters, runtimeConfig, commands } = buildService({ authority: { purgeState: jest.fn().mockResolvedValue(proof) } });
    expect(await service.purgeTenant('tenant-a')).toEqual({ ok: false, reason, retryable: true });
    for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
    expect(syncCounters.deleteMany).not.toHaveBeenCalled();
    expect(commands.markTenantPurged).not.toHaveBeenCalled();
    expect(runtimeConfig.purgeTenant).not.toHaveBeenCalled();
  });

  it('fails closed on unavailable Alerts owner or local fence before deleting anything', async () => {
    for (const overrides of [
      { authority: { purgeState: jest.fn().mockRejectedValue(new Error('unavailable')) } },
      { commands: { markTenantPurged: jest.fn().mockRejectedValue(new Error('unavailable')) } },
    ]) {
      const { service, models, syncCounters, runtimeConfig } = buildService(overrides);
      expect((await service.purgeTenant('tenant-a')).ok).toBe(false);
      for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
      expect(syncCounters.deleteMany).not.toHaveBeenCalled();
      expect(runtimeConfig.purgeTenant).not.toHaveBeenCalled();
    }
  });

  it('checks the Alerts tombstone and commits the local fence before any owned cleanup', async () => {
    const { service, models, syncCounters, authority, commands } = buildService();
    expect((await service.purgeTenant('tenant-a')).ok).toBe(true);
    expect(authority.purgeState).toHaveBeenCalledWith('tenant-a');
    expect(commands.markTenantPurged).toHaveBeenCalledWith('tenant-a');
    expect(authority.purgeState.mock.invocationCallOrder[0]).toBeLessThan(commands.markTenantPurged.mock.invocationCallOrder[0]);
    for (const model of [...models, syncCounters]) expect(commands.markTenantPurged.mock.invocationCallOrder[0]).toBeLessThan(model.deleteMany.mock.invocationCallOrder[0]);
  });

  it('old direct constructors without the new owner dependencies cannot delete', async () => {
    const { models, syncCounters, runtimeConfig } = buildService();
    const service = Reflect.construct(TenantPurgeService, [...models.slice(0, 13), syncCounters, runtimeConfig]) as TenantPurgeService;
    expect(await service.purgeTenant('tenant-a')).toEqual({ ok: false, reason: 'topology_purge_alerts_state_unavailable', retryable: true });
    for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
    expect(syncCounters.deleteMany).not.toHaveBeenCalled();
    expect(runtimeConfig.purgeTenant).not.toHaveBeenCalled();
  });

  it('refuses an empty tenant id without touching any collection or the delegate', async () => {
    const { service, models, syncCounters, runtimeConfig } = buildService();

    expect(await service.purgeTenant('   ')).toEqual({
      ok: false,
      reason: 'topology_purge_tenant_id_required',
    });
    for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
    expect(syncCounters.deleteMany).not.toHaveBeenCalled();
    expect(runtimeConfig.purgeTenant).not.toHaveBeenCalled();
  });

  // SCOPING, mandatory: the one invariant above all is that a delete filter can never reach another
  // tenant's rows. Every call is asserted to carry the EXACT tenant id and nothing broader â€” a
  // filter of `{}` or a filter keyed on the wrong field would delete every tenant's rows and this
  // assertion is what catches it.
  it('scopes every delete to exactly the requested tenant, leaving another tenant untouched', async () => {
    const { service, models, runtimeConfig } = buildService();

    await service.purgeTenant('tenant-a');

    for (const model of models) {
      expect(model.deleteMany).toHaveBeenCalledTimes(1);
      const filter = model.deleteMany.mock.calls[0][0];
      expect(filter).toEqual({ tenantId: 'tenant-a' });
      // A filter object with exactly one key and that key `tenantId` cannot also match `tenant-b`'s
      // rows â€” asserted structurally rather than by running a second tenant through the same mock,
      // which would prove nothing since the mock does not filter.
      expect(Object.keys(filter)).toEqual(['tenantId']);
    }
    expect(runtimeConfig.purgeTenant).toHaveBeenCalledWith('tenant-a');
  });

  it('removes only the requested tenant calibration frame bytes and preserves the other tenant on retry', async () => {
    const { service, models } = buildService();
    const frames = [{ tenantId: 'tenant-a', imageBase64: 'cHJpdmF0ZS1h' }, { tenantId: 'tenant-b', imageBase64: 'cHJpdmF0ZS1i' }];
    const frameModel = models[TENANT_FILTERED_COLLECTIONS.indexOf('cameraCalibrationFrames')];
    frameModel.deleteMany.mockImplementation((filter: { tenantId: string }) => ({ exec: jest.fn(async () => {
      const before = frames.length;
      for (let index = frames.length - 1; index >= 0; index--) if (frames[index].tenantId === filter.tenantId) frames.splice(index, 1);
      return { deletedCount: before - frames.length };
    }) }));
    expect(frames).toHaveLength(2);
    const first = await service.purgeTenant('tenant-a');
    expect(first.ok).toBe(true); expect(deletedOf(first).cameraCalibrationFrames).toBe(1);
    expect(frames).toEqual([{ tenantId: 'tenant-b', imageBase64: 'cHJpdmF0ZS1i' }]);
    const again = await service.purgeTenant('tenant-a');
    expect(again.ok).toBe(true); expect(deletedOf(again).cameraCalibrationFrames).toBe(0);
    expect(frames).toEqual([{ tenantId: 'tenant-b', imageBase64: 'cHJpdmF0ZS1i' }]);
  });

  it('refuses completion when private calibration frame deletion fails', async () => {
    const { service, models, runtimeConfig } = buildService();
    const frameModel = models[TENANT_FILTERED_COLLECTIONS.indexOf('cameraCalibrationFrames')];
    frameModel.deleteMany.mockReturnValue({ exec: jest.fn().mockRejectedValue(new Error('frame deletion unavailable')) });
    expect(await service.purgeTenant('tenant-a')).toEqual({ ok: false, reason: 'topology_purge_store_unavailable' });
    expect(frameModel.deleteMany).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(runtimeConfig.purgeTenant).not.toHaveBeenCalled();
  });

  it('refuses completion when deleting saved people-count setup fails', async () => {
    const { service, models, runtimeConfig } = buildService();
    const operatorFactConfigurations = models[3];
    operatorFactConfigurations.deleteMany.mockReturnValue({
      exec: jest.fn().mockRejectedValue(new Error('operator fact setup deletion failed')),
    });

    expect(await service.purgeTenant('tenant-a')).toEqual({
      ok: false,
      reason: 'topology_purge_store_unavailable',
    });
    expect(operatorFactConfigurations.deleteMany).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
    expect(runtimeConfig.purgeTenant).not.toHaveBeenCalled();
  });

  // `sync_counters` has NO `tenantId` FIELD. A `deleteMany({tenantId})` there matches nothing and
  // reports a truthful-looking `0` â€” the one failure a count cannot expose, since zero is legitimate
  // on a re-drive. So the filter itself is what gets pinned.
  it('deletes the sync counter by its encoded _id, never by a tenantId field', async () => {
    const { service, syncCounters } = buildService();

    await service.purgeTenant('tenant-a');

    expect(syncCounters.deleteMany).toHaveBeenCalledTimes(1);
    const filter = syncCounters.deleteMany.mock.calls[0][0];
    expect(filter).toEqual({ _id: { $in: SYNC_COUNTER_IDS } });
    expect(Object.keys(filter)).toEqual(['_id']);
  });

  // IDEMPOTENCY: a second call after everything is already gone still answers `ok` with honest
  // zeros â€” the resume property the whole purge chain depends on.
  it('is idempotent: a second purge of an already-empty tenant answers ok with zero counts', async () => {
    const { service } = buildService({
      deletedCount: 0,
      counterCount: 0,
      runtimeConfig: runtimeConfigReturning(0),
    });

    const result = await service.purgeTenant('acme-corp');

    expect(result.ok).toBe(true);
    expect(Object.values(deletedOf(result))).toEqual(Object.values(deletedOf(result)).map(() => 0));
  });

  it('removes scoped heads, commands and confirmation counter once while retaining the guard on retry', async () => {
    const { service, models, syncCounters, commands } = buildService({ deletedCount: 0, counterCount: 0, runtimeConfig: runtimeConfigReturning(0) });
    const heads = [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }];
    const commandRows = [{ tenantId: 'tenant-a' }, { tenantId: 'tenant-b' }];
    for (const [model, rows] of [[models[20], heads], [models[21], commandRows]] as const) {
      model.deleteMany.mockImplementation((filter: { tenantId: string }) => ({ exec: jest.fn(async () => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) if (rows[i].tenantId === filter.tenantId) rows.splice(i, 1);
        return { deletedCount: before - rows.length };
      }) }));
    }
    const counters = ['tenant:tenant-a:generic-camera-confirm', 'tenant:tenant-b:generic-camera-confirm'];
    syncCounters.deleteMany.mockImplementation((filter: { _id: { $in: string[] } }) => ({ exec: jest.fn(async () => {
      const before = counters.length;
      for (let i = counters.length - 1; i >= 0; i--) if (filter._id.$in.includes(counters[i])) counters.splice(i, 1);
      return { deletedCount: before - counters.length };
    }) }));
    const first = await service.purgeTenant('tenant-a');
    expect(first.ok).toBe(true);
    expect(deletedOf(first)).toMatchObject({ generic_camera_scope_heads: 1, generic_camera_scope_commands: 1, generic_camera_scope_tenant_guards: 0, syncCounters: 1 });
    const second = await service.purgeTenant('tenant-a');
    expect(second.ok).toBe(true);
    expect(deletedOf(second)).toMatchObject({ generic_camera_scope_heads: 0, generic_camera_scope_commands: 0, generic_camera_scope_tenant_guards: 0, syncCounters: 0 });
    expect(heads).toEqual([{ tenantId: 'tenant-b' }]);
    expect(commandRows).toEqual([{ tenantId: 'tenant-b' }]);
    expect(counters).toEqual(['tenant:tenant-b:generic-camera-confirm']);
    expect(commands.markTenantPurged).toHaveBeenCalledTimes(2);
  });

  // Terminal, not retryable-by-default: a `deleteMany` that throws is either a database this service
  // cannot reach â€” in which case every other topology command is failing too and an operator needs
  // to see that â€” or a malformed filter, which no retry fixes. A fake success here would be the
  // defect the whole contract exists to refuse.
  it('a store failure mid-walk is a terminal refusal, and the delegate is never asked', async () => {
    const { service, models, runtimeConfig } = buildService();
    models[3].deleteMany = jest.fn().mockReturnValue({
      exec: jest.fn().mockRejectedValue(new Error('connection lost')),
    });

    expect(await service.purgeTenant('acme-corp')).toEqual({
      ok: false,
      reason: 'topology_purge_store_unavailable',
    });
    expect(runtimeConfig.purgeTenant).not.toHaveBeenCalled();
  });

  // Partial is not success. Reporting `ok` for the local collections while the runtime-config store
  // still holds the tenant would advance the purge toward DELETED with a customer's camera and
  // device identifiers still rendered into the live MQTT ACL.
  it('an unreachable runtime-config owner fails the whole step, retryably', async () => {
    const { service } = buildService({
      runtimeConfig: {
        purgeTenant: jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED')),
      },
    });

    expect(await service.purgeTenant('acme-corp')).toEqual({
      ok: false,
      reason: `${TENANT_PURGE_DELEGATED_MARKER}: runtime_config_unreachable`,
      retryable: true,
    });
  });

  it("relays the delegate's own refusal reason rather than inventing one", async () => {
    const { service } = buildService({
      runtimeConfig: {
        purgeTenant: jest.fn().mockResolvedValue({
          ok: false,
          reason: 'runtime_config_purge_store_unavailable: connection refused',
          retryable: true,
        }),
      },
    });

    expect(await service.purgeTenant('acme-corp')).toEqual({
      ok: false,
      reason: `${TENANT_PURGE_DELEGATED_MARKER}: runtime_config_purge_store_unavailable: connection refused`,
      retryable: true,
    });
  });

  // F3 â€” THE RELAY MUST CARRY THE DELEGATE'S PARK MARKER THROUGH. The tenancy engine matches the
  // unconfigured marker with `includes` precisely because this hop prefixes its own; if the relay
  // rewrote or dropped the delegate's reason, a controller with no authority store would read as an
  // ordinary refusal and spend all eight attempts before parking anyway â€” with every earlier owner's
  // data already destroyed.
  it("carries the delegate's unconfigured marker through the relay", async () => {
    const { service } = buildService({
      runtimeConfig: {
        purgeTenant: jest.fn().mockResolvedValue({
          ok: false,
          reason: `${TENANT_PURGE_UNCONFIGURED_MARKER}: runtime_config_authority_store_not_configured`,
        }),
      },
    });

    const result = await service.purgeTenant('acme-corp');

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toContain(TENANT_PURGE_UNCONFIGURED_MARKER);
  });

  it("carries the delegate's terminal refusal as terminal", async () => {
    const { service } = buildService({
      runtimeConfig: {
        purgeTenant: jest
          .fn()
          .mockResolvedValue({ ok: false, reason: 'runtime_config_purge_tenant_id_required' }),
      },
    });

    const result = await service.purgeTenant('acme-corp');

    expect(result.ok).toBe(false);
    expect('retryable' in result).toBe(false);
  });
});
