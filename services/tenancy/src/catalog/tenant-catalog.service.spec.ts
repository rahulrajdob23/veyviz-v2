import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose, { type Model } from 'mongoose';
import { tenantCatalogProjectionSchema } from '@veyviz/shared/dist/domain/tenant-catalog-projection';
import {
  TenantCatalogStateSchema,
  type TenantCatalogStateEntity,
} from '../models/tenant-catalog-state.model';
import type { TenantComponentStatusEntity } from '../models/tenant-component-status.model';
import type { TenantEntity } from '../models/tenant.model';
import {
  FakeCollection,
  fakeModel,
  tenantCollection,
  type FakeDocument,
} from '../testing/fake-mongo';
import { COMPONENT_STATUS_STATES, TenantCatalogService } from './tenant-catalog.service';
import {
  buildTenantCatalogProjection,
  canonicalJson,
  contentOf,
} from './tenant-catalog.projection';

const T0 = new Date('2026-08-11T10:00:00.000Z');
const T1 = new Date('2026-08-11T10:05:00.000Z');

/** The unique index this collection's whole one-row guarantee rests on. */
function catalogStateCollection(): FakeCollection {
  return new FakeCollection([['key']], { schemaVersion: 1 });
}

/** The row identity: one row per (tenant, component). */
function componentStatusCollection(): FakeCollection {
  return new FakeCollection([['tenantId', 'component']], { schemaVersion: 1 });
}

function seedTenant(collection: FakeCollection, slug: string, overrides: FakeDocument = {}) {
  return collection.insert({
    id: `11111111-1111-4111-8111-${slug
      .replace(/[^0-9a-f]/g, '0')
      .padEnd(12, '0')
      .slice(0, 12)}`,
    slug,
    displayName: slug.toUpperCase(),
    lifecycleState: 'PROVISIONING',
    planId: 'premium-shared',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    ...overrides,
  });
}

type Harness = {
  service: TenantCatalogService;
  state: FakeCollection;
  status: FakeCollection;
  tenants: FakeCollection;
};

function harness(
  options: {
    required?: readonly string[];
    stateModel?: ReturnType<typeof fakeModel>;
    state?: FakeCollection;
  } = {},
): Harness {
  const state = options.state ?? catalogStateCollection();
  const status = componentStatusCollection();
  const tenants = tenantCollection();
  const service = new TenantCatalogService(
    (options.stateModel ?? fakeModel(state)) as unknown as Model<TenantCatalogStateEntity>,
    fakeModel(status) as unknown as Model<TenantComponentStatusEntity>,
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    options.required,
  );
  return { service, state, status, tenants };
}

function storedCatalog(state: FakeCollection): FakeDocument {
  assert.equal(state.documents.length, 1, 'the catalog collection must hold exactly one row');
  return state.documents[0];
}

// T5. THE FLAW THE DESIGN PANEL FOUND IN TWO OF THREE CANDIDATE DESIGNS. If the revision moved on
// every publish attempt while an ack-pending failure is retryable, a component that acknowledged
// revision N would be re-checked against N+1 forever, and the loop could never converge. A spec
// that publishes once and acks once passes straight over it, which is why this test exists.
//
// MUTATION PROOF: delete the `canonicalJson(existing.content) === canonicalJson(content)` early
// return in publish() and this goes red at
//   'republishing an unchanged tenant set must not move the revision'
//   Expected: 1 / Received: 2
test('publish is content-idempotent: an unchanged tenant set republishes to the SAME revision, with no write', async () => {
  const { service, state, tenants } = harness();
  seedTenant(tenants, 'acme-corp');

  const first = await service.publish(T0);
  assert.deepEqual(first, { ok: true, revision: 1 });
  const generatedAtAfterFirst = storedCatalog(state).generatedAt;

  const second = await service.publish(T1);
  assert.equal(second.ok, true);
  assert.ok(second.ok);
  assert.equal(
    second.revision,
    1,
    'republishing an unchanged tenant set must not move the revision',
  );

  assert.equal(state.documents.length, 1);
  // No write at all — not even the clock. A document whose timestamp moves while its content does
  // not is a change nobody made.
  assert.equal(storedCatalog(state).generatedAt, generatedAtAfterFirst);
  assert.equal(storedCatalog(state).revision, 1);
});

