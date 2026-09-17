import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import { BASE_TOOL_CAPABILITIES } from '@veyviz/contracts';
import { CAPABILITY_PACK_CATALOG_BY_ID } from '@veyviz/shared/dist/domain/capability-pack-catalog';
import type { TenantCreateRequestEntity } from '../models/tenant-create-request.model';
import type { TenantOperationEntity } from '../models/tenant-operation.model';
import type { TenantEntity } from '../models/tenant.model';
import { FakeCollection, fakeModel, tenantCollection } from '../testing/fake-mongo';
import { TenancyService } from '../tenancy.service';
import {
  D15_MIGRATION_MODULE_SETS,
  D15_MIGRATION_SOURCE_CATALOGUE_REVISION,
  SELLABLE_MODULE_IDS,
  migratedModuleSetFor,
  unsellableModules,
} from './tenant-modules';

// D15 names five modules: analytics, lpr, watchlist, forensics, operations-ledger. Two of those
// names do not survive contact with the capability-pack catalogue and both differences are asserted
// rather than left to a reader to notice.
test('a module id that is not a real capability pack is refused by name', () => {
  // `lpr` is spelled `lnpr` in the pack catalogue, and D15 says module keys map 1:1 onto that
  // catalogue. Composing the owner's spelling would sell a module that opens no screen.
  assert.deepEqual(unsellableModules(['lpr']), ['lpr']);
  assert.deepEqual(unsellableModules(['lnpr']), []);

  // `operations-ledger` HAS NO CAPABILITY PACK. The pack catalogue's own header names the whole
  // Operations Ledger family as granted by no pack and calls that an owner decision, so D15's fifth
  // module cannot be sold until somebody writes the pack. Refusing it here is the honest answer;
  // accepting it would record a sale that grants nothing.
  assert.deepEqual(unsellableModules(['operations-ledger']), ['operations-ledger']);
  assert.equal(CAPABILITY_PACK_CATALOG_BY_ID['operations-ledger'], undefined);

  assert.deepEqual(unsellableModules(['analytics', 'not-a-pack', 'watchlist', 'also-not']), [
    'not-a-pack',
    'also-not',
  ]);
});

test('a base tool and a machine pack are never sellable as modules', () => {
  // D15b: every customer already holds the base tools, so offering one as a module implies a
  // customer who did not buy it does not have it — which is the defect, not a tier.
  for (const baseTool of BASE_TOOL_CAPABILITIES) {
    assert.deepEqual(
      unsellableModules([baseTool]),
      [baseTool],
      `${baseTool} is a base tool and must not be sellable`,
    );
  }
  // AGENTS.md: a user credential must never stand in for a device. `external-ingest` carries the
  // device and service-client ingest keys.
  assert.deepEqual(unsellableModules(['external-ingest']), ['external-ingest']);

  // POSITIVE CONTROL. Without it a `SELLABLE_MODULE_IDS` that collapsed to empty would pass every
  // refusal above by refusing everything.
  assert.deepEqual(unsellableModules(['analytics', 'lnpr', 'watchlist', 'forensics']), []);
  assert.ok(SELLABLE_MODULE_IDS.length >= 4, 'the sellable module list collapsed');
});

// D15d, owner-ruled 2026-08-20: "API access" is not sellable until there is a product around it.
// `integrations` is a real, human capability pack that is NOT a base tool, so both structural
// subtractions admit it — which is exactly why the withdrawal has to be a named one.
//
// This is the module the resolver's fence would otherwise have admitted the moment a write path
// composed it. Latent on this branch (no operator write path exists here yet) and live the day
// `mtp/console-plan-features` lands, which is why it is closed here rather than there.
//
// MUTATION PROOF: delete the `!DEFERRED_MODULE_IDS.includes(pack.id)` clause from
// `SELLABLE_MODULE_IDS` and the first assertion goes red with `[]`.
test('a deferred pack is refused by name, not silently offered', () => {
  assert.deepEqual(unsellableModules(['integrations']), ['integrations']);
  assert.ok(!SELLABLE_MODULE_IDS.includes('integrations'));
  // IT EXISTS. Without this the refusal above would also pass for a typo, and D15d is a withdrawal
  // of a real pack rather than a statement that the id is unknown — it returns to the list when the
  // screen exists, by deleting the entry.
  assert.ok(CAPABILITY_PACK_CATALOG_BY_ID.integrations, 'integrations is a real capability pack');
  // AND ONLY THAT ONE. A subtraction that widened would silently un-sell a module the owner sells.
  assert.deepEqual(
    unsellableModules(['analytics', 'lnpr', 'watchlist', 'forensics', 'reports']),
    [],
  );
});

