import {
  newRemovalClock,
  TENANT_REMOVAL_POLICY,
  TENANT_REMOVAL_RETENTION_MS,
  TENANT_RETENTION_ERROR_CODES,
} from './tenant-removal-retention';
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import {
  TENANT_PURGE_COMMANDS,
  TENANT_PURGE_DELEGATED_MARKER,
  TENANT_PURGE_OWNED_COLLECTIONS,
  TENANT_PURGE_SURVIVORS,
  TENANT_PURGE_UNCONFIGURED_MARKER,
  type TenantPurgeResult,
} from '@veyviz/contracts';
import { TENANCY_ERROR_CODES, TenancyService, lifecycleCommandSpec } from './tenancy.service';
import {
  TENANCY_DETAIL_CODES,
  TENANCY_OPERATION_ERROR_CODES,
  TENANCY_OPERATION_STATES,
  TENANCY_OPERATION_TYPES,
  TENANCY_STEP_STATES,
  TENANT_PURGE_STEPS,
  TenantOperationEngine,
  assertNoSurvivorPurged,
} from './tenant-operation.engine';
import { isLegalLifecycleTransition } from './tenant-lifecycle';
import {
  TenantPurgeSendError,
  TenantPurgeTargetUnconfiguredError,
  readPurgeResult,
  type TenantPurgePort,
} from './purge/tenant-purge';
import { TenantCatalogService } from './catalog/tenant-catalog.service';
import type { TenantCatalogStateEntity } from './models/tenant-catalog-state.model';
import type { TenantComponentStatusEntity } from './models/tenant-component-status.model';
import type { TenantEntity } from './models/tenant.model';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import {
  FakeCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
  type FakeDocument,
} from './testing/fake-mongo';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const SLUG = 'acme-corp';
const REQUESTER = 'operator-a';
const APPROVER = 'operator-b';

/** Read through the real function, so the pins below compare the door's restatement to the table. */
const PURGE_SPEC = lifecycleCommandSpec('purge');

/**
 * The one owner that purges on another service's behalf — topology, which empties its own eight
 * collections and asks the runtime-config controller for the other three over an internal HTTP door.
 *
 * NAMED RATHER THAN INDEXED because the delegate tests below are about that hop specifically, and an
 * index into `TENANT_PURGE_COMMANDS` silently becomes a different owner the day the list is reordered.
 */
const DELEGATING_COMMAND = TENANT_PURGE_COMMANDS.find((command) =>
  command.startsWith('topology.'),
) as string;

/**
 * The engine is driven a minute into the FUTURE for the reason `tenant-suspension.spec.ts` records:
 * `openLifecycleOperation` stamps `nextAttemptAt: new Date()`, so a claim at a hard-coded past
 * instant matches nothing and `runOnce` answers `idle` — the shape of a test that proves nothing.
 */
function driveAt(): Date {
  return new Date(Date.now() + 60_000);
}

function seedTenant(collection: FakeCollection, overrides: FakeDocument = {}) {
  return collection.insert({
    id: TENANT_ID,
    slug: SLUG,
    displayName: 'Acme Corp',
    lifecycleState: 'DELETION_REQUESTED',
    planId: 'premium-shared',
    adminEmail: 'admin@acme-corp.example',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: REQUESTER,
    provisioningEpoch: 0,
    desiredConfigurationRevision: 0,
    observedConfigurationRevision: 0,
    ...overrides,
  });
}

/**
 * The delete operation the second-person check reads.
 *
 * SEEDED IN EVERY TEST THAT EXPECTS A PURGE TO OPEN, because that is the state a real customer is
 * in: `DELETION_REQUESTED` is only reachable by having run `tenancy.tenant.delete`, which leaves
 * this row. A test that skipped it would be testing a tenant no command could have produced.
 *
 * `createdAt` IS SET EXPLICITLY, AN HOUR IN THE PAST, and it is not decoration. `TenantOperationEntity`
 * declares `timestamps: true`, so Mongo stamps this field on every real row — and the fake store does
 * not. `newestOperationIdByTenant` reads exactly this field, treating an absent one as `0`, so without
 * it two rows tie and the FIRST INSERTED wins: `retryOperation` would re-arm the finished DELETE
 * instead of the purge, and the resume test below would be exercising the wrong operation.
 *
 * `key` EXISTS BECAUSE A TENANT CAN CARRY TWO OF THESE. A tenant already in `DELETION_REQUESTED`
 * accepts a second `tenancy.tenant.delete` under a fresh idempotency key — that is the resume rule in
 * `openLifecycleOperation`, not a loophole — so the second-person check has to be provable against more
 * than one delete row. The key varies the unique-indexed fields so a test can seed a real second row.
 */
function seedDeleteRequest(
  operations: FakeCollection,
  actorId: string = REQUESTER,
  key: string = 'remove-1',
  requestedAt: Date = new Date(Date.now() - TENANT_REMOVAL_RETENTION_MS - 60_000),
) {
  return operations.insert({
    operationId: `delete-op-${key}`,
    tenantId: TENANT_ID,
    idempotencyKey: key,
    requestFingerprint: 'fingerprint',
    operationType: TENANCY_OPERATION_TYPES.tenantDelete,
    state: TENANCY_OPERATION_STATES.succeeded,
    actorId,
    attemptCount: 1,
    ...newRemovalClock(TENANT_REMOVAL_POLICY, requestedAt),
    createdAt: new Date(Date.now() - 3_600_000),
    stepResults: [{ step: 'request-deletion', state: TENANCY_STEP_STATES.succeeded }],
  });
}

function buildService(tenants: FakeCollection, operations: FakeCollection) {
  return new TenancyService(
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(new FakeCollection([['idempotencyKey']], {})) as unknown as ConstructorParameters<
      typeof TenancyService
    >[2],
  );
}

function buildCatalog(tenants: FakeCollection) {
  return new TenantCatalogService(
    fakeModel(
      new FakeCollection([['key']], { schemaVersion: 1 }),
    ) as unknown as Model<TenantCatalogStateEntity>,
    fakeModel(
      new FakeCollection([['tenantId', 'component']], { schemaVersion: 1 }),
    ) as unknown as Model<TenantComponentStatusEntity>,
    fakeModel(tenants) as unknown as Model<TenantEntity>,
  );
}

/**
 * A purge port that RECORDS every command it is asked to send, and answers whatever the test says.
 *
 * The recording is the whole point and it is what makes the survivor assertion provable at the
 * drive level: "no purge command reached `policy-audit`" is otherwise unwritable, because you
 * cannot assert a call did not happen without knowing every call that might.
 */