// THE ONE TEST IN THIS FILE THAT DOES NOT USE THE DOUBLE, AND THE REASON IT CANNOT.
//
// `fake-mongo` stores what it is handed. Real mongoose does not: it MINIMIZES on insert and not on
// update (`lib/model.js:79` builds `saveToObjectOptions` with no `minimize` key, so
// `lib/document.js:3837` falls back to the schema default `true`; `lib/helpers/query/castUpdate.js`
// has no equivalent). The projection emits `reportCatalog[realm] = {}` deliberately, so under the
// default the FIRST publish stored a document with the whole `reportCatalog` key GONE — a document
// the same `safeParse` that had just validated it would refuse — and then every later comparison
// reported a change nobody made, republishing an unchanged tenant set to a new revision. The test
// above ('content-idempotent') passed straight over that, because the double is kinder than the
// driver. This is the same class as the placement lane's fake-mongo aliasing finding.
//
// No server is needed: `toObject()` reads the same schema-level `minimize` the save path falls back
// to, which is the flag under test.
//
// MUTATION PROOF: remove `minimize: false` from the @Schema in
// `models/tenant-catalog-state.model.ts` and this goes red at
//   'what mongoose would actually store must still be a valid catalog: ["reportCatalog"]'
//   Expected: true / Received: false
// Corrected in round 3 and re-measured rather than reasoned about: the previous line here recorded
// Zod's own prose, which never reaches the output — the assertion carries its own message and the
// paths are appended to it, so Zod's issue text is not what the runner prints.
const CatalogStateModel = mongoose.model('TenantCatalogStateSpecEntity', TenantCatalogStateSchema);

test('what mongoose actually stores on the first publish is still a valid catalog document', () => {
  const built = buildTenantCatalogProjection(
    [{ slug: 'acme-corp', displayName: 'Acme Corp', lifecycleState: 'PROVISIONING' }],
    1,
    T0,
  );
  assert.ok(built.ok, 'the projection under test must be a valid one to begin with');
  const content = contentOf(built.projection);
  // The divergence this whole guard defends: an empty object, present on purpose.
  assert.deepEqual(content.reportCatalog, { 'acme-corp': {} });

  const document = new CatalogStateModel({
    key: 'catalog',
    revision: 1,
    generatedAt: T0,
    content: content as unknown as Record<string, unknown>,
  });
  const stored = document.toObject() as { content: Record<string, unknown> };

  const reparsed = tenantCatalogProjectionSchema.safeParse({
    ...stored.content,
    revision: 1,
    generatedAt: T0.toISOString(),
  });
  assert.ok(
    reparsed.success,
    `what mongoose would actually store must still be a valid catalog: ${JSON.stringify(
      reparsed.success ? [] : reparsed.error.issues.map((issue) => issue.path.join('.')),
    )}`,
  );
  assert.deepEqual(
    stored.content.reportCatalog,
    { 'acme-corp': {} },
    'reportCatalog is a REQUIRED key and its per-tenant value is legitimately empty',
  );

  // `reportCatalog[realm]` is not the only empty object the projection can legitimately produce:
  // with no live tenants FOUR required keys are `{}`, and minimize would take all four. The other
  // catalog model, `tenant-component-status.model.ts`, has no object-valued path at all and so has
  // nothing to minimize — checked, not assumed.
  const empty = buildTenantCatalogProjection([], 1, T0);
  assert.ok(empty.ok);
  const emptyStored = new CatalogStateModel({
    key: 'catalog',
    revision: 1,
    generatedAt: T0,
    content: contentOf(empty.projection) as unknown as Record<string, unknown>,
  }).toObject() as { content: Record<string, unknown> };
  assert.deepEqual(
    Object.keys(emptyStored.content).sort(),
    [
      'allowlists',
      'discovery',
      'lifecycle',
      'operationsLedgerConfig',
      'reportCatalog',
      'workspaceCatalog',
    ],
    'an empty tenant set still stores every required key',
  );
});