test('the D15 migration table conserves every existing customer feature set exactly', () => {
  // The migration's whole safety claim, asserted as an equality: it moves WHERE a feature comes
  // from, never WHICH features a customer has. The tier attributes are the post-D15 seeded lists
  // (`deploy/config/environments/veyviz-staging.json`), the module sets are the table, and the
  // union is what each customer had before D15.
  const before = {
    starter: [
      'platform-core',
      'dashboard',
      'alerts',
      'live-video',
      'recordings',
      'site-topology',
      'watchlist',
      'analytics',
      'admin-iam',
    ],
    business: [
      'platform-core',
      'dashboard',
      'alerts',
      'live-video',
      'recordings',
      'site-topology',
      'watchlist',
      'analytics',
      'admin-iam',
      'lnpr',
      'reports',
      'integrations',
    ],
  };
  const tierAttributes: Record<string, string[]> = {
    starter: [],
    business: ['reports', 'integrations'],
  };

  for (const [planId, expected] of Object.entries(before)) {
    const moduleSet = migratedModuleSetFor(planId);
    assert.ok(moduleSet, `${planId} must have a recorded migration`);
    assert.deepEqual(
      [...new Set([...BASE_TOOL_CAPABILITIES, ...tierAttributes[planId], ...moduleSet])].sort(),
      [...expected].sort(),
      `${planId}: the migration must conserve the customer's feature set exactly`,
    );
    assert.deepEqual(unsellableModules(moduleSet), [], `${planId} composes only sellable modules`);
  }

  // A plan the table has never heard of gets NOTHING, not an empty set. Absent means "nobody has
  // composed this customer"; `[]` would record a decision to sell a negotiated customer nothing.
  assert.equal(migratedModuleSetFor('some-negotiated-plan'), undefined);

  // AND NEITHER DOES THE PROTOTYPE CHAIN. A plain index on an object literal answers `constructor`,
  // `toString` and `valueOf` with a FUNCTION, which the sweep then spreads — `[...aFunction]` throws
  // and, before the per-tenant `try` below, took every remaining tenant down with it.
  for (const inherited of ['constructor', 'toString', 'valueOf', '__proto__']) {
    assert.equal(migratedModuleSetFor(inherited), undefined, `${inherited} is not a plan`);
  }
});

/**
 * The boot migration itself, driven through `TenancyService.onModuleInit` — the seam it actually
 * runs on. The index half of that method is exercised by `tenancy-boot-index.spec.ts`; these fakes
 * satisfy it so the module half can be reached.
 */
function bootService(tenants: FakeCollection) {
  const createRequests = {
    createIndexes: async () => undefined,
    listIndexes: async () => [{ key: { idempotencyKey: 1 }, unique: true }],
  };
  return new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(new FakeCollection()) as unknown as Model<TenantOperationEntity>,
    createRequests as unknown as Model<TenantCreateRequestEntity>,
  );
}

function tenantRow(id: string, slug: string, planId: string) {
  return {
    id,
    slug,
    displayName: slug,
    lifecycleState: 'ACTIVE',
    planId,
    planRevision: 1,
    entitlementRevision: 4,
    dataRegion: 'asia-south1',
    isolationTier: 'shared',
  };
}

test('boot converts an implicit tier feature set into a recorded module set, once', async () => {
  const tenants = tenantCollection();
  tenants.insert(tenantRow('t-1', 'acme', 'starter'));
  tenants.insert(tenantRow('t-2', 'globex', 'business'));
  // A plan nobody recorded a migration for. It must be left ALONE, not written as `[]`.
  tenants.insert(tenantRow('t-3', 'negotiated-co', 'bespoke-annual'));

  await bootService(tenants).onModuleInit();

  const rows = new Map(
    (tenants.findSync({}) as Array<Record<string, unknown>>).map((row) => [row.id as string, row]),
  );
  assert.deepEqual(rows.get('t-1')?.moduleSet, [...D15_MIGRATION_MODULE_SETS.starter]);
  assert.deepEqual(rows.get('t-2')?.moduleSet, [...D15_MIGRATION_MODULE_SETS.business]);
  assert.equal(rows.get('t-3')?.moduleSet, undefined);

  // RECORDED, not silent: the row says the composition was inherited rather than sold, and which
  // catalogue revision the inherited list was read at.
  assert.equal(rows.get('t-1')?.moduleSetOrigin, 'd15_tier_migration');
  assert.equal(
    rows.get('t-1')?.moduleSetMigratedFromCatalogueRevision,
    D15_MIGRATION_SOURCE_CATALOGUE_REVISION,
  );
  assert.equal(rows.get('t-1')?.moduleRevision, 1);
  assert.equal(rows.get('t-3')?.moduleSetOrigin, undefined);
});