function recordingPort(
  answer: (command: string) => Promise<TenantPurgeResult> = async () => ({
    ok: true,
    deleted: { rows: 1 },
  }),
) {
  const sent: string[] = [];
  const tenantIds: string[] = [];
  const purgeIds: string[] = [];
  const port: TenantPurgePort = {
    async purge(command, request) {
      sent.push(command);
      tenantIds.push(request.tenantId);
      purgeIds.push(request.purgeId);
      return answer(command);
    },
  };
  return { port, sent, tenantIds, purgeIds };
}

function buildEngine(tenants: FakeCollection, operations: FakeCollection, purge?: TenantPurgePort) {
  // The SAME catalog instance is returned, for the reason `tenant-suspension.spec.ts` records: a
  // second `buildCatalog(tenants)` reads a fresh empty store whose `current()` answers `null`, which
  // folds into "the tenant is not allowlisted" and passes every assertion for the wrong reason.
  const catalog = buildCatalog(tenants);
  const engine = new TenantOperationEngine(
    fakeModel(operations) as unknown as Model<TenantOperationEntity>,
    fakeModel(tenants) as unknown as Model<TenantEntity>,
    undefined,
    catalog,
    undefined,
    purge,
  );
  return { engine, catalog };
}

function purgeOperation(operations: FakeCollection): FakeDocument {
  const row = operations.documents.find(
    (entry) => entry.operationType === TENANCY_OPERATION_TYPES.tenantPurge,
  );
  assert.ok(row, 'expected a tenant.purge operation row');
  return row;
}

function stepStates(operations: FakeCollection): Record<string, string> {
  const results = (purgeOperation(operations).stepResults ?? []) as FakeDocument[];
  return Object.fromEntries(results.map((entry) => [entry.step as string, entry.state as string]));
}

async function openPurge(
  service: TenancyService,
  overrides: Partial<{
    idempotencyKey: string;
    actorId: string;
    confirmSlug: string;
    reason: string;
  }> = {},
) {
  return service.purgeTenant(TENANT_ID, {
    idempotencyKey: 'purge-1',
    actorId: APPROVER,
    confirmSlug: SLUG,
    reason: 'customer closed their account',
    ...overrides,
  });
}

/**
 * Stamp `createdAt` on the purge row, the way Mongo's `timestamps: true` does on a real one.
 *
 * The fake store writes no timestamps, and `newestOperationIdByTenant` reads that field. Only the
 * resume test needs it — it is the one place a command has to find the newest operation — so it is a
 * named helper called there rather than folded into `openPurge`, where it would look like part of the
 * production path.
 */
function stampPurgeCreatedAt(operations: FakeCollection) {
  purgeOperation(operations).createdAt = new Date();
}

/* ---------------------------------------------------------------------------------------------
 * The table — what it is made of, and what it may never contain
 * ------------------------------------------------------------------------------------------- */

// MUTATION PROOF (survivor never receives a command — the static half): delete the
// `PURGE_SURVIVOR_SET.has(owner)` throw from `assertNoSurvivorPurged` and this goes red on the first
// assertion. Change `tenantPurgeCommandOwner` to return the whole command and it goes red too, on
// the same assertion, because `policy-audit.tenant.purge` then no longer matches the survivor name.
test('a purge command naming a survivor is refused rather than filtered out', () => {
  for (const survivor of TENANT_PURGE_SURVIVORS) {
    assert.throws(
      () => assertNoSurvivorPurged([`${survivor}.tenant.purge`]),
      new RegExp(`${survivor}.*TENANT_PURGE_SURVIVORS`),
      `a purge command for ${survivor} must be refused`,
    );
  }
  // A survivor hidden among legitimate commands is refused just the same — the check is over the
  // whole list, not over its first entry.
  assert.throws(() =>
    assertNoSurvivorPurged(['alerts.tenant.purge', 'tenancy.tenant.purge', 'lpr.tenant.purge']),
  );
  // And the real list passes, so the assertion above is not merely rejecting everything.
  assertNoSurvivorPurged([...TENANT_PURGE_COMMANDS]);
});

/**
 * THE CASE-FOLD TRAPDOOR, WHICH THIS GUARD'S OWN STATED PURPOSE MADE REACHABLE.
 *
 * `PURGE_SURVIVOR_SET` is lowercase and `Set.has` is case-sensitive, while `purgeTargetEnvKeys`
 * upper-cases whatever owner it is handed. So `'Tenancy.tenant.purge'` sailed through the survivor
 * assertion and produced a step that dials `TENANCY_SERVICE_HOST` — a purge command pointed at the
 * tombstone. Unreachable through `TENANT_PURGE_COMMANDS`, whose spelling the contract gate pins, but
 * this function exists for the list the gate never read, and that is the list whose spelling nobody
 * governs. This repository has a recorded case-fold precedent on `PlatformRealmGuard`.
 *
 * MUTATION PROOF: drop the `.toLowerCase()` from `assertNoSurvivorPurged` and this goes red on the
 * first survivor, while every other assertion in this file stays green.
 */
test('a purge command naming a survivor in any casing is refused', () => {
  for (const survivor of TENANT_PURGE_SURVIVORS) {
    const capitalised = survivor.replace(
      /(^|-)([a-z])/g,
      (_, lead, letter: string) => `${lead}${letter.toUpperCase()}`,
    );
    assert.notEqual(
      capitalised,
      survivor,
      `${survivor} must actually change case for this to test`,
    );
    assert.throws(
      () => assertNoSurvivorPurged([`${capitalised}.tenant.purge`]),
      /TENANT_PURGE_SURVIVORS/,
      `${capitalised}.tenant.purge must be refused`,
    );
    assert.throws(
      () => assertNoSurvivorPurged([`${survivor.toUpperCase()}.tenant.purge`]),
      /TENANT_PURGE_SURVIVORS/,
    );
  }
});

// MUTATION PROOF (survivor never receives a command — the derivation half): add a survivor's purge
// command to the derived list, or hand-write a fifteenth step, and this goes red naming it.
test('the step table sends exactly the declared purge commands and nothing to a survivor', () => {
  const ownerSteps = TENANT_PURGE_STEPS.filter((step) => step.name.startsWith('purge-'));
  assert.equal(ownerSteps.length, TENANT_PURGE_COMMANDS.length);
  assert.deepEqual(
    ownerSteps.map((step) => step.name),
    TENANT_PURGE_COMMANDS.map((command) => `purge-${command.split('.')[0]}`),
  );
  for (const survivor of TENANT_PURGE_SURVIVORS) {
    assert.equal(
      ownerSteps.some((step) => step.name === `purge-${survivor}`),
      false,
      `${survivor} must never have a purge step`,
    );
  }
});

