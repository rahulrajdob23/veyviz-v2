import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { MongoError, MongoInvalidArgumentError } from 'mongodb';
import { CAPABILITY_PACK_CATALOG, capabilityGrantFingerprint } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import { IamService } from './iam.service';
import { LiveReaderSecurityOutboxService } from './live-reader-security-outbox.service';
import {
  TENANT_BOOTSTRAP_ROLE_IDS,
  TENANT_ROLE_BOOTSTRAP_REASONS,
  TenantRoleBootstrapService,
  deriveRoleSpecs,
  type EntitlementSnapshotReader,
} from './tenant-role-bootstrap.service';

// `iam.tenant.bootstrap-roles` (pack 03 step 5, contract-requests/l1-2.md). The three
// non-negotiable properties are each pinned by a test that fails if the property is removed:
// the grant is derived from the entitlement snapshot and refused when it cannot be resolved,
// zero bindings are written, and a re-run converges instead of conflicting.

const REALM = 'acme-corp';
const PLAN_ID = 'premium-shared';
const REVISION = 7;
const AGGREGATE_ID = '2f0d4d0a-2f4e-4a0a-9c2b-5c9f0b0a1d33';

/** Two human packs, so the derived set is small enough to assert exactly. */
const CAPABILITIES = ['alerts', 'recordings'];
const ADMIN_PERMISSIONS = [
  'alerts.alerts.read',
  'alerts.alerts.write',
  'alerts.response_policies.configure',
  'alerts.response_policies.read',
  'alerts.stats.read',
  'alerts.types.configure',
  'recording.files.read',
  'recording.retention.configure',
  'recording.signed_urls.export',
].sort();
const VIEWER_PERMISSIONS = ['alerts.alerts.read', 'alerts.response_policies.read', 'alerts.stats.read', 'recording.files.read'];

/**
 * Every capability in this fixture is a BASE TOOL, so every source row says so.
 *
 * That is not a convenience: `alerts` and `recordings` are both in `BASE_TOOL_CAPABILITIES`
 * (D15b — held by every tenant on every plan, and nothing can compose them away), so a fixture
 * claiming they arrived as a purchased module or as a tier attribute would be a fixture asserting
 * something the resolver never produces for these two ids.
 *
 * DERIVED FROM THE SNAPSHOT'S OWN CAPABILITY LIST, never written out beside it, because
 * `resolvedEntitlementSnapshotSchema` requires the rows to cover `entitlements.capabilities`
 * exactly — a capability a hold removed has no row. One test here narrows the capability list, and
 * a hand-written source array would then carry a row for a capability the snapshot no longer has.
 */
function baseToolCapabilitySources(capabilities: readonly string[]) {
  return [...capabilities].sort().map((capability) => ({
    capability,
    origins: [{ kind: 'base_tool' }],
  }));
}

/**
 * THE RESOLVED SNAPSHOT AS `services/tenancy` NOW SENDS IT, and the three fields at the bottom are
 * why this helper needed touching at all.
 *
 * `resolvedEntitlementSnapshotSchema` is `.strict()` and D15 added `moduleSet`, `moduleRevision`
 * and `capabilitySources` as REQUIRED. This fixture predates them, so every test that read a
 * snapshot here was refused as `entitlement_snapshot_malformed` — 15 of them — while the schema was
 * correct and the fixture was not.
 *
 * THAT FAILURE WAS THE EARLY WARNING FOR A REAL DEPLOY HAZARD, and it is written down here rather
 * than merely fixed. The same `.strict()` with the same three required fields means an OLD IAM pod
 * meeting a NEW tenancy snapshot mid-roll refuses it exactly the way these fixtures were refused —
 * the schema's own header states the operational rule (do not start a customer create during a
 * rollout of that release). A stale fixture and a stale pod fail identically, so a red fixture on
 * a schema change of this shape is worth reading as a rollout question and not only as a test to
 * repair.
 */
function resolvedSnapshot(overrides: Record<string, unknown> = {}) {
  const snapshot: Record<string, unknown> = {
    version: 1,
    tenantId: REALM,
    planId: PLAN_ID,
    entitlementRevision: REVISION,
    evaluatedAt: '2026-08-11T00:00:00.000Z',
    entitlements: {
      capabilities: CAPABILITIES,
      cameraHours: { kind: 'capped', hours: 100, window: { unit: 'month', count: 1 } },
    },
    // NOTHING WAS BOUGHT, and that is the truthful value rather than a filler: both capabilities
    // above are base tools, which under D15 belong to no module and to no tier. `moduleRevision: 0`
    // is the schema default an uncomposed customer carries.
    moduleSet: [],
    moduleRevision: 0,
    subscriptionId: 'sub_1',
    appliedGrantIds: [],
    appliedHoldIds: [],
    ...overrides,
  };
  return {
    status: 'resolved',
    snapshot: {
      ...snapshot,
      // AFTER the overrides, so a test that narrows the capability list gets source rows that match
      // what it narrowed to. An override may still supply its own rows explicitly.
      capabilitySources:
        snapshot.capabilitySources ??
        baseToolCapabilitySources(
          (snapshot.entitlements as { capabilities: readonly string[] }).capabilities,
        ),
    },
  };
}

/**
 * mongodb@6.20.0's `withTransaction` retry gate, TRANSCRIBED from the installed driver rather than
 * paraphrased: `services/iam/node_modules/mongodb/src/sessions.ts`, the `catch (fnError)` block of
 * `ClientSession.withTransaction`. Three conditions, each load-bearing and each previously wrong or
 * missing here:
 *
 * 1. NOT A `MongoError` AT ALL -> abort and rethrow. A plain `Error` never retries, whatever is
 *    attached to it. `errorLabels` on a real `MongoError` is a getter over a PRIVATE set and
 *    `hasErrorLabel` reads that set, so an `errorLabels` array assigned onto an error object is
 *    invisible to the driver — which is why round 4's fabricated label bought a retry in the fake
 *    that it could never buy in production.
 * 2. A `MongoInvalidArgumentError` -> abort and rethrow, even though it IS a `MongoError`
 *    (`error.ts`: `MongoInvalidArgumentError extends MongoAPIError extends MongoDriverError extends
 *    MongoError`) and even if it carries the label. The driver excludes it BY NAME. Round 5 found
 *    this fake admitting it, because an `instanceof MongoError` test alone lets it through.
 * 3. Otherwise, retry only when the SERVER-SET label set contains `TransientTransactionError`.
 */
export function driverRetriesTransaction(error: unknown): boolean {
  return (
    error instanceof MongoError &&
    !(error instanceof MongoInvalidArgumentError) &&
    error.hasErrorLabel('TransientTransactionError')
  );
}

/** `MAX_TIMEOUT` in `sessions.ts`'s `withTransaction`. Copied, not chosen. */
const DRIVER_TRANSACTION_MAX_TIMEOUT_MS = 120_000;

/**
 * The driver's LOOP, not a single retry: `withTransaction` re-runs the callback until it stops
 * throwing a retryable error or `MAX_TIMEOUT` is spent. Round 5's second finding — the previous
 * shape retried exactly once, so a fake could disagree with the driver about the second attempt.
 *
 * Bounded by the driver's own clock rather than by a made-up attempt cap, so a handler that threw a
 * retryable error forever would spin here for exactly as long as it would in production and then
 * throw. No standing test does that; one that did would be a slow test, not a hung suite.
 */
export async function driverWithTransaction(handler: () => Promise<unknown>): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      await handler();
      return;
    } catch (error) {
      if (
        !driverRetriesTransaction(error) ||
        Date.now() - startedAt >= DRIVER_TRANSACTION_MAX_TIMEOUT_MS
      ) {
        throw error;
      }
    }
  }
}

/**
 * An in-memory stand-in for the three collections a role write touches, with the natural unique
 * index on `iam_role_permissions` actually enforced — without it a concurrency test proves nothing,
 * because the interleaving that matters is the one where the second writer collides with the first.
 *
 * WHAT IT DOES NOT MODEL, stated here rather than discovered by the next reader: SNAPSHOT
 * ISOLATION. There are no sessions over this data, so every reader sees every uncommitted write the
 * moment it happens and an aborted handler rolls nothing back. Any assertion that depends on WHICH
 * interleaving occurs — how many concurrent callers win, which role a loser dies on — is a property
 * of this fake and not of the system. See the racing-pair test below for what survives that.
 */