// T6.
// MUTATION PROOF: make the compare-and-set write `revision: existing.revision` instead of
// `existing.revision + 1` and this goes red at Expected: 2 / Received: 1.
test('publish bumps the revision by exactly one when the tenant set actually changes', async () => {
  const { service, state, tenants } = harness();
  seedTenant(tenants, 'acme-corp');
  assert.deepEqual(await service.publish(T0), { ok: true, revision: 1 });

  seedTenant(tenants, 'zenith-ltd');
  assert.deepEqual(await service.publish(T1), { ok: true, revision: 2 });
  assert.equal(storedCatalog(state).revision, 2);
  assert.equal(await service.currentRevision(), 2);
});

// T7. THE COMPARE-AND-SET, proved by its consequence rather than by reading the filter.
//
// The harness replaces the STORED values between this publisher's read and its write — which is
// exactly what a successor's write does — while this publisher holds the copy it read. That is the
// discipline this repository's own round-2 placement finding demands: a test that mutates the live
// object the first writer still holds proves the wrong mechanism, because the stale reader then
// sees the successor's new value and the CAS matches for the wrong reason. `readState` copies, so
// the stale revision genuinely stays stale here.
//
// MUTATION PROOF: drop `revision: existing.revision` from the update filter (leaving
// `{ key: 'catalog' }`) and this goes red at
//   'the concurrent publisher revision 2 must not be overwritten in place'
//   Expected: 3 / Received: 2
// — the stale write lands ON TOP of the concurrent publisher's revision, so revision 2 carries
// this publisher's content and the other publisher's catalog is silently lost.
test('publish refuses to write over a revision it did not read, and re-drives onto the winner', async () => {
  const state = catalogStateCollection();
  const raw = fakeModel(state);
  const otherContent = { discovery: { tenants: [] }, marker: 'the-other-publisher' };

  let interfered = false;
  const racingStateModel = {
    ...raw,
    updateOne: (filter: FakeDocument, update: FakeDocument) => {
      if (!interfered) {
        interfered = true;
        // A concurrent publisher landed between this one's read and its write.
        const stored = state.documents[0];
        stored.revision = 2;
        stored.content = otherContent;
      }
      return raw.updateOne(filter, update);
    },
  } as ReturnType<typeof fakeModel>;

  const { service, tenants } = harness({ stateModel: racingStateModel, state });
  seedTenant(tenants, 'acme-corp');
  assert.deepEqual(await service.publish(T0), { ok: true, revision: 1 });

  seedTenant(tenants, 'zenith-ltd');
  const second = await service.publish(T1);
  assert.equal(second.ok, true);
  assert.ok(second.ok);
  assert.equal(
    second.revision,
    3,
    'the concurrent publisher revision 2 must not be overwritten in place',
  );
  assert.equal(storedCatalog(state).revision, 3);
  assert.notEqual(canonicalJson(storedCatalog(state).content), canonicalJson(otherContent));
});

test('publish reports contention rather than looping when it keeps losing the compare-and-set', async () => {
  const state = catalogStateCollection();
  const raw = fakeModel(state);
  const alwaysRacingModel = {
    ...raw,
    updateOne: (filter: FakeDocument, update: FakeDocument) => {
      state.documents[0].revision = (state.documents[0].revision as number) + 1;
      return raw.updateOne(filter, update);
    },
  } as ReturnType<typeof fakeModel>;

  const { service, tenants } = harness({ stateModel: alwaysRacingModel, state });
  seedTenant(tenants, 'acme-corp');
  assert.deepEqual(await service.publish(T0), { ok: true, revision: 1 });

  seedTenant(tenants, 'zenith-ltd');
  assert.deepEqual(await service.publish(T1), { ok: false, reason: 'contended' });
});