// MUTATION PROOF: change either end of the purge branch of `lifecycleCommandSpec` and this goes red.
// The pair is a RESTATEMENT the door needs before an operation exists, and a restatement nothing
// compares goes stale — the same drift pin `tenant-suspension.spec.ts` holds for the other tables.
test('the purge table starts and ends where lifecycleCommandSpec says it does', () => {
  assert.equal(TENANT_PURGE_STEPS[0].enterState, PURGE_SPEC.enterState);
  assert.equal(
    TENANT_PURGE_STEPS[TENANT_PURGE_STEPS.length - 1].enterState,
    PURGE_SPEC.settledState,
  );
  // And the entry state is one the machine declares an edge to from where a deleted customer sits,
  // so the door asks for something reachable rather than restating a state that fell out.
  assert.equal(isLegalLifecycleTransition('DELETION_REQUESTED', PURGE_SPEC.enterState), true);
});

// The whole chain, edge by edge, read off the table rather than restated. A step whose `enterState`
// the machine refuses would throw `tenancy_illegal_lifecycle_transition` at drive time — a terminal
// failure that is not the step's own — so the table has to be walkable before anything runs.
test('every enterState in the purge table is a legal edge from the one before it', () => {
  let previous = 'DELETION_REQUESTED' as const as string;
  for (const step of TENANT_PURGE_STEPS) {
    const next = step.enterState;
    assert.ok(next, `${step.name} must declare an enterState`);
    if (next === previous) continue;
    assert.equal(
      isLegalLifecycleTransition(previous as never, next),
      true,
      `${previous} -> ${next} (${step.name}) is not a legal edge`,
    );
    previous = next;
  }
  assert.equal(previous, 'DELETED');
});

// No step may declare a `failState`: the machine's only edge out of `PURGING` is `-> DELETED`, so a
// fail state would throw an illegal-transition error on the failure path INSTEAD of recording the
// failure that actually happened.
test('no purge step declares a failState', () => {
  for (const step of TENANT_PURGE_STEPS) {
    assert.equal(step.failState, undefined, `${step.name} must not declare a failState`);
  }
});

/* ---------------------------------------------------------------------------------------------
 * The door — the second person, and the confirmation
 * ------------------------------------------------------------------------------------------- */

// MUTATION PROOF (second person): delete the `requested.actorId === actorId` refusal from
// `requirePurgeSecondPerson` and this goes red — the operator who asked for the deletion purges the
// customer alone, which is the one thing pack 06's approval exists to prevent.
test('a purge by the operator who requested the deletion is refused, and writes nothing', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations, REQUESTER);
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => openPurge(service, { actorId: REQUESTER }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.purgeSecondPersonRequired);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 403);
      // The requester's identity is NOT echoed back: this refusal is the one path a caller can
      // drive repeatedly, and it must not become a way to read another operator's name.
      assert.equal(String(body?.message ?? '').includes(REQUESTER), false);
      return true;
    },
  );
  // Only the seeded delete row. No purge operation was opened, so no audit row claims a purge began.
  assert.equal(operations.documents.length, 1);
});

/**
 * TWO DELETE ROWS, AND THE SECOND REQUESTER IS THE ONE WHO TRIES TO PURGE.
 *
 * This is the case an unsorted `findOne` got wrong, and it is reachable rather than contrived: a tenant
 * sitting in `DELETION_REQUESTED` accepts a second `tenancy.tenant.delete` from a different operator
 * under a fresh idempotency key, because `openLifecycleOperation` reads a command whose `enterState` the
 * tenant already occupies as a RESUME. So operator A requests the deletion, operator B requests it
 * again, and B then asks to purge. `findOne` handed back A's row in natural order, B's id did not match
 * it, and B — whose request is the one in force — held both decisions alone.
 *
 * MUTATION PROOF: restore `findOne(...)` in place of `find(...).some(...)` in
 * `requirePurgeSecondPerson` and this goes red while every other second-person test stays green,
 * because they all seed exactly one delete row.
 */
test('a purge is refused when the caller requested any of this tenant’s deletions', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  // Inserted FIRST, so `findOne` in natural order returns this one and not the caller's.
  seedDeleteRequest(operations, REQUESTER, 'remove-1');
  seedDeleteRequest(operations, APPROVER, 'remove-2');
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => openPurge(service, { actorId: APPROVER }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.purgeSecondPersonRequired);
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 403);
      return true;
    },
  );
  // The two seeded delete rows and nothing else — no purge operation claims a purge began.
  assert.equal(operations.documents.length, 2);
});

// The control for the test above: a genuine third party still purges. Without this, refusing every
// caller would pass the test above and be indistinguishable from the fix.
test('a purge by an operator who requested none of the deletions is accepted', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations, REQUESTER, 'remove-1');
  seedDeleteRequest(operations, 'operator-c', 'remove-2');
  const service = buildService(tenants, operations);

  const accepted = await openPurge(service, { actorId: APPROVER });

  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  assert.equal(operations.documents.length, 3);
});

// Trailing whitespace must not defeat the check. `trim()` on both sides, and nothing else — no case
// folding, for the reason the method's header gives.
test('the second-person check is not defeated by whitespace around the operator id', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations, `  ${REQUESTER}  `);
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => openPurge(service, { actorId: REQUESTER }),
    (error: unknown) =>
      (error as { response?: Record<string, unknown> }).response?.code ===
      TENANCY_ERROR_CODES.purgeSecondPersonRequired,
  );
});

// MUTATION PROOF: delete the `if (!requested)` branch and this goes red — a tenant moved into
// `DELETION_REQUESTED` by hand, with nobody on record as having asked for it, becomes purgeable by a
// single operator, which is the second-person rule silently off for exactly the rows most likely to
// have been produced by a repair.
test('a purge is refused when nothing on record requested the deletion', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => openPurge(service),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.purgeDeletionNotRequested);
      return true;
    },
  );
  assert.equal(operations.documents.length, 0);
});

// The confirmation is required from EVERY state, unlike the deletion request's — there is no
// harmless purge. A wrong slug never gets the right one echoed back.
test('a purge whose confirmation does not name this tenant is refused', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const service = buildService(tenants, operations);

  await assert.rejects(
    () => openPurge(service, { confirmSlug: 'other-corp' }),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANCY_ERROR_CODES.deletionConfirmationMismatch);
      assert.equal(String(body?.message ?? '').includes(SLUG), false);
      return true;
    },
  );
  assert.equal(operations.documents.length, 1);
});