function store() {
  const roles = new Map<
    string,
    {
      tenantId: string;
      id: string;
      name: string;
      description?: string;
      builtIn: boolean;
      status: string;
      entitlementRevision?: number;
    }
  >();
  const rolePermissions = new Set<string>();
  const permissionCatalog = new Set<string>();
  const bindingWrites: string[] = [];

  const key = (tenantId: string, roleId: string, permissionId: string) =>
    `${tenantId}|${roleId}|${permissionId}`;

  const chain = <T>(value: T) => {
    const query = {
      session: () => query,
      lean: () => query,
      sort: () => query,
      exec: async () => value,
    };
    return query;
  };
  const execResult = <T>(value: T) => ({ exec: async () => value });
  const chainRejecting = (error: unknown) => {
    const query = {
      session: () => query,
      lean: () => query,
      sort: () => query,
      exec: async () => {
        throw error;
      },
    };
    return query;
  };

  const permissionModel = {
    find: (filter?: { key?: { $in?: string[] } }) =>
      chain(
        (filter?.key?.$in ?? [])
          .filter((entry) => permissionCatalog.has(entry))
          .map((entry) => ({ key: entry })),
      ),
    updateOne: (filter: { key: string }) => {
      permissionCatalog.add(filter.key);
      return execResult({ acknowledged: true });
    },
  };

  const roleModel = {
    find: (filter: { tenantId: string }) =>
      chain([...roles.values()].filter((role) => role.tenantId === filter.tenantId)),
    // Two lookups, because `upsertRole`'s duplicate-key classification observes BOTH unique
    // indexes rather than inferring one from the absence of the other: `{tenantId, id}` and
    // `{tenantId, name}` (`iam-role.model.ts:37-38`).
    findOne: (filter: { tenantId: string; id?: string; name?: string }) =>
      chain(
        filter.id !== undefined
          ? (roles.get(`${filter.tenantId}|${filter.id}`) ?? null)
          : ([...roles.values()].find(
              (role) => role.tenantId === filter.tenantId && role.name === filter.name,
            ) ?? null),
      ),
    findOneAndUpdate: (
      filter: { tenantId: string; id: string; entitlementRevision?: { $not?: { $gt?: number } } },
      update: Record<string, unknown>,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _options?: unknown,
    ) => {
      // BOTH UPDATE FORMS, because `upsertRole` now sends two. A plain object is cast to `$set` by
      // mongoose, and the disowning write sends `{ $set, $unset }` explicitly. A fake that modelled
      // only the first would store `$set` and `$unset` as literal fields on the role and every
      // assertion about the stored document would then be about the wrong thing.
      const payload = (update.$set ?? update) as Record<string, unknown>;
      const unset = (update.$unset ?? {}) as Record<string, unknown>;
      const id = `${filter.tenantId}|${filter.id}`;
      const current = roles.get(id);
      // The real write is an upsert against the unique `(tenantId, id)` index: an EXISTING role
      // that fails the monotonic filter falls through to an insert and is refused with E11000.
      // Modelled here because a concurrency test against a fake that ignores the filter proves
      // only that the fake ignores the filter.
      const floor = filter.entitlementRevision?.$not?.$gt;
      if (current && floor !== undefined && (current.entitlementRevision ?? -1) > floor) {
        return chainRejecting(
          Object.assign(new Error('E11000 duplicate key error collection'), { code: 11000 }),
        );
      }
      // The SECOND unique index, `(tenantId, name)` (`iam-role.model.ts:38`). Modelled because the
      // duplicate-key catch in `upsertRole` now has to tell the two apart, and a fake carrying only
      // one of them can prove only that the fake carries one index — the collision that matters is
      // the permanent one it could not raise.
      const name = payload.name as string | undefined;
      if (
        name !== undefined &&
        [...roles.values()].some(
          (role) =>
            role.tenantId === filter.tenantId && role.name === name && role.id !== filter.id,
        )
      ) {
        return chainRejecting(
          Object.assign(new Error('E11000 duplicate key error collection'), { code: 11000 }),
        );
      }
      const next = { ...(current ?? {}), ...payload } as Record<string, unknown>;
      for (const field of Object.keys(unset)) delete next[field];
      roles.set(id, next as never);
      return chain(next as never);
    },
    updateOne: () => execResult({ acknowledged: true }),
  };

  const rolePermissionModel = {
    find: (filter: { tenantId: string; roleId?: string | { $in: string[] } }) =>
      chain(
        [...rolePermissions]
          .map((entry) => entry.split('|'))
          .filter(
            ([tenantId, roleId]) =>
              tenantId === filter.tenantId &&
              // `listRoles` asks with `roleId: { $in: [...] }`, `upsertRole` with a bare id.
              // Modelling only one of them made a converged re-run look like a fresh one.
              (filter.roleId === undefined ||
                (typeof filter.roleId === 'string'
                  ? roleId === filter.roleId
                  : filter.roleId.$in.includes(roleId))),
          )
          .map(([tenantId, roleId, permissionId]) => ({ tenantId, roleId, permissionId })),
      ),
    deleteMany: (filter: { tenantId: string; roleId: string }) => {
      [...rolePermissions]
        .filter((entry) => entry.startsWith(`${filter.tenantId}|${filter.roleId}|`))
        .forEach((entry) => rolePermissions.delete(entry));
      return execResult({ deletedCount: 0 });
    },
    insertMany: async (rows: Array<{ tenantId: string; roleId: string; permissionId: string }>) => {
      const duplicates = rows.filter((row) =>
        rolePermissions.has(key(row.tenantId, row.roleId, row.permissionId)),
      );
      rows.forEach((row) => rolePermissions.add(key(row.tenantId, row.roleId, row.permissionId)));
      if (duplicates.length) {
        // A bare duplicate key, with NO error label. Round 4 attached `TransientTransactionError`
        // here so `withTransaction` would retry and the concurrency test would converge — but the
        // server does not label a duplicate key that way inside a transaction, and the driver's
        // gate below never reads a hand-attached label off a plain Error anyway. That made the
        // convergence an artefact of the fake. `iam.role-permissions.spec.ts:176` already pins the
        // real rule from the other side: a pure duplicate key inside a transaction rejects,
        // because the server has already aborted it.
        throw Object.assign(new Error('E11000 duplicate key error collection'), {
          code: 11000,
          writeErrors: duplicates.map(() => ({ code: 11000 })),
        });
      }
      return rows;
    },
    updateOne: () => execResult({ acknowledged: true }),
  };

  const bindingModel = {
    find: () => chain([]),
    findOne: () => chain(null),
    findOneAndUpdate: () => {
      bindingWrites.push('findOneAndUpdate');
      return chain({ id: 'binding-1' });
    },
    updateOne: () => {
      bindingWrites.push('updateOne');
      return execResult({ acknowledged: true });
    },
    insertMany: async () => {
      bindingWrites.push('insertMany');
      return [];
    },
    deleteMany: () => {
      bindingWrites.push('deleteMany');
      return execResult({ deletedCount: 0 });
    },
  };

  const audit = { record: jest.fn().mockResolvedValue(undefined) };
  // Round-3 finding 1. This used to construct `IamService` with FIVE arguments, leaving the
  // security outbox undefined — so `IamService.withAuthorizationMutation` fell straight through to
  // `handler()` and every test here ran with NO transaction wrapper and no session. The deployment
  // always has one (`IamModule` provides `LiveReaderSecurityOutboxService`), and that wrapper's
  // catch replaces whatever the handler threw. The end-to-end terminal-vs-retryable assertions were
  // therefore proving a path the deployment does not take: they passed while the real one erased
  // the classification. The REAL service is wired here, over a session whose `withTransaction`
  // behaves as the driver's does — run the handler, and on a throw abort and rethrow — so the
  // erasure is visible in this suite if it ever comes back.
  const outboxSession = {
    // The driver's own retry gate and loop, transcribed above and driven directly by the
    // `driverWithTransaction` describe block at the foot of this file — because a gate that has
    // never been observed refusing is indistinguishable from a gate that cannot refuse, and this
    // one was wrong for two rounds without any standing test noticing.
    withTransaction: driverWithTransaction,
    endSession: async () => undefined,
  };
  const securityOutbox = new LiveReaderSecurityOutboxService({
    db: { startSession: async () => outboxSession },
    create: async () => [],
    insertMany: async () => [],
  } as never);
  const iam = new IamService(
    permissionModel as never,
    roleModel as never,
    rolePermissionModel as never,
    bindingModel as never,
    { findOne: () => ({ lean: () => ({ exec: async () => null }) }) } as never,
    audit as never,
    securityOutbox,
  );

  return {
    iam,
    audit,
    roleModel,
    bindingWrites,
    roleIds: () => [...roles.values()].map((role) => role.id).sort(),
    revisionFor: (roleId: string) => roles.get(`${REALM}|${roleId}`)?.entitlementRevision,
    catalogKeys: () => [...permissionCatalog].sort(),
    seedLegacyPermission: (roleId: string, permissionId: string) => rolePermissions.add(`${REALM}|${roleId}|${permissionId}`),
    permissionsFor: (roleId: string) =>
      [...rolePermissions]
        .map((entry) => entry.split('|'))
        .filter(([tenantId, id]) => tenantId === REALM && id === roleId)
        .map(([, , permissionId]) => permissionId)
        .sort(),
  };
}

function harness(
  read: EntitlementSnapshotReader['read'] | null = async () => resolvedSnapshot() as never,
) {
  const backing = store();
  const reader = read ? { read: jest.fn(read) } : undefined;
  const service = new TenantRoleBootstrapService(
    backing.iam,
    backing.audit as never,
    reader as never,
  );
  return { ...backing, reader, service };
}

const request = {
  tenantId: REALM,
  tenantAggregateId: AGGREGATE_ID,
  planId: PLAN_ID,
  entitlementRevision: REVISION,
};