test('boot never overwrites a composition an operator already made', async () => {
  const tenants = tenantCollection();
  // An operator composed this starter customer with LPR and took analytics away. A migration that
  // wrote unconditionally would hand analytics back and take LPR off — undoing a sale on every pod
  // restart, silently.
  tenants.insert({
    ...tenantRow('t-1', 'acme', 'starter'),
    moduleSet: ['lnpr'],
    moduleRevision: 5,
    moduleSetOrigin: 'operator_composed',
  });

  await bootService(tenants).onModuleInit();
  // Twice, because idempotence under a re-run is the property that makes two rolling pods safe.
  await bootService(tenants).onModuleInit();

  const [row] = tenants.findSync({}) as Array<Record<string, unknown>>;
  assert.deepEqual(row.moduleSet, ['lnpr']);
  assert.equal(row.moduleRevision, 5);
  assert.equal(row.moduleSetOrigin, 'operator_composed');
});

/**
 * THE RACE THE `$exists: false` PREDICATE ON THE UPDATE EXISTS FOR, and the only way to reach it.
 *
 * `boot never overwrites a composition an operator already made` cannot test this: the row it seeds
 * already carries a `moduleSet`, so the FIND filters it out and the update is never issued. Deleting
 * the predicate from the update left that test — and all 563 — green.
 *
 * This drives the sweep against a model whose `find` yields a row (as it did a moment before the
 * other writer landed) over a collection where the composition is already present. That is exactly
 * a second pod, or an operator on the console, writing between this sweep's read and its write.
 */
function racingTenantModel(tenants: FakeCollection, read: ReadonlyArray<Record<string, unknown>>) {
  return {
    ...fakeModel(tenants),
    find: () => ({ lean: () => ({ exec: async () => [...read] }) }),
  } as unknown as Model<TenantEntity>;
}

/**
 * THE SWEEP ASKS FOR UNCOMPOSED ROWS, and until this nothing said so.
 *
 * MEASURED: deleting `moduleSet: { $exists: false }` from the sweep's FIND left 578/578 green,
 * because the update below it still refuses a composed row — the predicate on the update carries
 * correctness (`M-R2` reddens), and the one on the find carries COST. Dropping it turns a scan of
 * uncomposed rows into a scan of every ACTIVE and SUSPENDED tenant on every pod start, and retires
 * the `unmigrated.length === 0` early return, so the header's "steady state is one query returning
 * nothing" quietly stops being true.
 *
 * The filter is asserted rather than the row count, because a wider filter and a correct one produce
 * IDENTICAL rows here: the correctness is in the update, so no outcome can distinguish them.
 *
 * MUTATION PROOF: drop the predicate from the find and this goes red.
 */
test('the boot sweep asks the store only for rows nobody has composed', async () => {
  const tenants = tenantCollection();
  tenants.insert(tenantRow('t-1', 'acme', 'starter'));
  const filters: Array<Record<string, unknown>> = [];
  const base = fakeModel(tenants);
  const recordingModel = {
    ...base,
    find: (filter: Record<string, unknown> = {}) => {
      filters.push(filter);
      return base.find(filter);
    },
  } as unknown as Model<TenantEntity>;

  await new TenancyService(
    recordingModel,
    fakeModel(new FakeCollection()) as unknown as Model<TenantOperationEntity>,
    {
      createIndexes: async () => undefined,
      listIndexes: async () => [{ key: { idempotencyKey: 1 }, unique: true }],
    } as unknown as Model<TenantCreateRequestEntity>,
  ).onModuleInit();

  assert.deepEqual(
    filters.map((filter) => filter.moduleSet),
    [{ $exists: false }],
  );
  // POSITIVE CONTROL: the sweep really ran against this store, so the assertion above is not passing
  // on a query that never happened.
  const [row] = tenants.findSync({}) as Array<Record<string, unknown>>;
  assert.deepEqual(row.moduleSet, [...D15_MIGRATION_MODULE_SETS.starter]);
});

test('a composition written between the sweep s read and its write is not overwritten', async () => {
  const tenants = tenantCollection();
  tenants.insert({
    ...tenantRow('t-1', 'acme', 'starter'),
    moduleSet: ['lnpr'],
    moduleRevision: 5,
    moduleSetOrigin: 'operator_composed',
  });

  const createRequests = {
    createIndexes: async () => undefined,
    listIndexes: async () => [{ key: { idempotencyKey: 1 }, unique: true }],
  };
  await new TenancyService(
    racingTenantModel(tenants, [{ id: 't-1', slug: 'acme', planId: 'starter' }]),
    fakeModel(new FakeCollection()) as unknown as Model<TenantOperationEntity>,
    createRequests as unknown as Model<TenantCreateRequestEntity>,
  ).onModuleInit();

  const [row] = tenants.findSync({}) as Array<Record<string, unknown>>;
  assert.deepEqual(row.moduleSet, ['lnpr']);
  assert.equal(row.moduleRevision, 5);
  assert.equal(row.moduleSetOrigin, 'operator_composed');
});