test('refuses a different operator during the removal hold without opening a purge', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations, REQUESTER, 'remove-1', new Date());

  await assert.rejects(() => openPurge(buildService(tenants, operations)), (error: unknown) => {
    const response = (error as { response?: Record<string, unknown> }).response;
    assert.equal(response?.code, TENANT_RETENTION_ERROR_CODES.purgeRetentionActive);
    return true;
  });
  assert.equal(operations.documents.length, 1);
  assert.equal(tenants.documents[0].lifecycleState, 'DELETION_REQUESTED');
});

test('the worker refuses an approval dated before the hold ended without calling any owner', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  const removal = seedDeleteRequest(operations);
  await openPurge(buildService(tenants, operations));
  assert.ok(removal.retentionUntil instanceof Date);
  purgeOperation(operations).purgeApprovedAt = new Date(removal.retentionUntil.getTime() - 1);
  const { port, sent } = recordingPort();
  const { engine } = buildEngine(tenants, operations, port);

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'failed');
  assert.equal(result.failureCode, TENANT_RETENTION_ERROR_CODES.purgeApprovalBeforeRetention);
  assert.deepEqual(sent, []);
  assert.equal(tenants.documents[0].lifecycleState, 'DELETION_REQUESTED');
});

test('a purge by a second operator is accepted and records who and why', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const service = buildService(tenants, operations);

  const accepted = await openPurge(service);

  assert.equal(accepted.tenantId, TENANT_ID);
  assert.equal(accepted.state, TENANCY_OPERATION_STATES.pending);
  const row = purgeOperation(operations);
  assert.equal(row.operationType, TENANCY_OPERATION_TYPES.tenantPurge);
  assert.equal(row.actorId, APPROVER);
  assert.equal(row.reason, 'customer closed their account');
  // It ENQUEUES. The customer is still where the deletion request left them until the engine drives.
  assert.equal(tenants.documents[0].lifecycleState, 'DELETION_REQUESTED');
});

/* ---------------------------------------------------------------------------------------------
 * The drive — the fan-out, and what stops it
 * ------------------------------------------------------------------------------------------- */

test('a purge walks every owner service and lands the tenant in DELETED', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port, sent, tenantIds, purgeIds } = recordingPort();
  const { engine, catalog } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'completed');
  // EVERY declared command, in order, and nothing else.
  assert.deepEqual(sent, [...TENANT_PURGE_COMMANDS]);
  // THE SLUG, NOT THE AGGREGATE ID. Sending the id would delete nothing in every owner service and
  // report success — the exact failure this table is written against.
  assert.deepEqual(new Set(tenantIds), new Set([SLUG]));
  // One purge id for the whole fan-out, so an owner service can key its own idempotency on it.
  assert.equal(new Set(purgeIds).size, 1);
  assert.equal(purgeIds[0], purgeOperation(operations).operationId);

  assert.equal(tenants.documents[0].lifecycleState, 'DELETED');
  const states = stepStates(operations);
  assert.equal(states['freeze-tenant'], TENANCY_STEP_STATES.succeeded);
  assert.equal(states['retention-hold'], TENANCY_STEP_STATES.succeeded);
  assert.equal(states['record-purge-approval'], TENANCY_STEP_STATES.succeeded);
  assert.equal(states['confirm-purge'], TENANCY_STEP_STATES.succeeded);
  for (const command of TENANT_PURGE_COMMANDS) {
    assert.equal(states[`purge-${command.split('.')[0]}`], TENANCY_STEP_STATES.succeeded);
  }
  // The tombstone: still in `lifecycle`, gone from every serving surface.
  const published = await catalog.current();
  assert.equal(published?.lifecycle[SLUG], 'DELETED');
  assert.deepEqual(published?.allowlists.keycloakAllowedTenants, []);
});

test('the actual purge engine derives recording drain before source certificates, IAM and topology deletion', () => {
  const ownerSteps = TENANT_PURGE_STEPS.filter(step => step.name.startsWith('purge-')).map(step => step.name);
  const recordings = ownerSteps.indexOf('purge-recordings');
  assert.ok(recordings >= 0);
  for (const dependency of ['purge-device-identity', 'purge-iam', 'purge-topology', 'purge-alerts']) {
    assert.ok(ownerSteps.indexOf(dependency) > recordings, `${dependency} must retain authority/source state until recording closure completes`);
  }
});

// MUTATION PROOF (a failed service parks rather than skips): make the owner step swallow `ok: false`
// and return an outcome instead of throwing, and this goes red on the lifecycle state — the tenant
// reaches `DELETED` while a service that refused to delete anything is recorded as purged.
test('a refusing owner service stops the walk and the tenant does not reach DELETED', async () => {
  const failing = TENANT_PURGE_COMMANDS[2];
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port, sent } = recordingPort(async (command) =>
    command === failing ? { ok: false, reason: 'store_unavailable' } : { ok: true, deleted: {} },
  );
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'failed');
  assert.equal(result.failureCode, TENANCY_OPERATION_ERROR_CODES.purgeOwnerRefused);
  // Terminal by default: only the OWNER may declare its own failure retryable.
  assert.equal(result.retryable, false);
  // THE WALK STOPPED. The commands after the failing one were never sent.
  assert.deepEqual(sent, TENANT_PURGE_COMMANDS.slice(0, 3));
  // Mid-purge, and honestly so. `PURGING` is what it is; `DELETED` would be a lie.
  assert.equal(tenants.documents[0].lifecycleState, 'PURGING');
  const states = stepStates(operations);
  assert.equal(states[`purge-${failing.split('.')[0]}`], TENANCY_STEP_STATES.failed);
  assert.equal(states['confirm-purge'], undefined);
});

// The reason the whole lane turns on this code: thirteen of the fourteen owner services do not serve
// their purge command today. It must read as neither an outage nor a success.
test('an owner service that serves no purge handler fails terminally and by its own name', async () => {
  const unserved = TENANT_PURGE_COMMANDS[0];
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port } = recordingPort(async (command) => {
    throw new TenantPurgeSendError('unserved', command);
  });
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'failed');
  assert.equal(result.failureCode, TENANCY_OPERATION_ERROR_CODES.purgeOwnerUnserved);
  assert.equal(result.retryable, false);
  assert.equal(result.step, `purge-${unserved.split('.')[0]}`);
  assert.equal(tenants.documents[0].lifecycleState, 'PURGING');
});