describe('iam.tenant.bootstrap-roles', () => {
  const originalOperatorRealm = process.env.PLATFORM_OPERATOR_REALM;

  beforeEach(() => {
    delete process.env.PLATFORM_OPERATOR_REALM;
  });

  afterAll(() => {
    if (originalOperatorRealm === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = originalOperatorRealm;
  });

  it('creates the two tenant roles on a first run and reports them as created', async () => {
    const { service, permissionsFor, roleIds, catalogKeys } = harness();

    const result = await service.bootstrapRoles(request);

    expect(result).toEqual({
      success: true,
      realm: REALM,
      results: [
        { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`, outcome: 'created' },
        { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.viewer}`, outcome: 'created' },
      ],
    });
    expect(roleIds()).toEqual([TENANT_BOOTSTRAP_ROLE_IDS.admin, TENANT_BOOTSTRAP_ROLE_IDS.viewer]);
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toEqual(ADMIN_PERMISSIONS);
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toEqual(VIEWER_PERMISSIONS);
    expect(catalogKeys()).toContain('recording.files.delete');
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).not.toContain('recording.files.delete');
  });

  it('converges the old stamped Viewer at the same revision and preserves custom roles', async () => {
    const capabilities = ['alerts', 'admin-iam', 'live-video'];
    const { service, iam, permissionsFor, bindingWrites } = harness(async () => resolvedSnapshot({
      entitlements: { capabilities, cameraHours: { kind: 'capped', hours: 100, window: { unit: 'month', count: 1 } } },
    }) as never);
    const [admin, viewer] = deriveRoleSpecs(capabilities);
    const oldViewer = admin.permissionIds.filter((permission) => permission.endsWith('.read'));
    await iam.ensurePermissionCatalogEntries(REALM, admin.permissionIds);
    await iam.upsertRole({ ...viewer, permissionIds: oldViewer }, REALM, 'bootstrap', viewer.id, { entitlementRevision: REVISION });
    const custom = { id: 'custom.viewer', name: 'Custom Viewer', permissionIds: ['iam.audit.read'] };
    await iam.upsertRole(custom, REALM, 'human', custom.id);
    const result = await service.bootstrapRoles(request);
    expect(result.results).toContainEqual({ resource: `role:${viewer.id}`, outcome: 'converged' });
    expect(permissionsFor(viewer.id)).toEqual(viewer.permissionIds);
    expect(permissionsFor(custom.id)).toEqual(custom.permissionIds);
    expect(bindingWrites).toEqual([]);
  });

  it('reports unchanged on an immediate re-run, writes nothing, and does not conflict', async () => {
    const { service, audit, permissionsFor } = harness();

    await service.bootstrapRoles(request);
    audit.record.mockClear();
    const rerun = await service.bootstrapRoles(request);

    expect(rerun).toEqual({
      success: true,
      realm: REALM,
      results: [
        { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`, outcome: 'unchanged' },
        { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.viewer}`, outcome: 'unchanged' },
      ],
    });
    // `unchanged` has to mean zero writes issued, or every re-run reads as a repair and a real
    // repair becomes invisible. The audit trail is the observable proof that nothing was written:
    // filtered to the ROLE-WRITE action, because the run itself records one correlation row by
    // design (see `TenantRoleBootstrapService.record`) and that row is not a write to a role.
    expect(audit.record.mock.calls.filter(([entry]) => entry.action === 'iam.role.upsert')).toEqual(
      [],
    );
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toEqual(ADMIN_PERMISSIONS);
  });

  it('removes an old managed automatic deletion grant but retains its assignable catalog entry', async () => {
    const { service, seedLegacyPermission, permissionsFor, catalogKeys } = harness();
    await service.bootstrapRoles(request);
    seedLegacyPermission(TENANT_BOOTSTRAP_ROLE_IDS.admin, 'recording.files.delete');
    const result = await service.bootstrapRoles(request);
    expect(result.results).toContainEqual({ resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`, outcome: 'converged' });
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).not.toContain('recording.files.delete');
    expect(catalogKeys()).toContain('recording.files.delete');
  });

  /**
   * THE FENCE THE ROLE-REPAIR SWEEP RESTS ON: A ROLE THIS MACHINERY DID NOT WRITE IS NOT REWRITTEN.
   *
   * `entitlementRevision` is stamped only here, so its absence is positive evidence of another
   * author — the Helm identity bootstrap, whose `prod.admin` carries all 171 catalog keys on a
   * legacy realm such as `kgf-studio`, or the operator realm's own `prod.admin`. The CAS filter
   * inside `upsertRole` is `{ entitlementRevision: { $not: { $gt: N } } }` and `$not $gt` MATCHES AN
   * ABSENT FIELD, so without this branch the sweep would replace such a role with the derived set
   * and report `converged`.
   *
   * MUTATION PROOF: delete the `existing.entitlementRevision === undefined` branch from
   * `plannedOutcome` and this goes red — the outcome reads `converged` and the human's permission
   * set is replaced.
   */
  it('leaves a role it never stamped exactly as it found it, and says so', async () => {
    const { service, iam, permissionsFor, revisionFor } = harness();
    // Built the way a legacy bootstrap or a human builds one: through the ordinary write path, which
    // takes no entitlement revision and therefore stamps none.
    const handAuthored = ['alerts.alerts.read', 'alerts.alerts.write', 'watchlist.people.read'];
    await iam.ensurePermissionCatalogEntries(REALM, handAuthored);
    await iam.upsertRole(
      {
        id: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        name: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        permissionIds: handAuthored,
      },
      REALM,
      'a-human',
      TENANT_BOOTSTRAP_ROLE_IDS.admin,
    );

    const result = await service.bootstrapRoles(request);

    expect(result.results).toEqual([
      { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`, outcome: 'foreign' },
      { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.viewer}`, outcome: 'created' },
    ]);
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toEqual([...handAuthored].sort());
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBeUndefined();
    // The run is still a success and the roles it DOES own are still converged — refusing one role
    // must not strand the tenant.
    expect(result.success).toBe(true);
  });

  /**
   * A TENANT ADMINISTRATOR WHO EDITS THE DERIVED ROLE TAKES IT OVER, AND KEEPS IT.
   *
   * This lane grants `iam.roles.write` to a tenant administrator for the first time, so hand-editing
   * `prod.admin` became reachable in the same change that added a sweep which re-derives it. Without
   * this, the next deploy's sweep would silently put the derived set back. `upsertRole` now clears
   * the stamp on a write that supplies permissions, which hands the role to the human and makes
   * `plannedOutcome` report it `foreign` from then on — the customisation survives, and an operator
   * reading the repair result can see that this tenant is no longer tracking its plan.
   *
   * MUTATION PROOF: remove the `$unset` from `upsertRole` and this goes red at the second bootstrap
   * — the outcome reads `converged` and the administrator's edit is gone.
   */
  it('keeps a hand-edited grant, and reports the role as no longer machinery-owned', async () => {
    const { service, iam, permissionsFor, revisionFor } = harness();
    await service.bootstrapRoles(request);
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(REVISION);

    const customised = ['alerts.alerts.read', 'recording.files.read', 'recording.files.delete'];
    await iam.upsertRole(
      {
        id: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        name: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        permissionIds: customised,
      },
      REALM,
      'a-tenant-administrator',
      TENANT_BOOTSTRAP_ROLE_IDS.admin,
    );
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBeUndefined();

    const repair = await service.bootstrapRoles(request);

    expect(repair.results?.[0]).toEqual({
      resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`,
      outcome: 'foreign',
    });
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toEqual([...customised].sort());
  });

  /**
   * AND THE DISOWNING IS NARROW: only a write that changes the GRANT hands the role over.
   *
   * Renaming a role or editing its description is cosmetic, and a cosmetic edit that quietly stopped
   * a customer receiving plan corrections would be a trap. Without this, the branch could be widened
   * to every hand write and nothing would notice.
   *
   * MUTATION PROOF: drop the `permissionIds !== undefined` condition from `disownsDerivation` and
   * this goes red — the re-run reports `foreign` instead of converging.
   */
  it('keeps the derivation in charge after a cosmetic edit that changes no permission', async () => {
    const { service, iam, permissionsFor, revisionFor } = harness();
    await service.bootstrapRoles(request);

    await iam.upsertRole(
      {
        id: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        name: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        description: 'renamed by hand',
      },
      REALM,
      'a-tenant-administrator',
      TENANT_BOOTSTRAP_ROLE_IDS.admin,
    );
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(REVISION);

    const repair = await service.bootstrapRoles(request);

    expect(repair.results?.[0]).toEqual({
      resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`,
      outcome: 'converged',
    });
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toEqual(ADMIN_PERMISSIONS);
  });

  /**
   * Round-4 finding 1, narrowed by round 5. Round 4 removed a fabrication and then replaced it with
   * a second fake-shaped claim, so the history is worth keeping straight:
   *
   * - ROUND 3 asserted BOTH concurrent calls succeed. That only passed because the fake handed
   *   itself a retry — the duplicate key was stamped `TransientTransactionError` and the fake
   *   session re-ran the handler. Neither half survives contact with the driver.
   * - ROUND 4 removed the fabricated label (correctly) and then asserted EXACTLY ONE WINNER AND
   *   EXACTLY ONE LOSER. That cardinality is not a property of this service either. It is a
   *   property of a fake with no snapshot isolation, in which the second caller reads the first
   *   caller's UNCOMMITTED rows and collides on the natural unique key.
   *
   * CEILING, MODELLED AND NOT OBSERVED, and wider than round 4 admitted. No test in this repository
   * has ever run against a server. At least three outcomes are legitimate against a real replica
   * set, and this test must hold under all of them:
   *
   *   1. TWO SUCCESSES. The second call's `listRoles` lands after the first COMMITS, reads the
   *      finished state, and `plannedOutcome` plans `unchanged` for both roles. It writes nothing
   *      and reports success, correctly.
   *   2. TWO SUCCESSES AGAIN, by a different route. Both callers pre-read empty and the server
   *      raises `WriteConflict` rather than a duplicate key. The server labels that
   *      `TransientTransactionError`, `withTransaction` retries inside the driver, and the retry
   *      converges — so this service never sees a failure at all.
   *   3. ONE WINNER AND ONE RETRYABLE LOSER. What a real duplicate key produces, and what the fake
   *      produces today.
   *
   * SO CARDINALITY IS NOT ASSERTED. What is asserted is grounded in this service, not in the fake:
   *
   *   - NO CALL REJECTS. A rejection is a 4xx the saga stops on, and neither terminal cause is
   *     reachable here. Both calls carry the SAME revision, so the supersession branch — which
   *     needs `stored > entitlementRevision` in `upsertRole`'s duplicate-key classification —
   *     cannot fire; and both write the same `(id, name)` pair, so the permanent name-collision
   *     branch, which needs `nameHolder.id !== id`, cannot fire either.
   *   - ANY failure that does occur is the RETRYABLE `role_converge_failed` and names the role it
   *     died on. Which role that is depends on the interleaving, so it is checked as membership.
   *   - NO CALL REPORTS SUCCESS OVER A PARTIAL GRANT: a successful reply accounts for BOTH roles.
   *   - NOTHING IS LEFT HALF-GRANTED. The re-drive is the strong form of that claim rather than a
   *     restatement of it: `plannedOutcome` returns `unchanged` only when the stored permissions
   *     AND the stored entitlement revision already match, so a converged `unchanged` re-run cannot
   *     be produced by a partially written role set.
   *
   * Settling WHICH of the three actually happens needs two synchronised first-ever bootstraps
   * against a real `mongo:7` replica set, capturing the real code and labels — the lane's
   * notImplemented list, not this suite's.
   */
  it('converges a racing pair on one complete grant, with no rejection and any failure retryable', async () => {
    const { service, permissionsFor, revisionFor, roleIds } = harness();

    const settled = await Promise.allSettled([
      service.bootstrapRoles(request),
      service.bootstrapRoles(request),
    ]);

    // Named rather than left to `Promise.all` to blow up: a rejection here is the saga STOPPING on
    // a collision that clears itself on the next attempt, which is the one direction no retry
    // repairs.
    expect(settled.map((entry) => entry.status)).toEqual(['fulfilled', 'fulfilled']);
    const outcomes = settled.flatMap((entry) =>
      entry.status === 'fulfilled' ? [entry.value] : [],
    );

    // Round-6 dropped exact cardinality but left the floor open: both outcomes reporting failure
    // is not a legitimate interleaving of a real server, only a possible one of a fake whose
    // aborted writes stay visible (see the final-state assertions below, which such a residue
    // could satisfy despite a real transaction having rolled it back). All three interleavings in
    // the comment above guarantee at least one success; this is that floor, not the old ceiling.
    expect(outcomes.some((outcome) => outcome.success)).toBe(true);

    for (const failure of outcomes.filter((outcome) => !outcome.success)) {
      // RETRYABLE and named. `role_converge_failed` is the code the saga re-drives; as
      // `revisionSuperseded` it would accuse a newer revision that does not exist, and as a 4xx it
      // would need a human.
      expect(failure.reason).toBe(TENANT_ROLE_BOOTSTRAP_REASONS.roleConvergeFailed);
      expect(failure.realm).toBe(REALM);
      expect([
        `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`,
        `role:${TENANT_BOOTSTRAP_ROLE_IDS.viewer}`,
      ]).toContain(failure.failedResource);
    }

    // A success accounts for BOTH roles. A reply that reported success while naming one role is a
    // half-grant announced as a whole one.
    for (const success of outcomes.filter((outcome) => outcome.success)) {
      expect(success.results.map((entry) => entry.resource)).toEqual([
        `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`,
        `role:${TENANT_BOOTSTRAP_ROLE_IDS.viewer}`,
      ]);
    }

    // Whatever the cardinality, the tenant ends up with ONE complete grant at the revision that was
    // asked for. A caller that had half-written would show up here as a role set that is neither
    // call's, or as a role stamped with no revision at all.
    expect(roleIds()).toEqual([TENANT_BOOTSTRAP_ROLE_IDS.admin, TENANT_BOOTSTRAP_ROLE_IDS.viewer]);
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toEqual(ADMIN_PERMISSIONS);
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toEqual(VIEWER_PERMISSIONS);
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(REVISION);
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBe(REVISION);

    // The repair, run rather than asserted in prose: the saga re-drives and it converges. Without
    // this the test would pin a failure without showing it is recoverable, which is how a retryable
    // code and a stuck tenant look identical.
    await expect(service.bootstrapRoles(request)).resolves.toEqual({
      success: true,
      realm: REALM,
      results: [
        { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`, outcome: 'unchanged' },
        { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.viewer}`, outcome: 'unchanged' },
      ],
    });
  });

  it('binds no principal to anything it creates', async () => {
    const { service, bindingWrites } = harness();

    await service.bootstrapRoles(request);

    expect(bindingWrites).toEqual([]);
  });

  // `resolver_input`, not `plan_catalogue`: an all-`plan_catalogue` failure set now means "the
  // DEPLOYMENT cannot serve this plan" and is reported as a configuration block the saga parks on
  // (see the test below). This one is the other kind — a permanent fact about the request, which
  // stays a 4xx the saga stops on.
  it('refuses an unresolvable entitlement snapshot and grants nothing', async () => {
    const { service, roleIds } = harness(async () => ({
      status: 'unresolved',
      tenantId: REALM,
      failures: [
        { source: 'resolver_input', reason: 'not the plan on the aggregate', retryable: false },
      ],
    }));

    await expect(service.bootstrapRoles(request)).rejects.toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.snapshotUnresolved,
    );
    expect(roleIds()).toEqual([]);
  });

  /**
   * A CONFIGURATION GAP REPORTED AS A TENANT REFUSAL IS AN UNRECOVERABLE CUSTOMER — round-1
   * blocker 3.
   *
   * A `plan_catalogue` failure is a fact about the DEPLOYMENT: the catalogue is unset, has no entry
   * for the plan, or holds a different catalogue revision than the tenant records. Reported as
   * `snapshotUnresolved` it is non-retryable, so tenancy recorded `tenancy_upstream_rejected` and the
   * operation became terminally FAILED — a state the claim query never selects, so configuring the
   * catalogue afterwards moved nothing. Its own reason instead, which tenancy parks on.
   *
   * `every`, not `some`: a catalogue failure sitting beside a real tenant failure is not a
   * configuration gap, and must not park.
   */
  it('reports an unserveable plan catalogue as configuration, not as a refused tenant', async () => {
    const { service, roleIds } = harness(async () => ({
      status: 'unresolved',
      tenantId: REALM,
      failures: [
        {
          source: 'plan_catalogue',
          reason: 'no plan catalogue entry is defined',
          retryable: false,
        },
      ],
    }));

    await expect(service.bootstrapRoles(request)).resolves.toEqual({
      success: false,
      realm: REALM,
      results: [],
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.planCatalogueUnconfigured,
    });
    expect(roleIds()).toEqual([]);
  });

  it('does not treat a catalogue failure beside a tenant failure as a configuration gap', async () => {
    const { service } = harness(async () => ({
      status: 'unresolved',
      tenantId: REALM,
      failures: [
        {
          source: 'plan_catalogue',
          reason: 'no plan catalogue entry is defined',
          retryable: false,
        },
        { source: 'resolver_input', reason: 'not the revision on the aggregate', retryable: false },
      ],
    }));

    await expect(service.bootstrapRoles(request)).rejects.toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.snapshotUnresolved,
    );
  });

  it('reports a retryable unresolved snapshot as an incomplete run rather than a refusal', async () => {
    const { service, roleIds } = harness(async () => ({
      status: 'unresolved',
      tenantId: REALM,
      failures: [{ source: 'subscription', reason: 'billing store unreachable', retryable: true }],
    }));

    await expect(service.bootstrapRoles(request)).resolves.toEqual({
      success: false,
      realm: REALM,
      results: [],
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.snapshotUnresolved,
    });
    expect(roleIds()).toEqual([]);
  });

  it('refuses when no entitlement snapshot reader is configured, instead of granting a default set', async () => {
    const { service, roleIds } = harness(null);

    await expect(service.bootstrapRoles(request)).resolves.toEqual({
      success: false,
      realm: REALM,
      results: [],
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.readerUnconfigured,
    });
    expect(roleIds()).toEqual([]);
  });

  // ABSENT, UNREACHABLE and REFUSED are three states, and the disposition differs for one of them.
  // Collapsing them made the saga re-drive a permanent refusal until the attempt budget ran out.
  it('tells an unconfigured reader apart from an unreachable one', async () => {
    const unreachable = harness(async () => {
      throw new Error('ECONNREFUSED');
    });

    await expect(unreachable.service.bootstrapRoles(request)).resolves.toEqual({
      success: false,
      realm: REALM,
      results: [],
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.readerUnreachable,
    });
    expect(unreachable.roleIds()).toEqual([]);
    expect(TENANT_ROLE_BOOTSTRAP_REASONS.readerUnreachable).not.toBe(
      TENANT_ROLE_BOOTSTRAP_REASONS.readerUnconfigured,
    );
  });

  it('keeps a reader that REFUSED terminal rather than turning it into a retry', async () => {
    const { service, roleIds } = harness(async () => {
      throw new BadRequestException('no such plan revision');
    });

    // Rethrown, not converted: a 4xx the saga stops on. Reported as `readerUnreachable` it would
    // be re-driven eight times and end as `tenancy_attempts_exhausted`.
    await expect(service.bootstrapRoles(request)).rejects.toThrow('no such plan revision');
    expect(roleIds()).toEqual([]);
  });

  it('refuses a snapshot that answers for a different entitlement revision', async () => {
    const stale = harness(
      async () => resolvedSnapshot({ entitlementRevision: REVISION - 1 }) as never,
    );
    await expect(stale.service.bootstrapRoles(request)).rejects.toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.snapshotRevisionMismatch,
    );
    expect(stale.roleIds()).toEqual([]);

    // A NEWER snapshot is refused too: it answers somebody else's question, and applying it would
    // grant what this call was never authorised to grant.
    const ahead = harness(
      async () => resolvedSnapshot({ entitlementRevision: REVISION + 1 }) as never,
    );
    await expect(ahead.service.bootstrapRoles(request)).rejects.toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.snapshotRevisionMismatch,
    );
    expect(ahead.roleIds()).toEqual([]);
  });

  it('refuses a lower entitlement revision once a higher one has decided the role', async () => {
    // The reachable race, not a hypothetical one: `tenant-operation.engine.ts:643` reclaims a
    // RUNNING operation row whose lease expired WITHOUT cancelling the predecessor's in-flight
    // call, and `:310-318` re-reads `tenant.entitlementRevision` live, so the two calls can carry
    // different revisions. Whichever writes last used to decide the grant.
    const newerCapabilities = ['alerts'];
    const { service, permissionsFor, revisionFor } = harness(async (pointer) =>
      pointer.entitlementRevision >= 8
        ? (resolvedSnapshot({
            entitlementRevision: 8,
            entitlements: {
              capabilities: newerCapabilities,
              cameraHours: { kind: 'capped', hours: 100, window: { unit: 'month', count: 1 } },
            },
          }) as never)
        : (resolvedSnapshot() as never),
    );

    const newer = await service.bootstrapRoles({ ...request, entitlementRevision: 8 });
    expect(newer.success).toBe(true);
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(8);

    const older = await service.bootstrapRoles(request);

    expect(older).toEqual({
      success: false,
      realm: REALM,
      results: [],
      failedResource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`,
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.revisionSuperseded,
    });
    // The invariant, stated as state rather than as a return value: the newer grant survived.
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(8);
    // The `alerts` pack's own grant, read from the catalog rather than restated: this test is about
    // which REVISION won, and a hand-copied key list turns every future grant correction into a
    // failure here that says nothing about revisions.
    expect(permissionsFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toEqual(
      [
        ...(CAPABILITY_PACK_CATALOG.find((entry) => entry.id === 'alerts')?.permissions ?? []),
      ].sort(),
    );
  });

  // Round-2 finding 1, and it is the sequential test above that could not see it: the fence lives
  // INSIDE `upsertRole`, so a role the converge calls `unchanged` issues no compare-and-set and
  // advances no stored revision. That is not a missed optimisation — it is the fence being skipped
  // on the path that reaches it most often.
  it('re-stamps a role whose permissions already match but whose entitlement revision does not', async () => {
    // ONE plan, two revisions, IDENTICAL capabilities. The ordinary case rather than a contrived
    // one: a revision bump can be a compliance hold or a subscription date and move no capability.
    const { service, revisionFor } = harness(
      async (pointer) =>
        resolvedSnapshot({ entitlementRevision: pointer.entitlementRevision }) as never,
    );

    // 1. Revision 3's roles are stored.
    await service.bootstrapRoles({ ...request, entitlementRevision: 3 });
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(3);

    // 2. The successor at revision 7 finds both roles' permissions already identical. It must write
    //    anyway, because the STORED FENCE is the only thing that refuses the older call still in
    //    flight, and nothing else advances it.
    const successor = await service.bootstrapRoles({ ...request, entitlementRevision: 7 });

    expect(successor.success).toBe(true);
    expect(successor.results).toEqual([
      { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`, outcome: 'converged' },
      { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.viewer}`, outcome: 'converged' },
    ]);
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(7);
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBe(7);

    // 3. The revision-5 call whose claim was lost lands LAST, after the successor already reported
    //    revision 7 successful. It has to be refused. Left `unchanged` at step 2 the stored fence
    //    was still 3, this write passed it, and the tenant ran on revision 5's grant while the
    //    operation timeline said 7 succeeded — with no successor retry left to repair it.
    const stalled = await service.bootstrapRoles({ ...request, entitlementRevision: 5 });

    expect(stalled).toEqual({
      success: false,
      realm: REALM,
      results: [],
      failedResource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`,
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.revisionSuperseded,
    });
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(7);
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBe(7);
  });

  // The same finding's second half. A converge that stamped one role and died on the other left
  // the two on different revisions permanently, because the next run called the already-correct
  // one `unchanged` — and it reported that split as a success.
  it('brings a partially-stamped role set onto one revision instead of reporting success over a split', async () => {
    const backing = harness(
      async (pointer) =>
        resolvedSnapshot({ entitlementRevision: pointer.entitlementRevision }) as never,
    );
    const write = backing.iam.upsertRole.bind(backing.iam);
    let viewerFailed = false;
    jest
      .spyOn(backing.iam, 'upsertRole')
      .mockImplementation(async (input, tenantId, actorId, roleId, options) => {
        if (roleId === TENANT_BOOTSTRAP_ROLE_IDS.viewer && !viewerFailed) {
          viewerFailed = true;
          throw new Error('the role write started and did not finish');
        }
        return write(input, tenantId, actorId, roleId, options);
      });

    const partial = await backing.service.bootstrapRoles({ ...request, entitlementRevision: 3 });
    expect(partial.reason).toBe(TENANT_ROLE_BOOTSTRAP_REASONS.roleConvergeFailed);
    expect(backing.revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(3);
    expect(backing.revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBeUndefined();

    const repaired = await backing.service.bootstrapRoles({ ...request, entitlementRevision: 7 });

    expect(repaired.success).toBe(true);
    // It reported success, so the two roles must agree on which revision decided them. Left at 3,
    // `prod.admin` stays open to any in-flight write below 7 forever.
    expect(backing.revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBe(7);
    expect(backing.revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBe(7);
  });

  // Round-2 finding 2. The fence was read off the generic role input, and `iam.controller.ts:308`
  // hands that input the request BODY, so any internal caller of `iam.roles.upsert` could set it.
  it('cannot have its entitlement fence set from a caller-supplied role body', async () => {
    const { service, iam, revisionFor } = harness();
    await iam.ensurePermissionCatalogEntries(REALM, ['alerts.alerts.read']);

    await iam.upsertRole(
      {
        id: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        name: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        permissionIds: ['alerts.alerts.read'],
        entitlementRevision: 99_999,
      },
      REALM,
      'actor-1',
    );

    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBeUndefined();

    /**
     * THE CONSEQUENCE CHANGED WITH THE `foreign` RULE, AND THE CHANGE IS RECORDED RATHER THAN
     * QUIETLY REWRITTEN.
     *
     * This used to assert that the authoritative bootstrap converged the hand-written role anyway.
     * It no longer does: `plannedOutcome` refuses to rewrite a role carrying no stamp, because that
     * refusal is what stops the role-repair sweep cutting a legacy 171-key `prod.admin` down to the
     * derived set, and what stops it reverting a tenant administrator's own edit.
     *
     * THE TRADE, STATED: a caller that can already reach `iam.roles.upsert` for another tenant can
     * now pre-create `prod.admin` and the derivation will decline it for ever. That caller could
     * always write whatever grant it liked into that role directly — this rule grants it nothing new
     * — and the refusal is REPORTED as `foreign` on the operation rather than silent. The round-2
     * finding this test exists for is unaffected and is the assertion above: a revision supplied in
     * a request body is still ignored, so nobody can lock the bootstrap out by claiming a revision.
     */
    const result = await service.bootstrapRoles(request);

    expect(result.success).toBe(true);
    expect(result.results).toEqual([
      { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`, outcome: 'foreign' },
      { resource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.viewer}`, outcome: 'created' },
    ]);
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.admin)).toBeUndefined();
    expect(revisionFor(TENANT_BOOTSTRAP_ROLE_IDS.viewer)).toBe(REVISION);
  });

  // Round-2 finding 3. `iam_roles` carries TWO unique indexes and both raise E11000. Treating every
  // duplicate as "a newer revision won" reported a permanent name collision as the retryable code,
  // so the saga re-drove it until the attempt budget was spent (RCA class 2).
  it('reports a permanent role-name collision as terminal rather than as a superseded revision', async () => {
    const { service, iam } = harness();
    await iam.ensurePermissionCatalogEntries(REALM, ['alerts.alerts.read']);
    // A different role already holds the name the bootstrap has to write. No retry clears this.
    await iam.upsertRole(
      {
        id: 'legacy-admin',
        name: TENANT_BOOTSTRAP_ROLE_IDS.admin,
        permissionIds: ['alerts.alerts.read'],
      },
      REALM,
      'actor-1',
    );

    // Rejects, so it is a 4xx the saga stops on. Reported as `revisionSuperseded` it would come
    // back as a RESOLVED failure the saga re-drives — which is what makes the two codes different.
    //
    // Round-3 finding 1: this assertion only reaches the classification because `store()` now wires
    // the real security-transaction wrapper. Without the pass-through at
    // `live-reader-security-outbox.service.ts:210`, the wrapper replaces this refusal with
    // `SecurityEnforcementIncompleteError` and the run resolves as retryable `role_converge_failed`
    // instead of rejecting — which is exactly what the five-argument harness could not see.
    await expect(service.bootstrapRoles(request)).rejects.toThrow(BadRequestException);
    await expect(service.bootstrapRoles(request)).rejects.toThrow(/already used by another role/);
  });

  // Round-3 finding 2. The duplicate-key classification re-reads AFTER the write failed — and,
  // inside a transaction, after the abort released its locks — so a concurrent `deleteRole` can
  // clear the conflict in that window. Inferring the terminal name collision from "no role row"
  // reported a cleared conflict as PERMANENT, and the saga stops on a 4xx: the one direction that
  // cannot be repaired by a retry.
  it('re-drives a duplicate-key collision whose cause has vanished instead of calling it a name collision', async () => {
    const { service, roleModel, roleIds } = harness();
    const rejecting = {
      session: () => rejecting,
      lean: () => rejecting,
      sort: () => rejecting,
      exec: async () => {
        throw Object.assign(new Error('E11000 duplicate key error collection'), { code: 11000 });
      },
    };
    // The write collides, and by the time the classifier looks, neither cause is there: no role
    // carries this id, and no other role holds the name.
    jest.spyOn(roleModel, 'findOneAndUpdate').mockReturnValueOnce(rejecting as never);

    await expect(service.bootstrapRoles(request)).resolves.toEqual({
      success: false,
      realm: REALM,
      results: [],
      failedResource: `role:${TENANT_BOOTSTRAP_ROLE_IDS.admin}`,
      // Retryable, and honest: a converge started and did not finish. Not `already used by another
      // role`, which no observation supports.
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.roleConvergeFailed,
    });
    expect(roleIds()).toEqual([]);
  });

  it('refuses a tenantAggregateId that is not a UUID, so a correlation key joins to something', async () => {
    const { service, roleIds } = harness();

    // The canonical grammar, not a loose UUID regex: this is byte-identical to
    // `TENANT_ID_PATTERN` (`services/tenancy/src/models/tenant.model.ts:29`), the pattern the
    // aggregate is actually stored under. An id this refuses is one the tenancy store would have
    // refused, so a value that reaches here can be joined back to a real row.
    for (const rejected of [
      'aggregate-1',
      // 32 hex digits with hyphens in them, which is not a UUID: version nibble 9, variant 0.
      '2f0d4d0a-2f4e-9a0a-0c2b-5c9f0b0a1d33',
      // Uppercase. The id is minted once and immutable, so a case variant is a second id.
      AGGREGATE_ID.toUpperCase(),
      '',
    ]) {
      await expect(
        service.bootstrapRoles({ ...request, tenantAggregateId: rejected }),
      ).rejects.toThrow('tenantAggregateId must be a UUID');
    }
    expect(roleIds()).toEqual([]);
  });

  it('carries the tenantAggregateId into a durable audit record', async () => {
    const { service, audit } = harness();

    await service.bootstrapRoles(request);

    const [entry] = audit.record.mock.calls
      .map(([call]) => call)
      .filter((call) => call.action === 'iam.tenant.bootstrap_roles');
    expect(entry).toMatchObject({
      tenantId: REALM,
      decision: 'allow',
      context: {
        tenantAggregateId: AGGREGATE_ID,
        planId: PLAN_ID,
        entitlementRevision: REVISION,
      },
    });
  });

  it('refuses a snapshot that answers for another tenant or another plan', async () => {
    const other = harness(async () => resolvedSnapshot({ tenantId: 'someone-else' }) as never);
    await expect(other.service.bootstrapRoles(request)).rejects.toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.snapshotMismatch,
    );
    expect(other.roleIds()).toEqual([]);

    const wrongPlan = harness(async () => resolvedSnapshot({ planId: 'free' }) as never);
    await expect(wrongPlan.service.bootstrapRoles(request)).rejects.toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.snapshotMismatch,
    );
    expect(wrongPlan.roleIds()).toEqual([]);
  });

  it('refuses a reply that is not a snapshot at all rather than reading an empty grant out of it', async () => {
    const { service, roleIds } = harness(async () => ({ status: 'resolved' }) as never);

    await expect(service.bootstrapRoles(request)).resolves.toEqual({
      success: false,
      realm: REALM,
      results: [],
      reason: TENANT_ROLE_BOOTSTRAP_REASONS.snapshotMalformed,
    });
    expect(roleIds()).toEqual([]);
  });

  it('takes only the snapshot pointer as input — the reader is asked for exactly what was requested', async () => {
    const { service, reader } = harness();

    await service.bootstrapRoles(request);

    expect(reader?.read).toHaveBeenCalledWith({
      tenantId: REALM,
      planId: PLAN_ID,
      entitlementRevision: REVISION,
    });
  });

  it('never names a user or a password', () => {
    expect(
      namesNoUserOrPassword(
        readFileSync(join(__dirname, 'tenant-role-bootstrap.service.ts'), 'utf8'),
      ),
    ).toBe(true);
  });

  // The gate above reads today's file and passes. That alone proves nothing: a check that has
  // never been observed failing is indistinguishable from a check that cannot fail. The predicate
  // is separated from the file read for exactly this — the forbidden mutation is fed to it here.
  it('the user/password gate goes red on a forbidden mutation', () => {
    expect(namesNoUserOrPassword('const specs = deriveRoleSpecs(capabilities);')).toBe(true);
    expect(namesNoUserOrPassword('await this.keycloak.resetPassword(userId);')).toBe(false);
    expect(namesNoUserOrPassword('const password = input.password;')).toBe(false);
    // And the comment stripping is not what makes the real file pass — a mention in prose is
    // allowed, a mention in code is not.
    expect(namesNoUserOrPassword('// this file never calls resetPassword\nconst a = 1;')).toBe(
      true,
    );
  });
});