// F4. THE RACE THE `{ key: 1 }` UNIQUE INDEX AND THE BOOT REFUSAL BOTH EXIST FOR, and until now the
// only one of the three never exercised: the boot refusal is tested three ways below, and the
// collision it guards was tested zero ways. Two replicas both see an empty collection and both mint
// the FIRST catalog; one insert wins, the loser gets E11000 and must re-read and compare-and-set
// onto the winner rather than throwing an unclassified error out of `publish` and failing the
// create at step 6.
//
// The only way to reach it is a `findOne` that answers null while the row already exists, which is
// exactly what the losing replica saw. `fake-mongo`'s `insert` already throws a real `code: 11000`
// on a unique-index clash, so nothing is simulated except the stale read.
//
// MUTATION PROOF: change `if (!isDuplicateKey(error)) throw error;` in `publish` to a bare
// `throw error;` and this goes red — `publish` rejects with 'E11000 duplicate key on key' instead
// of returning a revision.
test('publish re-drives onto the winner when it loses the race to mint the FIRST catalog', async () => {
  const state = catalogStateCollection();
  const raw = fakeModel(state);
  // The winning replica's row, already stored when this publisher's stale read returns null.
  state.insert({
    key: 'catalog',
    revision: 1,
    generatedAt: T0,
    content: { marker: 'the-winning-replica' },
  });

  let staleReadUsed = false;
  const staleReadingStateModel = {
    ...raw,
    findOne: (filter: FakeDocument = {}) => {
      if (!staleReadUsed) {
        staleReadUsed = true;
        return { sort: () => ({}) as never, lean: () => ({ exec: async () => null }) } as never;
      }
      return raw.findOne(filter);
    },
  } as ReturnType<typeof fakeModel>;

  const { service, tenants } = harness({ stateModel: staleReadingStateModel, state });
  seedTenant(tenants, 'acme-corp');

  const result = await service.publish(T1);
  assert.deepEqual(
    result,
    { ok: true, revision: 2 },
    'the loser CASes onto the winner, not over it',
  );
  assert.equal(state.documents.length, 1, 'the unique index kept it to one row');
  assert.notEqual(canonicalJson(storedCatalog(state).content), canonicalJson({ marker: 'x' }));
});

// F4, the second branch. Same shape for `recordComponentStatus`: a stale read says there is no row
// for (tenant, component), the insert collides on the compound unique index, and the recovery is to
// re-read and take the update path. Without it a component acknowledging a revision gets an
// unclassified 500 rather than a stored acknowledgement, and the saga waits for a report that was
// actually made.
//
// MUTATION PROOF: change `if (!isDuplicateKey(error)) throw error;` in `recordComponentStatus` to a
// bare `throw error;` and this goes red — the call rejects with 'E11000 duplicate key on
// tenantId+component'.
test('recordComponentStatus recovers when a stale read makes it collide on the row identity', async () => {
  const status = componentStatusCollection();
  const raw = fakeModel(status);
  status.insert({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 1,
    state: COMPONENT_STATUS_STATES.applied,
    reportedAt: T0,
  });

  let staleReadUsed = false;
  const service = new TenantCatalogService(
    fakeModel(catalogStateCollection()) as unknown as Model<TenantCatalogStateEntity>,
    {
      ...raw,
      findOne: (filter: FakeDocument = {}) => {
        if (!staleReadUsed) {
          staleReadUsed = true;
          return { sort: () => ({}) as never, lean: () => ({ exec: async () => null }) } as never;
        }
        return raw.findOne(filter);
      },
    } as unknown as Model<TenantComponentStatusEntity>,
    fakeModel(tenantCollection()) as unknown as Model<TenantEntity>,
    ['reports'],
  );

  const outcome = await service.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 2,
    state: COMPONENT_STATUS_STATES.applied,
    reportedAt: T1,
  });

  assert.equal(outcome, 'stored');
  assert.equal(status.documents.length, 1, 'the compound unique index kept it to one row');
  assert.equal(status.documents[0].observedRevision, 2);
});

test('publish refuses an incoherent tenant set instead of storing it', async () => {
  const { service, state, tenants } = harness();
  // A slug the store should never have accepted, and which no catalog consumer would accept as a
  // realm key. `validate-intent` refuses it at mint time; this is the second line.
  seedTenant(tenants, 'acme corp');
  const result = await service.publish(T0);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.reason === 'invalid');
  assert.ok(result.issues.length > 0);
  assert.equal(state.documents.length, 0, 'nothing incoherent may reach the store');
});