test('an unreachable owner service is retryable, so the engine backs off rather than giving up', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port } = recordingPort(async (command) => {
    throw new TenantPurgeSendError('unreachable', command);
  });
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'failed');
  assert.equal(result.failureCode, TENANCY_OPERATION_ERROR_CODES.purgeOwnerUnreachable);
  assert.equal(result.retryable, true);
});

// An unwired target is a ConfigMap key, so it PARKS: no attempt spent, re-driven every 30 s, cleared
// by the deploy that supplies the key. A terminal failure here would need a database mutation to
// recover a customer from a chart that had simply not named the owner yet.
test('an owner service this cell cannot locate parks the purge instead of failing it', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port } = recordingPort(async (command) => {
    throw new TenantPurgeTargetUnconfiguredError(command, 'ALERTS_SERVICE_HOST');
  });
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'waiting');
  assert.equal(result.state, TENANCY_OPERATION_STATES.waitingConfiguration);
  const states = stepStates(operations);
  assert.equal(states['confirm-purge'], undefined);
});

/* ---------------------------------------------------------------------------------------------
 * F3 / F4 — a DELEGATING owner. Topology purges its own eight collections and asks the
 * runtime-config controller for the other three over an internal HTTP door. Two things can go wrong
 * there that the transport above cannot see, because the send SUCCEEDED and the owner ANSWERED.
 * ------------------------------------------------------------------------------------------- */

// F3 — DEPLOY-SHAPED, SO IT PARKS. `purgeTargetUnconfigured` covers an owner THIS cell has no address
// for and is raised before the send; this covers an owner that answered to say a service it purges on
// behalf of has no credential or store here. Same remedy — a deploy, never a retry — so the same
// disposition. Without it the answer is an ordinary refusal that spends all eight attempts and parks
// anyway, having destroyed every earlier owner's data on the way.
test('a delegate with no credential parks the purge and spends no attempt', async () => {
  const delegating = DELEGATING_COMMAND;
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port } = recordingPort(async (command) =>
    command === delegating
      ? {
          ok: false,
          reason: `${TENANT_PURGE_DELEGATED_MARKER}: ${TENANT_PURGE_UNCONFIGURED_MARKER}: runtime_config_authority_store_not_configured`,
        }
      : { ok: true, deleted: {} },
  );
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));
  const before = purgeOperation(operations).attemptCount as number;

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'waiting');
  assert.equal(result.state, TENANCY_OPERATION_STATES.waitingConfiguration);
  // THE ATTEMPT IS GIVEN BACK. A park costs nothing and re-drives every 30 s until the deploy lands;
  // the eight-attempt budget is what this whole finding exists to keep unspent.
  assert.equal(purgeOperation(operations).attemptCount, before);
  assert.equal(stepStates(operations)['confirm-purge'], undefined);
});

// THE OTHER DIRECTION, and it is the half that keeps the park honest. A genuine store refusal from the
// SAME delegating owner must still spend its attempt — a park that swallowed every delegate failure
// would re-drive a permanently broken purge forever and never put it in front of an operator.
test('a genuine delegate store refusal still fails and spends its attempt', async () => {
  const delegating = DELEGATING_COMMAND;
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port } = recordingPort(async (command) =>
    command === delegating
      ? {
          ok: false,
          reason: `${TENANT_PURGE_DELEGATED_MARKER}: runtime_config_purge_store_unavailable: connection refused`,
          retryable: true,
        }
      : { ok: true, deleted: {} },
  );
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));
  const before = purgeOperation(operations).attemptCount as number;

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'failed');
  assert.equal(result.failureCode, TENANCY_OPERATION_ERROR_CODES.purgeOwnerRefused);
  assert.equal(result.retryable, true);
  assert.ok((purgeOperation(operations).attemptCount as number) > before);
});

// F4 — WHICH HALF OF THE OWNER FAILED. `owner_purge_refused` on step `purge-topology` reads, correctly,
// as "we could not erase their cameras and sites"; when the fault is in the runtime-config store that
// topology empties on its behalf, that sentence points the operator at the wrong subsystem and is the
// last one anybody would question. The owner's free text cannot be persisted — `detailSafe` is a closed
// vocabulary on a cross-tenant collection — so the relay is a second code, not a second string.
test("a delegated failure is recorded as the delegate's, not as the owner's own", async () => {
  const delegating = DELEGATING_COMMAND;
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port } = recordingPort(async (command) =>
    command === delegating
      ? {
          ok: false,
          reason: `${TENANT_PURGE_DELEGATED_MARKER}: runtime_config_purge_store_unavailable: connection refused`,
        }
      : { ok: true, deleted: {} },
  );
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  await engine.runOnce(driveAt());

  assert.equal(
    purgeOperation(operations).failureDetailSafe,
    TENANCY_DETAIL_CODES.ownerPurgeDelegateRefused,
  );
});

// And the owner's OWN refusal keeps the owner's own detail, so the two codes are not one code wearing
// two names. Answer the delegate code unconditionally and this goes red alone.
test("an owner's own refusal is still recorded as the owner's", async () => {
  const failing = DELEGATING_COMMAND;
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { port } = recordingPort(async (command) =>
    command === failing
      ? { ok: false, reason: 'topology_purge_store_unavailable' }
      : { ok: true, deleted: {} },
  );
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  await engine.runOnce(driveAt());

  assert.equal(
    purgeOperation(operations).failureDetailSafe,
    TENANCY_DETAIL_CODES.ownerPurgeRefused,
  );
});

// MUTATION PROOF (the port's absence): make the missing-port branch return an outcome instead of
// throwing, and this goes red on the lifecycle state — a build with no transport marches a customer
// to `DELETED` having asked nobody to delete anything.
test('an engine with no purge port fails the first owner step instead of skipping it', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const { engine } = buildEngine(tenants, operations, undefined);
  await openPurge(buildService(tenants, operations));

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'failed');
  assert.equal(result.failureCode, TENANCY_OPERATION_ERROR_CODES.purgePortUnavailable);
  assert.equal(result.retryable, false);
  assert.equal(tenants.documents[0].lifecycleState, 'PURGING');
});

/* ---------------------------------------------------------------------------------------------
 * Resume — the property that makes an interrupted purge safe to re-drive
 * ------------------------------------------------------------------------------------------- */

