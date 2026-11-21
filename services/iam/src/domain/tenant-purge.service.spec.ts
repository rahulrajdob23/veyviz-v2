import { TenantPurgeService } from './tenant-purge.service';

/**
 * The seven collections IAM actually empties, in the order the service walks them.
 *
 * RESTATED HERE ON PURPOSE, against the rule that a restated list goes stale. This one cannot go
 * stale silently: the service reports the names it deleted from, and the assertions below compare
 * this list to that report. What the restatement buys is that ADDING a collection to the service
 * without adding it here goes red — which is the direction that matters, because the failure it
 * catches is a collection quietly dropped from the purge while the reply still says `ok`.
 *
 * `iam_permissions` IS ABSENT AND MUST STAY ABSENT: it is the global permission catalogue and carries
 * no `tenantId`. See the service's own header.
 */
const PURGED_COLLECTIONS = [
  'iam_principal_bindings',
  'iam_roles',
  'iam_role_permissions',
  'iam_invitations',
  'session_revocations',
  'iam_destroyed_principals',
  'iam_live_reader_security_outbox',
];

function execResult<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

function collectionModels(deletedCount = 2) {
  return PURGED_COLLECTIONS.map(() => ({
    deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })),
  }));
}

function buildService(options: {
  request?: jest.Mock;
  openAdminSession?: jest.Mock;
  models?: { deleteMany: jest.Mock }[];
  staffPurge?: jest.Mock;
}) {
  const request = options.request ?? jest.fn().mockResolvedValue({ ok: true, status: 204 });
  const keycloak = {
    openAdminSession: options.openAdminSession ?? jest.fn().mockResolvedValue({ request }),
  };
  const models = options.models ?? collectionModels();
  const staffPurge = options.staffPurge ?? jest.fn().mockResolvedValue({ groups: 1, commands: 2 });
  // Positional, not spread: the constructor takes seven named models and a spread of an array cannot
  // satisfy a fixed arity. Written out so the ORDER is visible here too — it is the order the service
  // pairs against `PURGED_COLLECTIONS`, and a swap would make the reported counts name the wrong
  // collection while every assertion still passed.
  const service = new TenantPurgeService(
    keycloak as never,
    models[0] as never,
    models[1] as never,
    models[2] as never,
    models[3] as never,
    models[4] as never,
    models[5] as never,
    models[6] as never,
    { purgeAfterRealmDeletion: staffPurge } as never,
  );
  return { service, keycloak, request, models, staffPurge };
}