test('the sweep leaves the deletion chain and every unprovisioned row alone', async () => {
  const tenants = tenantCollection();
  // `ROLE_REPAIR_LIFECYCLE_STATES`' own reasoning, applied here: writing into a realm somebody has
  // asked us to erase is work in the wrong direction, `DELETED` is a tombstone whose realm is gone,
  // and composing a tenant mid-PROVISIONING is a RACE — the same customer would get different
  // Keycloak roles depending on whether a pod happened to restart before `bootstrap-iam-roles` ran.
  for (const [id, lifecycleState] of [
    ['t-draft', 'DRAFT'],
    ['t-provisioning', 'PROVISIONING'],
    ['t-deleting', 'DELETING'],
    ['t-deleted', 'DELETED'],
  ] as const) {
    tenants.insert({ ...tenantRow(id, id, 'starter'), lifecycleState });
  }
  tenants.insert({ ...tenantRow('t-active', 'active-co', 'starter'), lifecycleState: 'ACTIVE' });
  tenants.insert({ ...tenantRow('t-susp', 'susp-co', 'starter'), lifecycleState: 'SUSPENDED' });

  await bootService(tenants).onModuleInit();

  const rows = new Map(
    (tenants.findSync({}) as Array<Record<string, unknown>>).map((row) => [row.id as string, row]),
  );
  for (const id of ['t-draft', 't-provisioning', 't-deleting', 't-deleted']) {
    assert.equal(rows.get(id)?.moduleSet, undefined, `${id} must not be composed by the sweep`);
  }
  // The positive control, without which the assertions above would pass for a sweep that composed
  // NOBODY — which is how a filter that matches nothing looks exactly like a filter that works.
  assert.deepEqual(rows.get('t-active')?.moduleSet, [...D15_MIGRATION_MODULE_SETS.starter]);
  assert.deepEqual(rows.get('t-susp')?.moduleSet, [...D15_MIGRATION_MODULE_SETS.starter]);
});

test('one unwritable row does not abandon every tenant behind it', async () => {
  const tenants = tenantCollection();
  tenants.insert(tenantRow('t-1', 'first', 'starter'));
  tenants.insert(tenantRow('t-2', 'second', 'business'));

  const real = fakeModel(tenants);
  const createRequests = {
    createIndexes: async () => undefined,
    listIndexes: async () => [{ key: { idempotencyKey: 1 }, unique: true }],
  };
  await new TenancyService(
    {
      ...real,
      updateOne: (filter: Record<string, unknown>, update: Record<string, unknown>) => ({
        exec: async () => {
          if (filter.id === 't-1') throw new Error('mongo refused this write');
          return real.updateOne(filter, update).exec();
        },
      }),
    } as unknown as Model<TenantEntity>,
    fakeModel(new FakeCollection()) as unknown as Model<TenantOperationEntity>,
    createRequests as unknown as Model<TenantCreateRequestEntity>,
  ).onModuleInit();

  const rows = new Map(
    (tenants.findSync({}) as Array<Record<string, unknown>>).map((row) => [row.id as string, row]),
  );
  assert.equal(rows.get('t-1')?.moduleSet, undefined);
  // The one that follows the failure is the whole point: a single `try` around the LOOP left every
  // remaining customer unmigrated until the next pod start, which is a worse outage than the row
  // that failed.
  assert.deepEqual(rows.get('t-2')?.moduleSet, [...D15_MIGRATION_MODULE_SETS.business]);
});

test('a migration failure logs and lets the pod start rather than stopping every customer', async () => {
  // An unmigrated tenant still resolves to base tools plus tier attributes — a working product
  // missing the modules it bought. A tenancy that refuses to boot is every customer's provisioning
  // stopped. The next pod start retries, because the query IS the retry.
  const broken = {
    find: () => {
      throw new Error('mongo is unreachable');
    },
  };
  const createRequests = {
    createIndexes: async () => undefined,
    listIndexes: async () => [{ key: { idempotencyKey: 1 }, unique: true }],
  };
  const service = new TenancyService(
    broken as unknown as Model<TenantEntity>,
    fakeModel(new FakeCollection()) as unknown as Model<TenantOperationEntity>,
    createRequests as unknown as Model<TenantCreateRequestEntity>,
  );

  await assert.doesNotReject(() => service.onModuleInit());
});