// MUTATION PROOF (resume does not re-send completed steps): change `drive`'s
// `prior?.state === succeeded` skip to re-run every step, and this goes red on the second run's
// command list — every owner that already purged is asked again. Which is not merely wasteful: it
// makes the purge depend on every owner service being idempotent forever, instead of on the driver
// not asking twice.
test('a retryable owner failure re-drives itself and re-sends only what has not answered', async () => {
  const failing = TENANT_PURGE_COMMANDS[4];
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  let refuse = true;
  const { port, sent } = recordingPort(async (command) =>
    refuse && command === failing
      ? { ok: false, reason: 'store_unavailable', retryable: true }
      : { ok: true, deleted: {} },
  );
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  assert.equal((await engine.runOnce(driveAt())).status, 'failed');
  assert.deepEqual(sent, TENANT_PURGE_COMMANDS.slice(0, 5));

  // A RETRYABLE failure needs no operator: the engine re-arms it with a backoff and drives it again.
  // Ten minutes clears any backoff this attempt count can produce.
  refuse = false;
  sent.length = 0;
  const resumed = await engine.runOnce(new Date(Date.now() + 600_000));

  assert.equal(resumed.status, 'completed');
  // NOT the first four again. The resume starts at the step that failed.
  assert.deepEqual(sent, TENANT_PURGE_COMMANDS.slice(4));
  assert.equal(tenants.documents[0].lifecycleState, 'DELETED');
});

// The other resume door: a TERMINAL failure — an owner that serves no handler — needs an operator's
// `tenancy.tenant.retry`, and that door asks `resumeEnterStateFor` whether the machine will admit the
// step it would resume at BEFORE it writes anything. A purge parked mid-table sits in `PURGING` and
// resumes at `PURGING`, so it is admitted; if that derivation did not know the purge table, the
// operator's one recovery action would be refused and the customer would need a database mutation.
//
// MUTATION PROOF: remove `tenantPurge` from `STEP_TABLES` and this goes red — `resumeEnterStateFor`
// answers `undefined`, which the retry door reads as "nothing left to do" and refuses.
test('an operator can re-drive a purge that failed terminally mid-walk', async () => {
  const unserved = TENANT_PURGE_COMMANDS[3];
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  let shipped = false;
  const { port, sent } = recordingPort(async (command) => {
    if (!shipped && command === unserved) throw new TenantPurgeSendError('unserved', command);
    return { ok: true, deleted: {} };
  });
  const { engine } = buildEngine(tenants, operations, port);
  const service = buildService(tenants, operations);
  await openPurge(service);
  stampPurgeCreatedAt(operations);

  const failed = await engine.runOnce(driveAt());
  assert.equal(failed.status, 'failed');
  assert.equal(failed.retryable, false);

  // The owner service ships its handler, and an operator re-drives.
  shipped = true;
  sent.length = 0;
  await service.retryOperation(TENANT_ID, { actorId: APPROVER, reason: 'handler deployed' });
  const resumed = await engine.runOnce(driveAt());

  assert.equal(resumed.status, 'completed');
  assert.deepEqual(sent, TENANT_PURGE_COMMANDS.slice(3));
  assert.equal(tenants.documents[0].lifecycleState, 'DELETED');
});

/* ---------------------------------------------------------------------------------------------
 * The reply reader — the anti-fake-handler rule
 * ------------------------------------------------------------------------------------------- */

/** The one purge command with a live handler, so these read against a real owner's real list. */
const IAM_PURGE = 'iam.tenant.purge';
const IAM_COLLECTIONS = TENANT_PURGE_OWNED_COLLECTIONS[IAM_PURGE];

/** Every collection `IAM_PURGE` owes, each answered with `count`. What a real handler sends. */
function fullDeletedMap(count = 0): Record<string, number> {
  return Object.fromEntries(IAM_COLLECTIONS.map((collection) => [collection, count]));
}

const WORKSPACE_PURGE_CONTRACTS = [
  {
    command: 'alerts.tenant.purge',
    collections: ['alerts', 'alertTypes', 'taxonomyOperations', 'alertTriageReceipts',
      'alertPreferences', 'alertPreferenceReceipts', 'alertsWorkflowOutbox', 'alertsResponsePolicyRecords', 'alert_media_upload_grants'],
    added: ['alertTriageReceipts', 'alertPreferences', 'alertPreferenceReceipts', 'alertsWorkflowOutbox', 'alertsResponsePolicyRecords', 'alert_media_upload_grants'],
  },
  {
    command: 'operations-ledger.tenant.purge',
    collections: ['ledgerEvents', 'taskWorkflows', 'rules', 'contexts', 'evidenceHealth', 'ledgerReports', 'visits',
      'guestIdentities', 'guestIdentityPolicies', 'alertTriageTransitions'],
    added: ['alertTriageTransitions', 'taskWorkflows', 'visits'],
  },

  {
    command: 'analytics.tenant.purge',
    collections: ['perimeters', 'perimeterEvents', 'measurementConfigProjections', 'measurementConfigHandoffReceipts',
      'measurementDeliveryReceipts', 'measurementInbox',
      'measurementCurrentState', 'measurementHistory', 'ruleEpisodes', 'analyticsBusinessOutbox',
      'measurementDeadLetters', 'measurementWorkFences', 'measurementRuleCheckpoints', 'measurementRuleDecisions',
      'measurementRuleActionableOperations', 'policyCoverageCurrent', 'policyCoverageJournal', 'policyCoverageDelivery',
      'measurementCaptureClocks', 'measurementConfiguredActions',
      'analyticsLegacyReplay', 'analyticsQueueIncidentDetections', 'analyticsQueueIncidentCursors'],
    added: ['measurementWorkFences', 'measurementRuleCheckpoints', 'measurementRuleDecisions',
      'measurementRuleActionableOperations', 'policyCoverageCurrent', 'policyCoverageJournal', 'policyCoverageDelivery',
      'measurementCaptureClocks', 'measurementConfiguredActions',
      'analyticsLegacyReplay', 'analyticsQueueIncidentDetections', 'analyticsQueueIncidentCursors'],
  },
  {
    command: 'device-identity.tenant.purge',
    collections: ['deviceCertificates', 'serviceClientCertificates', 'bootstrapTokens', 'revocations',
      'device_identity_ai_assignment_audit', 'device_identity_measurement_work_members',
      'device_identity_measurement_work_commands', 'device_identity_measurement_work',
      'device_identity_measurement_plan_commands', 'device_identity_measurement_plan_control'],
    added: ['device_identity_measurement_work_members', 'device_identity_measurement_work_commands',
      'device_identity_measurement_work', 'device_identity_measurement_plan_commands', 'device_identity_measurement_plan_control'],
  },
  {
    command: 'topology.tenant.purge',
    collections: ['generic_camera_scope_tenant_guards', 'generic_camera_scope_heads', 'generic_camera_scope_commands',
      'agents','cameras','sites','supervisionConfigurationHeads','supervisionConfigurationRevisions',
      'policyLocationHeads','policyLocationRevisions','site_operator_fact_configurations','zones','cameraCalibrations',
      'cameraCalibrationFrames','cameraCalibrationAssignmentReadiness','aiRuleCriteria',
      'aiSyncReports','topologySyncEvents','syncCounters','drawingGeometryRevisions','measurementBindingRevisions',
      'drawingRuleRevisions','measurementConfigProjectionOutbox','taxonomyFences','runtimeConfigTopologySnapshots',
      'runtimeConfigCameraStreamPolicies','runtimeConfigStreamPolicyOutbox'],
    added: ['generic_camera_scope_tenant_guards', 'generic_camera_scope_heads', 'generic_camera_scope_commands',
      'cameraCalibrationAssignmentReadiness', 'supervisionConfigurationHeads', 'supervisionConfigurationRevisions',
      'policyLocationHeads', 'policyLocationRevisions', 'cameraCalibrationFrames'],
  },
] as const;