describe('iam.tenant.purge', () => {
  // MUTATION PROOF: delete the `reservedRealms().has(realm)` refusal and this goes red — a purge
  // command carrying `master` deletes the realm every operator authenticates against, permanently.
  it('refuses the admin, governance and operator realms without touching Keycloak', async () => {
    process.env.PLATFORM_OPERATOR_REALM = 'veyviz-operators';
    process.env.KEYCLOAK_ADMIN_REALM = 'master';
    const { service, request, models } = buildService({});

    for (const realm of ['master', 'platform', 'veyviz-operators']) {
      const result = await service.purgeTenant(realm);
      expect(result).toEqual({ ok: false, reason: 'iam_purge_realm_is_reserved' });
    }
    // A REFUSAL, NOT AN EMPTY SUCCESS. Nothing was called, and nothing reported a purge that did not
    // happen — which is the failure the whole purge chain is written against.
    expect(request).not.toHaveBeenCalled();
    for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
    delete process.env.PLATFORM_OPERATOR_REALM;
    delete process.env.KEYCLOAK_ADMIN_REALM;
  });

  it('refuses a tenant id that is not a realm name', async () => {
    const { service, request } = buildService({});
    for (const candidate of ['', 'Acme-Corp', 'acme.corp', '-acme', 'a'.repeat(64)]) {
      expect(await service.purgeTenant(candidate)).toEqual({
        ok: false,
        reason: 'iam_purge_tenant_id_not_a_realm',
      });
    }
    expect(request).not.toHaveBeenCalled();
  });

  // MUTATION PROOF: drop any entry from the service's `PURGED_COLLECTIONS`/model pair and this goes
  // red on the reported key set — a collection silently left behind while the reply still says `ok`.
  it('deletes the realm first, then every tenant-scoped collection, and reports the counts', async () => {
    const { service, request, models, staffPurge } = buildService({});

    const result = await service.purgeTenant('acme-corp');

    expect(request).toHaveBeenCalledWith('realms/acme-corp', { method: 'DELETE' });
    expect(staffPurge).toHaveBeenCalledWith('acme-corp');
    expect(request.mock.invocationCallOrder[0]).toBeLessThan(staffPurge.mock.invocationCallOrder[0]);
    expect(result.ok).toBe(true);
    // `deleted` IS REQUIRED ON SUCCESS by the contract, and the driver refuses a success reply
    // without it. These are the keys an operator reads on the timeline.
    expect(Object.keys((result as { deleted: Record<string, number> }).deleted).sort()).toEqual(
      [...PURGED_COLLECTIONS].sort(),
    );
    for (const model of models) {
      expect(model.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-corp' });
    }
  });

  // A re-driven purge finds the realm already gone. Treating Keycloak's 404 as a failure would break
  // every resume — the property the whole purge chain is built on.
  it('treats a realm that is already gone as a success', async () => {
    const request = jest.fn().mockResolvedValue({ ok: false, status: 404 });
    const { service, models } = buildService({ request });

    const result = await service.purgeTenant('acme-corp');

    expect(result.ok).toBe(true);
    // AND IT STILL CLEARS THE COLLECTIONS. A resume that stopped at the realm would leave IAM's own
    // rows behind for ever, because the realm is gone on every subsequent attempt too.
    for (const model of models) expect(model.deleteMany).toHaveBeenCalled();
  });

  // MUTATION PROOF: return `{ok: true, deleted: {}}` from `deleteRealm`'s failure branch and this
  // goes red — a realm Keycloak refused to delete is reported as purged, which is the security hole
  // this handler exists to close.
  it('a realm delete that failed is a retryable refusal and stops before the collections', async () => {
    const request = jest.fn().mockResolvedValue({ ok: false, status: 500 });
    const { service, models } = buildService({ request });

    expect(await service.purgeTenant('acme-corp')).toEqual({
      ok: false,
      reason: 'iam_purge_realm_delete_failed',
      retryable: true,
    });
    // ORDER MATTERS: the rows are still there, so a customer whose realm survived still has a
    // coherent authorization answer rather than a live realm with no roles.
    for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
  });

  it('an unreachable or unconfigured Keycloak is a retryable refusal', async () => {
    const openAdminSession = jest
      .fn()
      .mockRejectedValue(new Error('keycloak_admin_not_configured'));
    const { service, models } = buildService({ openAdminSession });

    expect(await service.purgeTenant('acme-corp')).toEqual({
      ok: false,
      reason: 'iam_purge_keycloak_unreachable',
      retryable: true,
    });
    for (const model of models) expect(model.deleteMany).not.toHaveBeenCalled();
  });

  // Terminal rather than retryable, deliberately: a `deleteMany` that throws is either a database
  // IAM cannot reach — in which case every other IAM command is failing too and an operator needs to
  // see that — or a malformed filter, which no retry fixes.
  it('a store failure mid-walk is a terminal refusal, not a partial success', async () => {
    const models = collectionModels();
    models[3].deleteMany = jest.fn().mockReturnValue({
      exec: jest.fn().mockRejectedValue(new Error('connection lost')),
    });
    const { service } = buildService({ models });

    expect(await service.purgeTenant('acme-corp')).toEqual({
      ok: false,
      reason: 'iam_purge_store_unavailable',
    });
  });
});