// A DELETED tenant leaves every SERVING surface and stays in `lifecycle` as a tombstone. The
// tombstone is what lets a consumer holding a deploy-time tenant list tell "decommissioned" from
// "never imported" — see the `lifecycle` comment in `buildTenantCatalogProjection` — and the
// service half of that is passing DELETED rows to the projection at all.
//
// MUTATION PROOF: restore the `lifecycleState !== 'DELETED'` filter to `allTenants` and this goes
// red on the lifecycle assertion, `['acme-corp']` against `['acme-corp', 'gone-ltd']`.
test('a DELETED tenant leaves the serving surfaces and stays as a lifecycle tombstone', async () => {
  const { service, state, tenants } = harness();
  seedTenant(tenants, 'acme-corp');
  seedTenant(tenants, 'gone-ltd', { lifecycleState: 'DELETED' });
  assert.deepEqual(await service.publish(T0), { ok: true, revision: 1 });
  const content = storedCatalog(state).content as {
    lifecycle: Record<string, string>;
    reportCatalog: Record<string, unknown>;
    workspaceCatalog: Record<string, unknown>;
    operationsLedgerConfig: Record<string, unknown>;
    discovery: { tenants: { realm: string }[] };
  };
  assert.deepEqual(Object.keys(content.reportCatalog), ['acme-corp']);
  assert.deepEqual(Object.keys(content.workspaceCatalog), ['acme-corp']);
  assert.deepEqual(Object.keys(content.operationsLedgerConfig), ['acme-corp']);
  assert.deepEqual(
    content.discovery.tenants.map((tenant) => tenant.realm),
    ['acme-corp'],
  );
  assert.deepEqual(content.lifecycle, { 'acme-corp': 'PROVISIONING', 'gone-ltd': 'DELETED' });
});

// T8.
// MUTATION PROOF: delete the `if (input.observedRevision < existing.observedRevision) return
// 'ignored';` guard and this goes red at
//   'a replayed message must not rewind convergence'
//   Expected: 5 / Received: 3
test('recordComponentStatus never lowers a stored observedRevision', async () => {
  const { service, status } = harness({ required: ['reports'] });
  await service.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 5,
    state: COMPONENT_STATUS_STATES.applied,
    reportedAt: T0,
  });
  const outcome = await service.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 3,
    state: COMPONENT_STATUS_STATES.failed,
    reportedAt: T1,
  });

  assert.equal(outcome, 'ignored');
  assert.equal(status.documents.length, 1, 'newest-wins is one row, not two');
  assert.equal(
    status.documents[0].observedRevision,
    5,
    'a replayed message must not rewind convergence',
  );
  // And the state did not move either: a stale FAILED pinned onto a newer revision would be an
  // incoherent (revision, state) pair that no component ever reported.
  assert.equal(status.documents[0].state, COMPONENT_STATUS_STATES.applied);
});

test('recordComponentStatus accepts an equal-revision state change, and a forward one', async () => {
  const { service, status } = harness({ required: ['reports'] });
  const report = (observedRevision: number, state: string, reportedAt: Date) =>
    service.recordComponentStatus({
      tenantId: 'acme-corp',
      component: 'reports',
      observedRevision,
      state,
      reportedAt,
    });

  await report(5, COMPONENT_STATUS_STATES.applied, T0);
  assert.equal(await report(5, COMPONENT_STATUS_STATES.failed, T1), 'stored');
  assert.equal(status.documents[0].state, COMPONENT_STATUS_STATES.failed);
  assert.equal(await report(6, COMPONENT_STATUS_STATES.applied, T1), 'stored');
  assert.equal(status.documents[0].observedRevision, 6);
  assert.equal(status.documents.length, 1);
});