/**
 * The user/password gate as a predicate over source text, separated from the file it reads so a
 * forbidden mutation can be put to it directly.
 *
 * Comments are stripped first, and deliberately: the file's own header explains that it names no
 * user and no password, and a gate that its own documentation can fail is the
 * checker-searches-the-wrong-surface trap this programme has already paid for once.
 */
export function namesNoUserOrPassword(source: string): boolean {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return (
    !/password/i.test(code) && !/createUser|KeycloakAdmin|resetPassword|credential/i.test(code)
  );
}

describe('the derivation from the entitlement snapshot', () => {
  it('keeps explicit-only deletion assignable without granting it through defaults or repair', () => {
    expect(CAPABILITY_PACK_CATALOG.find(entry => entry.id === 'recordings')?.permissions).toContain('recording.files.delete');
    for (const role of deriveRoleSpecs(['recordings'])) expect(role.permissionIds).not.toContain('recording.files.delete');
    const withoutSensitive = CAPABILITY_PACK_CATALOG.map(entry => ({ ...entry, permissions: entry.permissions.filter(permission => permission !== 'recording.files.delete') }));
    expect(capabilityGrantFingerprint(withoutSensitive)).toBe(capabilityGrantFingerprint());
  });

  it('changes the repair fingerprint from the prior implicit-delete default policy', () => {
    const prior = CAPABILITY_PACK_CATALOG.filter(entry => entry.authSurface === 'human' || entry.authSurface === 'human-and-machine').map(entry => {
      const permissions = [...entry.permissions].sort();
      const management = new Set(['iam.permissions.read', 'iam.roles.read', 'iam.bindings.read', 'iam.revocations.read', 'iam.audit.read', 'legal.acceptances.read']);
      return `${entry.id}=${permissions.join(',')};viewer=${permissions.filter(permission => (permission.split('.')[2] === 'read' && !management.has(permission)) || (entry.id === 'live-video' && permission === 'ws.tickets.execute')).join(',')}`;
    }).sort().join('|');
    let oldHash = 0x811c9dc5;
    for (const character of prior) oldHash = Math.imul(oldHash ^ character.charCodeAt(0), 0x01000193) >>> 0;
    expect(capabilityGrantFingerprint()).not.toBe(oldHash.toString(16).padStart(8, '0'));
  });

  it('changes the repair fingerprint from the old admin-pool-only contract', () => {
    const oldMaterial = CAPABILITY_PACK_CATALOG.filter((entry) => entry.authSurface !== 'machine')
      .map((entry) => `${entry.id}=${[...entry.permissions].sort().join(',')}`).sort().join('|');
    let oldHash = 0x811c9dc5;
    for (const character of oldMaterial) oldHash = Math.imul(oldHash ^ character.charCodeAt(0), 0x01000193) >>> 0;
    expect(capabilityGrantFingerprint()).not.toBe(oldHash.toString(16).padStart(8, '0'));
  });
  it('maps capabilities to permissions through the capability pack catalog', () => {
    const [admin, viewer] = deriveRoleSpecs(CAPABILITIES);

    expect(admin.permissionIds).toEqual(ADMIN_PERMISSIONS);
    expect(viewer.permissionIds).toEqual(VIEWER_PERMISSIONS);
  });

  it('does not grant supervision permissions merely by recognizing their catalog names', () => {
    const [admin, viewer] = deriveRoleSpecs(['site-topology']);
    for (const role of [admin, viewer]) {
      expect(role.permissionIds).not.toContain('topology.supervision.read');
      expect(role.permissionIds).not.toContain('topology.supervision.configure');
    }
  });

  it('leaves machine-only capability packs out of a human role', () => {
    // `external-ingest` is `authSurface: machine`: its keys belong to device and service-client
    // identities, and a person holding them would be a machine identity acting as a user.
    const [admin] = deriveRoleSpecs(['alerts', 'external-ingest']);

    expect(admin.permissionIds).not.toContain('lpr.recognitions.ingest');
    expect(admin.permissionIds).not.toContain('media.alert_ingest.ingest');
  });

  it('excludes only management reads and grants only the entitled Live ticket exception', () => {
    const [, viewer] = deriveRoleSpecs(['alerts', 'admin-iam', 'live-video', 'external-ingest']);
    expect(viewer.permissionIds).toEqual([
      'alerts.alerts.read', 'alerts.response_policies.read', 'alerts.stats.read', 'camera.streams.read', 'ws.tickets.execute',
    ]);
    const [, withoutLive] = deriveRoleSpecs(['alerts', 'admin-iam', 'external-ingest']);
    expect(withoutLive.permissionIds).toEqual(['alerts.alerts.read', 'alerts.response_policies.read', 'alerts.stats.read']);
    expect(viewer.permissionIds).not.toContain('alerts.response_policies.configure');
    const [, withoutAlerts] = deriveRoleSpecs(['live-video']);
    expect(withoutAlerts.permissionIds).not.toContain('alerts.response_policies.read');
    expect(viewer.permissionIds).not.toContain('camera.ptz.control');
  });

  it('refuses a capability it cannot map instead of silently granting less than the plan', () => {
    expect(() => deriveRoleSpecs(['alerts', 'a-pack-that-does-not-exist'])).toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.capabilityUnknown,
    );
  });

  it('refuses a plan that resolves to no human permission rather than creating empty roles', () => {
    expect(() => deriveRoleSpecs([])).toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.capabilityGrantsNothing,
    );
    expect(() => deriveRoleSpecs(['external-ingest'])).toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.capabilityGrantsNothing,
    );
  });

  it('refuses with a BadRequest, so the saga treats a bad plan as terminal and stops', () => {
    expect(() => deriveRoleSpecs(['nope'])).toThrow(BadRequestException);
  });

  it('carries no operator-reserved permission key into any tenant role', () => {
    // Structural, not a snapshot of today's catalog: the day a pack gains a `platform.*` key this
    // goes red in the lane that owns the grant, not in a customer realm.
    const reserved = CAPABILITY_PACK_CATALOG.flatMap((entry) =>
      entry.permissions.filter((permission) => permission.split('.')[0] === 'platform'),
    );

    expect(reserved).toEqual([]);
  });

  // The two capability lists are the owner's approved per-tier table; that they are what the
  // deployed catalogue actually carries is pinned separately, and exactly, by
  // `tools/deploy/tenancy-plan-catalogue.test.mjs` -- so neither file restates the other's rule.
  const STARTER_CAPABILITIES = [
    'platform-core',
    'dashboard',
    'alerts',
    'live-video',
    'recordings',
    'site-topology',
    'watchlist',
    'analytics',
    'admin-iam',
  ];
  const BUSINESS_CAPABILITIES = [...STARTER_CAPABILITIES, 'lnpr', 'reports', 'integrations'];
  // The exact sets both paying plans derived BEFORE this lane moved `iam.permissions.read` off
  // `platform-core` onto `admin-iam`. Kept as the pre-change snapshot rather than rewritten to
  // today's answer: the claim being proven is that a paying customer LOST nothing, and an exact
  // list edited in the same commit as the change it is meant to police cannot prove that.
  const STARTER_ADMIN_PERMISSIONS_BEFORE = [
    'alerts.alerts.read',
    'alerts.alerts.write',
    'analytics.history.read',
    'analytics.kpis.read',
    'camera.ptz.control',
    'camera.registry.delete',
    'camera.registry.read',
    'camera.registry.write',
    'camera.streams.read',
    'dashboard.events.read',
    'dashboard.snapshots.read',
    'iam.bindings.read',
    'iam.permissions.read',
    'iam.roles.read',
    'recording.files.read',
    'recording.signed_urls.export',
    'topology.agents.read',
    'topology.ai_rule_criteria.read',
    'topology.ai_rule_criteria.write',
    'topology.features.read',
    'topology.polygons.delete',
    'topology.polygons.read',
    'topology.polygons.write',
    'topology.sites.read',
    'topology.zones.read',
    'watchlist.alerting.configure',
    'watchlist.people.read',
  ];
  const BUSINESS_ADMIN_PERMISSIONS_BEFORE = [
    ...STARTER_ADMIN_PERMISSIONS_BEFORE,
    'integrations.subscriptions.read',
    'integrations.subscriptions.write',
    'integrations.webhooks.deliver',
    'lpr.policies.read',
    'lpr.settings.configure',
    'report.jobs.execute',
    'report.summary.read',
  ].sort();
  // The only key any paying plan GAINED. It gates nothing today -- no billing service exists -- and
  // it deliberately matches no PRODUCT matcher in `apps/web/lib/access-control.ts`, so it opens no
  // navigation. Every plan holds it because it rides on `platform-core`, which every plan already
  // held: `planCatalogueEntrySchema` refuses a degraded capability the plan does not already hold,
  // and putting the pay-to-restore route on a pack of its own would have meant adding that pack to
  // both paying tiers and widening the owner's approved per-tier table to admit it.
  const ADDED_PERMISSION = 'billing.subscription.read';
  const readsOf = (permissions: readonly string[]) =>
    permissions.filter((permission) =>
      (permission.split('.')[2] === 'read' && ![
        'iam.permissions.read', 'iam.roles.read', 'iam.bindings.read',
        'iam.revocations.read', 'iam.audit.read', 'legal.acceptances.read',
      ].includes(permission)) || permission === 'ws.tickets.execute');

  /**
   * THE KEYS THE PROVISIONED-TENANT-ACCESS LANE ADDED, LISTED RATHER THAN ABSORBED.
   *
   * The owner measured a console-provisioned customer holding 35 keys against the 171 a legacy
   * env-bootstrapped tenant holds: the dashboard was denied, the alert counters were denied, and
   * Access Control rendered a screen that could not save. The capability packs' `permissions` arrays
   * had been token samples of each area rather than the grant, and this is the difference.
   *
   * EVERY KEY HERE HAS A GATEWAY ROUTE THAT REQUIRES IT — verified against
   * `@RequirePermission` across `services/api-gateway/src` — except `ws.tickets.execute`, which
   * `api/ws/ws-ticket.controller.ts` guards with `@Roles('admin','viewer')` and which every live
   * surface calls before a stream opens. Keys a legacy `prod.admin` holds but no route requires
   * (`alerts.alerts.delete`, `watchlist.matches.read`, `analytics.tree_grid.read`, the
   * `operations.*` family) are deliberately absent: a grant that opens nothing is a decoy.
   *
   * Listed as an explicit array beside the pre-lane snapshot, rather than folded into it, so the
   * exact set stays pinned AND the addition stays reviewable — an exact list edited in the same
   * commit as the change it polices proves nothing.
   *
   * MUTATION PROOF: drop `iam.bindings.grant` from `admin-iam`'s array in
   * `libs/shared/src/domain/capability-pack-catalog.ts` and both plans go red.
   */
  const STARTER_ADMIN_PERMISSIONS_ADDED = [
    'alerts.response_policies.configure',
    'alerts.response_policies.read',
    'alerts.stats.read',
    'alerts.types.configure',
    'analytics.camera_resets.execute',
    'analytics.conversion.read',
    'analytics.directory.read',
    'analytics.floor_traffic.read',
    'analytics.global_kpis.read',
    'analytics.hot_cold_zones.read',
    'analytics.infrastructure.read',
    'analytics.leaderboards.read',
    'analytics.perimeters.delete',
    'analytics.perimeters.read',
    'analytics.trends.read',
    'dashboard.history.read',
    'iam.audit.read',
    'iam.bindings.grant',
    'iam.bindings.revoke',
    'iam.permissions.delete',
    'iam.permissions.write',
    'iam.revocations.read',
    'iam.revocations.revoke',
    'iam.roles.delete',
    'iam.roles.write',
    'legal.acceptances.read',
    // Retention configuration is a default management action; physical deletion remains explicit-only.
    'recording.retention.configure',
    'topology.agents.delete',
    'topology.agents.write',
    // DEVICE ENROLMENT IS NOT HERE, and its absence is the assertion rather than an omission.
    //
    // It was briefly folded into the BASE `site-topology` pack, so both tiers derived
    // `topology.device_identity.configure` and `topology.device_certificates.*` whether or not the
    // operator had sold anything. THE OWNER REVERSED THAT: enrolling your own connector is a
    // commercial decision of the same shape as Watchlist or LPR, and some customers will have their
    // box set up for them and should never see the screen. It is now its own `devices` capability
    // pack, so these three keys arrive only when that module is composed onto a tenant -- which
    // means they must NOT appear in a derivation driven by the tier capability lists above.
    //
    // Before either arrangement they were granted by no pack at all, which is what blocked every
    // console-created customer at setup while legacy tenants -- whose flat 171-key role happened to
    // include them -- kept working. That is why the module exists rather than the keys being dropped.
    'topology.features.delete',
    'topology.features.write',
    'topology.sites.delete',
    'topology.sites.write',
    'topology.zones.delete',
    'topology.zones.write',
    'watchlist.people.delete',
    'watchlist.people.write',
    'ws.tickets.execute',
  ];
  // BILL-001 gives the Number-plate screens and scheduled report delivery to `business` alone, so
  // `analytics.lnpr.read` rides `lnpr` rather than `analytics` — `analytics` is in both tiers, and
  // putting it there would hand every starter customer the plate data the owner reserved.
  const BUSINESS_ADMIN_PERMISSIONS_ADDED = [
    ...STARTER_ADMIN_PERMISSIONS_ADDED,
    'analytics.lnpr.read',
    'lpr.authorities.notify',
    'lpr.policies.write',
    'lpr.purposes.read',
    'lpr.purposes.write',
    'lpr.visits.annotate',
    'report.recipients.configure',
    'report.recipients.read',
    'report.template_data.read',
    'report.uploads.write',
  ];

  const payingPlans: ReadonlyArray<[string, string[], string[], string[]]> = [
    [
      'starter',
      STARTER_CAPABILITIES,
      STARTER_ADMIN_PERMISSIONS_BEFORE,
      STARTER_ADMIN_PERMISSIONS_ADDED,
    ],
    [
      'business',
      BUSINESS_CAPABILITIES,
      BUSINESS_ADMIN_PERMISSIONS_BEFORE,
      BUSINESS_ADMIN_PERMISSIONS_ADDED,
    ],
  ];

  it.each(payingPlans)(
    'derives the %s plan as everything it held before this lane, plus the named additions',
    (_planId, capabilities, before, added) => {
      const [admin, viewer] = deriveRoleSpecs(capabilities);
      const expected = [...before, ADDED_PERMISSION, ...added].sort();

      expect(admin.permissionIds).toEqual(expected);
      expect(viewer.permissionIds).toEqual(readsOf(expected));
      // Stated again as a subset so a failure says WHICH half broke: a permission REMOVED from a
      // paying customer reads very differently from an unexpected one added.
      expect(before.filter((permission) => !admin.permissionIds.includes(permission))).toEqual([]);
    },
  );

  /**
   * NO MACHINE-GRADE KEY REACHES A HUMAN ROLE, whatever the packs say.
   *
   * A legacy `prod.admin` carries 51 `mongo.*`/`redis.*`/`storage.*` keys plus device and ingest
   * credentials; none of them gates a route, none was ever needed by a person, and this lane's whole
   * failure mode would be "fix the grant by copying the 171". Structural rather than a snapshot: the
   * day someone adds one to a human pack this goes red in the lane that did it.
   */
  it.each(payingPlans)('grants the %s plan no machine-grade key', (_planId, capabilities) => {
    const machineShaped = /^(mongo|redis|storage|device|service_identity)\.|\.ingest$/;
    const [admin, viewer] = deriveRoleSpecs(capabilities);

    expect(admin.permissionIds.filter((permission) => machineShaped.test(permission))).toEqual([]);
    expect(viewer.permissionIds.filter((permission) => machineShaped.test(permission))).toEqual([]);
  });

  it('derives a pay-only, non-empty role pair from platform-core alone', () => {
    // BILL-001's degraded set is exactly ['platform-core'], so this IS the lapsed customer's role
    // derivation. `deriveRoleSpecs` refuses a grant whose `*.*.read` subset is empty -- two empty
    // roles reported as a successful bootstrap is an operator being told a tenant is ready when
    // nobody in it can do anything -- so a permission-less `platform-core` would make a lapsed
    // tenant's bootstrap FAIL rather than sign in, which is the lockout the owner ruled against.
    // `billing.subscription.read` is a `*.*.read` key, so both roles come back non-empty, and they
    // carry that key and nothing else: pay-only, in the derivation the product actually runs.
    const [admin, viewer] = deriveRoleSpecs(['platform-core']);
    expect(admin.permissionIds).toEqual(['billing.subscription.read']);
    expect(viewer.permissionIds).toEqual(['billing.subscription.read']);

    // The refusal is still live and still reachable, pinned on a machine-surface pack whose keys
    // `deriveRoleSpecs` skips. Without this the guard could be deleted and nothing would go red.
    expect(() => deriveRoleSpecs(['external-ingest'])).toThrow(
      TENANT_ROLE_BOOTSTRAP_REASONS.capabilityGrantsNothing,
    );
  });
});