for (const contract of WORKSPACE_PURGE_CONTRACTS) {
  test(`${contract.command} accepts its complete expanded receipt, including zeros and surplus counts`, () => {
    const required = TENANT_PURGE_OWNED_COLLECTIONS[contract.command];
    assert.deepEqual(required, contract.collections);
    for (const count of [0, 3]) {
      const deleted: Record<string, number> = Object.fromEntries(required.map((collection) => [collection, count]));
      const receipt: TenantPurgeResult = { ok: true, deleted };
      assert.deepEqual(readPurgeResult(receipt, contract.command), receipt);
      const surplus: TenantPurgeResult = { ok: true, deleted: { ...deleted, futureOwnerCollection: 2 } };
      assert.deepEqual(readPurgeResult(surplus, contract.command), surplus);
    }
  });

  for (const missing of contract.added) {
    test(`${contract.command} refuses a success receipt missing required ${missing}`, () => {
      const deleted = Object.fromEntries(
        TENANT_PURGE_OWNED_COLLECTIONS[contract.command].map((collection) => [collection, 0]),
      );
      delete deleted[missing];
      assert.equal(readPurgeResult({ ok: true, deleted }, contract.command), undefined);
    });
  }

  test(`${contract.command} with an older owner receipt fails terminally until an operator resumes after owner upgrade`, async () => {
    const tenants = tenantCollection();
    const operations = operationCollection();
    seedTenant(tenants);
    seedDeleteRequest(operations);
    let upgraded = false;
    const { port, sent } = recordingPort(async (command) => {
      const required = TENANT_PURGE_OWNED_COLLECTIONS[command as keyof typeof TENANT_PURGE_OWNED_COLLECTIONS];
      const deleted = Object.fromEntries(required.map((collection) => [collection, 0]));
      if (!upgraded && command === contract.command) {
        for (const collection of contract.added) delete deleted[collection];
      }
      // Same unreadable-reply disposition as RpcTenantPurgePort.purge, using the real reader.
      return readPurgeResult({ ok: true, deleted }, command)
        ?? { ok: false, reason: 'purge_reply_unreadable' };
    });
    const { engine } = buildEngine(tenants, operations, port);
    const service = buildService(tenants, operations);
    await openPurge(service);
    stampPurgeCreatedAt(operations);

    const failed = await engine.runOnce(driveAt());
    assert.equal(failed.status, 'failed');
    assert.equal(failed.failureCode, TENANCY_OPERATION_ERROR_CODES.purgeOwnerRefused);
    assert.equal(failed.retryable, false);
    assert.equal(failed.step, `purge-${contract.command.split('.')[0]}`);
    assert.equal(purgeOperation(operations).state, TENANCY_OPERATION_STATES.failed);
    assert.equal(purgeOperation(operations).nextAttemptAt, undefined);
    assert.equal(tenants.documents[0].lifecycleState, 'PURGING');
    assert.equal(stepStates(operations)['confirm-purge'], undefined);
    const ownerIndex = TENANT_PURGE_COMMANDS.indexOf(contract.command);
    assert.deepEqual(sent, TENANT_PURGE_COMMANDS.slice(0, ownerIndex + 1));

    upgraded = true;
    sent.length = 0;
    assert.equal((await engine.runOnce(new Date(Date.now() + 600_000))).status, 'idle');
    assert.deepEqual(sent, []);
    await service.retryOperation(TENANT_ID, { actorId: APPROVER, reason: 'owner receipt contract upgraded' });
    assert.equal((await engine.runOnce(driveAt())).status, 'completed');
    assert.deepEqual(sent, TENANT_PURGE_COMMANDS.slice(ownerIndex));
    assert.equal(tenants.documents[0].lifecycleState, 'DELETED');
  });
}

// MUTATION PROOF: relax `readPurgeResult` to accept `{ok: true}` without a `deleted` map and this
// goes red on the first assertion. That is the shape of a handler which reports success without
// having enumerated anything, and crediting it is how a purge advances over a service that deleted
// nothing.
test('a success reply with no deleted map is not a success', () => {
  assert.equal(readPurgeResult({ ok: true }, IAM_PURGE), undefined);
  assert.equal(readPurgeResult({ ok: true, deleted: null }, IAM_PURGE), undefined);
  assert.equal(readPurgeResult({ ok: true, deleted: [] }, IAM_PURGE), undefined);
  assert.equal(readPurgeResult({ ok: true, deleted: { rows: 'many' } }, IAM_PURGE), undefined);
  assert.equal(readPurgeResult({ ok: true, deleted: { rows: Number.NaN } }, IAM_PURGE), undefined);
  assert.equal(readPurgeResult(true, IAM_PURGE), undefined);
  assert.equal(readPurgeResult(null, IAM_PURGE), undefined);
  assert.equal(readPurgeResult(undefined, IAM_PURGE), undefined);
  // ALL-ZERO IS A SUCCESS, and it is the ordinary answer on a re-drive: the handler looked in each of
  // its collections and found nothing left, which is what idempotency means. What makes it a success
  // is that it NAMED them.
  assert.deepEqual(readPurgeResult({ ok: true, deleted: fullDeletedMap(0) }, IAM_PURGE), {
    ok: true,
    deleted: fullDeletedMap(0),
  });
});