// Round-4 verdict MEDIUM 1 changed what the `topology` line below proves. A not-required row is no
// longer stored-and-filtered: it is REFUSED AT THE WRITER, so it never exists. The `acksFor` filter
// stays and is asserted anyway, because it is the reader that decides convergence and a reader that
// trusts its writer is one edit from wrong.
//
// MUTATION PROOF: delete `if (!this.requiredComponents.includes(input.component)) return 'refused';`
// and this goes red at 'a not-required component must not reach the store'
//   Expected: 'refused' / Received: 'stored'.
test('acksFor reports only the REQUIRED components, at or above the revision asked for', async () => {
  const { service, status } = harness({ required: ['reports', 'analytics'] });
  const report = (component: string, observedRevision: number, state: string) =>
    service.recordComponentStatus({
      tenantId: 'acme-corp',
      component,
      observedRevision,
      state,
      reportedAt: T0,
    });

  await report('reports', 4, COMPONENT_STATUS_STATES.applied);
  await report('analytics', 2, COMPONENT_STATUS_STATES.applied); // behind
  assert.equal(
    await report('topology', 9, COMPONENT_STATUS_STATES.applied), // known, not required
    'refused',
  );
  assert.deepEqual(
    status.documents.map((row) => row.component).sort(),
    ['analytics', 'reports'],
    'a not-required component must not reach the store',
  );

  const acks = await service.acksFor('acme-corp', 4);
  assert.deepEqual([...acks.required].sort(), ['analytics', 'reports']);
  assert.deepEqual(
    acks.applied.map((entry) => entry.component),
    ['reports'],
  );
  assert.deepEqual(acks.failed, []);

  const failing = harness({ required: ['reports'] });
  await failing.service.recordComponentStatus({
    tenantId: 'acme-corp',
    component: 'reports',
    observedRevision: 4,
    state: COMPONENT_STATUS_STATES.failed,
    reportedAt: T0,
  });
  assert.deepEqual((await failing.service.acksFor('acme-corp', 4)).failed, ['reports']);
});

// The default is EMPTY, and it is a measured statement about this deployment: nothing reads the
// catalog yet. If a future change makes it non-empty without migrating a consumer, every tenant
// create starts failing on an acknowledgement nobody sends — so the default is pinned here.
test('CATALOG_REQUIRED_COMPONENTS defaults to empty, and the default is what production gets', async () => {
  const { service } = harness();
  const acks = await service.acksFor('acme-corp', 1);
  assert.deepEqual(acks.required, []);
});

// T13. Same fail-closed idiom as `TenancyService.onModuleInit`: `unique: true` only DECLARES an
// index, and a pod that went ready before the background build finished has no guard at all.
//
// MUTATION PROOF: empty `onModuleInit` and both refusals below go red — collections with no unique
// index boot without complaint.
test('boot: readiness passes when both catalog unique indexes are present', async () => {
  const { service } = harness();
  await assert.doesNotReject(() => service.onModuleInit());
});

// Round-3 verdict MEDIUM 2. `TenantScopedCommandGuard` authenticates the mesh and authorizes
// nothing: one shared token, no caller identity, so any holder can store APPLIED or FAILED as any
// known component for any customer tenant. Per-service identity does not exist on this seam and is
// not this lane's to invent (contract request l1-13) — so what IS closed is the BLAST RADIUS, and
// it is closed by refusing to boot rather than by a comment. A forged acknowledgement can only
// decide whether a tenant's provisioning converges once a component is REQUIRED; while the required
// set is empty it moves nothing. This is what stops the set being armed silently.
//
// The constructor parameter still lets the specs above prove the ack gate really gates, because
// they construct directly and never call `onModuleInit`. That boundary is the whole design.
//
// MUTATION PROOF: delete the `requiredComponents.length > 0` throw and this goes red with
// 'Missing expected rejection' — the pod boots with a required component whose acknowledgement
// anyone holding the mesh token can forge.
test('boot: a required component is refused outright while the seam carries no per-service identity', async () => {
  const { service } = harness({ required: ['reports'] });
  await assert.rejects(
    () => service.onModuleInit(),
    /CATALOG_REQUIRED_COMPONENTS names reports[\s\S]*single shared internal mesh token/,
  );
});

test('boot: readiness fails closed when tenant_catalog_state has no { key: 1 } unique index', async () => {
  const service = new TenantCatalogService(
    fakeModel(new FakeCollection([])) as unknown as Model<TenantCatalogStateEntity>,
    fakeModel(componentStatusCollection()) as unknown as Model<TenantComponentStatusEntity>,
    fakeModel(tenantCollection()) as unknown as Model<TenantEntity>,
  );
  await assert.rejects(() => service.onModuleInit(), /tenant_catalog_state/);
});

test('boot: readiness fails closed when tenant_component_status has no compound unique index', async () => {
  const service = new TenantCatalogService(
    fakeModel(catalogStateCollection()) as unknown as Model<TenantCatalogStateEntity>,
    // A single-field index on tenantId is NOT the row identity: it permits two rows for one
    // component and turns newest-wins into whichever-find-returns-first.
    fakeModel(new FakeCollection([['tenantId']])) as unknown as Model<TenantComponentStatusEntity>,
    fakeModel(tenantCollection()) as unknown as Model<TenantEntity>,
  );
  await assert.rejects(() => service.onModuleInit(), /tenant_component_status/);
});