describe('the reserved-key guard on the catalog-seeding path', () => {
  const originalOperatorRealm = process.env.PLATFORM_OPERATOR_REALM;

  beforeEach(() => {
    delete process.env.PLATFORM_OPERATOR_REALM;
  });

  afterAll(() => {
    if (originalOperatorRealm === undefined) delete process.env.PLATFORM_OPERATOR_REALM;
    else process.env.PLATFORM_OPERATOR_REALM = originalOperatorRealm;
  });

  // The catalog test above only says TODAY's packs carry no `platform.*` key. It would stay green
  // with the guard deleted. This one drives the guard itself, so removing it turns this red.
  it('refuses a platform.* key for a customer tenant and writes no catalog row', async () => {
    const { iam, catalogKeys } = store();

    await expect(
      iam.ensurePermissionCatalogEntries(REALM, ['alerts.alerts.read', 'platform.tenants.view']),
    ).rejects.toThrow(/operator-reserved permission keys/);

    // `ensurePermissionCatalogEntry` upserts with no governance check of its own, so "it threw" is
    // not the property that matters — "it wrote nothing" is. A guard that refuses after seeding
    // the row has already materialised the key.
    expect(catalogKeys()).toEqual([]);
  });

  it('allows the same key for the operator realm, so the guard is a boundary and not a ban', async () => {
    process.env.PLATFORM_OPERATOR_REALM = 'veyviz-operators';
    const { iam, catalogKeys } = store();

    await iam.ensurePermissionCatalogEntries('veyviz-operators', ['platform.tenants.view']);

    expect(catalogKeys()).toEqual(['platform.tenants.view']);
  });
});