/**
 * THE `{}`-WIDE HOLE, WHICH IS THE ONE THIS FILE USED TO ASSERT GREEN.
 *
 * `{ok: true, deleted: {}}` was accepted at this line, summed to zero, recorded a SUCCESS and moved
 * the purge on. `async purge() { return {ok: true, deleted: {}} }` is the cheapest stub an
 * implementer can write for the thirteen owners with no handler, and it walked the whole fan-out
 * having enumerated nothing — refusing `{ok: true}` while accepting `{ok: true, deleted: {}}` is one
 * key's worth of difference for a handler to add.
 *
 * MUTATION PROOF: delete the `owed.some(...)` coverage check from `readPurgeResult` and the first two
 * assertions go red — the vacuous answer and the one-collection answer are both credited again.
 */
test('a success reply that does not name every collection the owner owns is refused', () => {
  // The vacuous answer.
  assert.equal(readPurgeResult({ ok: true, deleted: {} }, IAM_PURGE), undefined);
  // One collection named, six unaccounted for. A partial enumeration is not an enumeration.
  assert.equal(
    readPurgeResult({ ok: true, deleted: { [IAM_COLLECTIONS[0]]: 4 } }, IAM_PURGE),
    undefined,
  );
  // Every collection but one — the narrowest miss, and still refused.
  const { [IAM_COLLECTIONS[6]]: _dropped, ...allButOne } = fullDeletedMap(1);
  assert.equal(readPurgeResult({ ok: true, deleted: allButOne }, IAM_PURGE), undefined);
  // Right count of keys, wrong names: a handler answering another owner's list has not looked here.
  assert.equal(
    readPurgeResult({ ok: true, deleted: fullDeletedMap(1) }, 'alerts.tenant.purge'),
    undefined,
  );
  // EXTRA KEYS PASS. Reporting beyond the declared list is still a full account of what is owed, and
  // refusing it would break a handler for volunteering more than the catalog knows about.
  assert.deepEqual(
    readPurgeResult({ ok: true, deleted: { ...fullDeletedMap(2), scratch: 9 } }, IAM_PURGE),
    { ok: true, deleted: { ...fullDeletedMap(2), scratch: 9 } },
  );
  // A REFUSAL IS UNAFFECTED. The coverage rule is about what a SUCCESS must demonstrate; an owner
  // that says no has demonstrated nothing and is not claiming to have.
  assert.deepEqual(readPurgeResult({ ok: false, reason: 'busy' }, IAM_PURGE), {
    ok: false,
    reason: 'busy',
  });
});

// The floor, for a command the contract declares no collections for. Unreachable from the driver —
// every command it sends is a `TENANT_PURGE_COMMANDS` member — so this pins that an undeclared
// command does not become the one place the vacuous answer still works.
test('an undeclared purge command still cannot answer with an empty map', () => {
  assert.equal(readPurgeResult({ ok: true, deleted: {} }, 'billing.tenant.purge'), undefined);
  assert.deepEqual(readPurgeResult({ ok: true, deleted: { rows: 0 } }, 'billing.tenant.purge'), {
    ok: true,
    deleted: { rows: 0 },
  });
});

/**
 * THE CONTRACT LIST IS THE IAM HANDLER'S OWN LIST — checked against the shape IAM really answers.
 *
 * `TENANT_PURGE_OWNED_COLLECTIONS` is a restatement, and `tenancy-contract-set.test.mjs` diffs it
 * against `PURGED_COLLECTIONS` in the IAM service and against the data-authority catalog for the other
 * thirteen. This is the half that spec cannot do: prove the RULE and the LIST agree, so a rule that
 * refuses the only handler that exists would be red here rather than at a customer's purge.
 */
test('the reply a real IAM purge builds is accepted by the reader', () => {
  assert.equal(IAM_COLLECTIONS.length, 7);
  const asIamAnswers = { ok: true, deleted: fullDeletedMap(3) };
  assert.deepEqual(readPurgeResult(asIamAnswers, IAM_PURGE), asIamAnswers);
});

test('a refusal with no reason is still a refusal', () => {
  assert.deepEqual(readPurgeResult({ ok: false }, IAM_PURGE), {
    ok: false,
    reason: 'purge_refused_without_reason',
  });
  assert.deepEqual(readPurgeResult({ ok: false, reason: 'busy', retryable: true }, IAM_PURGE), {
    ok: false,
    reason: 'busy',
    retryable: true,
  });
  // `retryable` is honoured only when it is literally `true` — a truthy string does not promote a
  // terminal failure into a retryable one.
  assert.deepEqual(readPurgeResult({ ok: false, reason: 'busy', retryable: 'yes' }, IAM_PURGE), {
    ok: false,
    reason: 'busy',
  });
});

// Zero and non-zero are two different SUCCESS codes, so an operator reading the timeline can tell a
// first run from a resume. Neither is a failure.
test('an owner that had nothing left to delete is recorded as a success that removed nothing', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants);
  seedDeleteRequest(operations);
  const first = TENANT_PURGE_COMMANDS[0];
  const { port } = recordingPort(async (command) =>
    command === first ? { ok: true, deleted: { rows: 0 } } : { ok: true, deleted: { rows: 3 } },
  );
  const { engine } = buildEngine(tenants, operations, port);
  await openPurge(buildService(tenants, operations));

  assert.equal((await engine.runOnce(driveAt())).status, 'completed');

  const results = (purgeOperation(operations).stepResults ?? []) as FakeDocument[];
  const detail = (step: string) => results.find((entry) => entry.step === step)?.detailSafe;
  assert.equal(detail(`purge-${first.split('.')[0]}`), TENANCY_DETAIL_CODES.ownerPurgedNothingLeft);
  assert.equal(
    detail(`purge-${TENANT_PURGE_COMMANDS[1].split('.')[0]}`),
    TENANCY_DETAIL_CODES.ownerPurgedRowsRemoved,
  );
});

/* ---------------------------------------------------------------------------------------------
 * The other tables still purge nothing — provable, because they run with no port at all
 * ------------------------------------------------------------------------------------------- */

// A delete drives to completion on an engine with NO purge port, which is what makes "the deletion
// request destroys no data" a test rather than an assertion. Any step that reached for the port
// would fail on `purgePortUnavailable` and the run would not complete.
test('a deletion request still completes with no purge port, so it purges nothing', async () => {
  const tenants = tenantCollection();
  const operations = operationCollection();
  seedTenant(tenants, { lifecycleState: 'ACTIVE' });
  const { engine } = buildEngine(tenants, operations, undefined);
  const service = buildService(tenants, operations);
  await service.deleteTenant(TENANT_ID, {
    idempotencyKey: 'remove-1',
    actorId: REQUESTER,
    confirmSlug: SLUG,
  });

  const result = await engine.runOnce(driveAt());

  assert.equal(result.status, 'completed');
  assert.equal(tenants.documents[0].lifecycleState, 'DELETION_REQUESTED');
});