/* -------------------------------------------------------------------------------------------
 * `current()` — the READ half of the catalog (T1-1, contract request l1-8).
 *
 * `publish` has always been able to write a catalog nobody could read. These four tests are the
 * whole contract the consumer side depends on.
 * ------------------------------------------------------------------------------------------- */

// "No catalog has ever been published" and "the catalog is empty" are DIFFERENT FACTS and a
// consumer must be able to tell them apart: the first means keep the bootstrap fallback, the second
// means this cell genuinely serves nobody. One `null` versus a document with `discovery.tenants: []`
// is how they are told apart, and nothing else on the wire carries it.
//
// MUTATION PROOF: return an empty projection instead of null and this goes red on `null`.
test('current: a cell that has never published answers null rather than an empty catalog', async () => {
  const { service } = harness();
  assert.equal(await service.current(), null);
});

// MUTATION PROOF: drop `revision` or `generatedAt` from the reassembled document and this goes red
// on the schema parse — both are required by `tenantCatalogProjectionSchema`.
test('current: the published document comes back whole, revision and timestamp included', async () => {
  const { service, tenants } = harness();
  seedTenant(tenants, 'kgf-studio', { lifecycleState: 'ACTIVE' });
  const published = await service.publish(T0);
  assert.deepEqual(published, { ok: true, revision: 1 });

  const catalog = await service.current();
  assert.ok(catalog, 'a published catalog must be readable');
  assert.equal(catalog.revision, 1);
  assert.equal(catalog.generatedAt, T0.toISOString());
  assert.deepEqual(
    catalog.discovery.tenants.map((tenant) => tenant.realm),
    ['kgf-studio'],
  );
  assert.deepEqual(catalog.allowlists.keycloakAllowedTenants, ['kgf-studio']);
  assert.deepEqual(catalog.reportCatalog, { 'kgf-studio': {} });
  assert.equal(catalog.lifecycle['kgf-studio'], 'ACTIVE');
  // The document handed to a consumer is exactly what the projection validates, so a consumer that
  // re-parses it with the same schema cannot disagree with the publisher.
  assert.equal(tenantCatalogProjectionSchema.safeParse(catalog).success, true);
});

// THE STORED CONTENT MUST NOT BE ABLE TO NAME ITS OWN REVISION. `content` is Mixed, so a row
// written by an older build, a migration or anything that ever touches this collection by hand can
// carry a stale `revision` key; if the spread won, a consumer would ack a revision the saga is not
// waiting on and the ack loop would never converge on the real one.
//
// MUTATION PROOF: put the spread after the two fields and this goes red with revision 99.
test('current: a revision stored inside content cannot override the row that carries it', async () => {
  const state = catalogStateCollection();
  const { service, tenants } = harness({ state });
  seedTenant(tenants, 'kgf-studio');
  await service.publish(T0);
  state.documents[0].content = {
    ...(state.documents[0].content as Record<string, unknown>),
    revision: 99,
    generatedAt: '1999-01-01T00:00:00.000Z',
  };

  const catalog = await service.current();
  assert.equal(catalog?.revision, 1);
  assert.equal(catalog?.generatedAt, T0.toISOString());
});

// A stored row that no longer satisfies the wire schema must REFUSE, never be served. A consumer
// that got a partial document would cache it as the truth and quietly serve a tenant list with a
// surface missing; a throw is an outage the consumer already knows how to survive (it keeps its
// last good revision) and an operator can see.
//
// MUTATION PROOF: return `candidate` unparsed and this goes red with 'Missing expected rejection'.
test('current: a stored catalog that no longer validates refuses instead of being served', async () => {
  const state = catalogStateCollection();
  const { service, tenants } = harness({ state });
  seedTenant(tenants, 'kgf-studio', { lifecycleState: 'ACTIVE' });
  await service.publish(T0);
  delete (state.documents[0].content as Record<string, unknown>).reportCatalog;

  await assert.rejects(() => service.current(), /stored runtime catalog does not validate/);
});