/**
 * Round-5 finding 2. The fake session's retry gate decides whether a thrown error is re-run or
 * surfaces to the service, so it decides what every concurrency and failure-classification test in
 * this file observes — and it was wrong twice while no standing test drove it at all. It was proven
 * only by hand-mutating it, which rots the moment nobody remembers to. It is driven here instead.
 */
describe("the fake session's transaction gate matches the installed driver", () => {
  /**
   * Every negative case below throws the error under test ONCE and then throws a plain `Error` the
   * gate can never retry. That second throw is not decoration: `driverWithTransaction` loops on the
   * driver's own 120-second clock, so a gate that wrongly retried would otherwise spin for two
   * minutes before the assertion could report it. Measured, not assumed — proving the
   * `MongoInvalidArgumentError` exclusion with a plain `throw excluded` reached 25,842,737 attempts
   * before it stopped. With the trip-wire the same regression rejects on the second attempt with
   * the WRONG error, so `rejects.toBe(...)` fails in milliseconds and names it.
   */
  const throwsOnce = (error: unknown, attempts: { count: number }) => async () => {
    attempts.count += 1;
    throw attempts.count === 1
      ? error
      : new Error('the gate retried an error the driver aborts and rethrows');
  };

  it('retries a MongoError the server labelled TransientTransactionError', async () => {
    // `addErrorLabel` is the driver's own API for the private label set `hasErrorLabel` reads, so
    // this is a genuinely labelled error rather than a property assigned onto one.
    const transient = new MongoError('WriteConflict');
    transient.addErrorLabel('TransientTransactionError');
    let attempts = 0;

    await driverWithTransaction(async () => {
      attempts += 1;
      if (attempts === 1) throw transient;
    });

    expect(attempts).toBe(2);
  });

  it('does NOT retry a MongoInvalidArgumentError, even carrying that label', async () => {
    // The exclusion round 5 found missing. It IS a `MongoError`, so an `instanceof MongoError` gate
    // alone re-runs a handler the driver would have aborted on.
    const excluded = new MongoInvalidArgumentError('callback must return a Promise');
    excluded.addErrorLabel('TransientTransactionError');
    const attempts = { count: 0 };

    await expect(driverWithTransaction(throwsOnce(excluded, attempts))).rejects.toBe(excluded);
    expect(attempts.count).toBe(1);
  });

  it('does NOT retry a plain Error carrying a hand-attached errorLabels array', async () => {
    // Round 4's fabrication, put to the gate directly: the shape that used to buy the concurrency
    // test a convergence the driver would never grant it.
    const fabricated = Object.assign(new Error('E11000 duplicate key error collection'), {
      code: 11000,
      errorLabels: ['TransientTransactionError'],
    });
    const attempts = { count: 0 };

    await expect(driverWithTransaction(throwsOnce(fabricated, attempts))).rejects.toBe(fabricated);
    expect(attempts.count).toBe(1);
  });

  it('does NOT retry an unlabelled MongoError, which is what a duplicate key inside a transaction is', async () => {
    const duplicateKey = Object.assign(new MongoError('E11000 duplicate key error collection'), {
      code: 11000,
    });
    const attempts = { count: 0 };

    await expect(driverWithTransaction(throwsOnce(duplicateKey, attempts))).rejects.toBe(
      duplicateKey,
    );
    expect(attempts.count).toBe(1);
  });
});
