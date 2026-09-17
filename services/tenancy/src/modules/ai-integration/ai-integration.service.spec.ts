import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import { FakeCollection, fakeModel, type FakeDocument } from '../../testing/fake-mongo';
import type { AiIntegrationEntity } from './ai-integration.model';
import {
  AI_INTEGRATION_ERROR_CODES,
  AiIntegrationService,
  type CreateAiIntegrationInput,
} from './ai-integration.service';
import {
  AI_INTEGRATION_DESIRED_STATES,
  AI_INTEGRATION_OBSERVED_STATES,
} from './ai-integration.readiness';
import type { AiServiceClientAuthority } from './service-client-authority';

const TENANT_A = 'kgf-studio';
const TENANT_B = 'pukalakkatt-builders';

const AI_INTEGRATION_DEFAULTS: FakeDocument = {
  schemaVersion: 1,
  siteIds: [],
  cameraAssignments: [],
  subscriptionIds: [],
  readinessGates: [],
  entitlementRevision: 0,
};

/**
 * The unique indexes the collection actually declares, so a create that should collide does.
 * `{ tenantId, name }` and not `{ name }`: two customers may both call their integration
 * "Rooftop ANPR", and neither may learn the other exists by being refused.
 */
function integrationCollection(): FakeCollection {
  return new FakeCollection([['id'], ['tenantId', 'name']], AI_INTEGRATION_DEFAULTS);
}

function makeService(options: { authority?: AiServiceClientAuthority } = {}) {
  const collection = integrationCollection();
  const service = new AiIntegrationService(
    fakeModel(collection) as unknown as Model<AiIntegrationEntity>,
    options.authority,
  );
  return { collection, service };
}

function createInput(overrides: Partial<CreateAiIntegrationInput> = {}): CreateAiIntegrationInput {
  return {
    tenantId: TENANT_A,
    name: 'Rooftop ANPR',
    mode: 'external',
    capabilityPack: ['lpr_recognitions_ingest', 'alerts_ingest'],
    cameraIds: ['cam-1', 'cam-2'],
    actorId: 'operator-a',
    ...overrides,
  };
}

function errorCode(error: unknown): string | undefined {
  const response = (error as { getResponse?: () => { code?: string } })?.getResponse?.();
  return response?.code;
}

async function rejectsWithCode(promise: Promise<unknown>, code: string, message: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.equal(errorCode(error), code, message);
    return true;
  });
}

test('a created integration is switched OFF, unproven, and billing nothing', async () => {
  const { service } = makeService();
  const record = await service.create(createInput());

  assert.equal(record.desiredState, AI_INTEGRATION_DESIRED_STATES.disabled);
  // Not READY, and not a lie in the other direction either: nothing has been proven yet.
  assert.equal(record.observedState, AI_INTEGRATION_OBSERVED_STATES.disabled);
  assert.equal(record.readinessStage, undefined);
  assert.deepEqual(record.readinessGates, []);
  assert.equal(record.cameraAssignments.length, 2);
  // The addendum's layer 1: the pair is ORDERED, not live. Billing starts at go-live.
  for (const assignment of record.cameraAssignments) {
    assert.equal(assignment.goLiveAt, undefined, 'a newly ordered camera has not gone live');
    assert.equal(assignment.lastResultAt, undefined);
    assert.equal(assignment.refusedResultCount, 0);
  }
});

test('an enabled integration with no canary evidence is PENDING, never READY', async () => {
  const { service } = makeService();
  const created = await service.create(createInput());
  const enabled = await service.setDesiredState(
    TENANT_A,
    created.id,
    AI_INTEGRATION_DESIRED_STATES.enabled,
  );

  assert.equal(enabled.observedState, AI_INTEGRATION_OBSERVED_STATES.pending);
});

test('the reserved platform scope cannot own an AI integration', async () => {
  const { service } = makeService();

  await rejectsWithCode(
    service.create(createInput({ tenantId: 'platform' })),
    AI_INTEGRATION_ERROR_CODES.platformTenantRefused,
    'platform is the operator scope, not a customer',
  );
  await rejectsWithCode(
    service.list('platform'),
    AI_INTEGRATION_ERROR_CODES.platformTenantRefused,
    'and it cannot be read through either',
  );
});

test('create refuses an integration that could never produce a result', async () => {
  const { service } = makeService();

  await rejectsWithCode(
    service.create(createInput({ capabilityPack: [] })),
    AI_INTEGRATION_ERROR_CODES.invalidRequest,
    'no purposes means a service client that can do nothing',
  );
  await rejectsWithCode(
    service.create(createInput({ mode: 'kubernetes' })),
    AI_INTEGRATION_ERROR_CODES.invalidRequest,
    'mode is a closed set',
  );
  await rejectsWithCode(
    service.create(createInput({ capabilityPack: ['Alerts Ingest'] })),
    AI_INTEGRATION_ERROR_CODES.invalidRequest,
    'a purpose is a token, not a sentence',
  );
  await rejectsWithCode(
    service.create(createInput({ cameraIds: ['rtsp://camera/1'] })),
    AI_INTEGRATION_ERROR_CODES.invalidRequest,
    'a camera id that can be read as a URL is refused',
  );
  await rejectsWithCode(
    service.create(createInput({ actorId: '  ' })),
    AI_INTEGRATION_ERROR_CODES.invalidRequest,
    'somebody has to have asked for this',
  );
});

// The grid is the billing record. The same camera listed twice is a pair a revenue calculation
// counts twice.
test('a camera named twice is one assignment', async () => {
  const { service } = makeService();
  const record = await service.create(createInput({ cameraIds: ['cam-1', 'cam-1', ' cam-1 '] }));

  assert.deepEqual(
    record.cameraAssignments.map((assignment) => assignment.cameraId),
    ['cam-1'],
  );
});

test('a name is unique within a tenant and free across tenants', async () => {
  const { service } = makeService();
  await service.create(createInput());

  await rejectsWithCode(
    service.create(createInput()),
    AI_INTEGRATION_ERROR_CODES.nameTaken,
    'one tenant cannot own two integrations of one name',
  );

  const other = await service.create(createInput({ tenantId: TENANT_B }));
  assert.equal(other.name, 'Rooftop ANPR');
});

/**
 * THE TENANT BOUNDARY. Every read in `ai-integration.service.ts` filters `{ id, tenantId }`.
 *
 * Mutation proof: drop `tenantId` from the filter in `AiIntegrationService.require` (or from
 * `list` / `assignmentFor`) and this test goes red — one tenant reads, renames the desired state
 * of, and deletes another tenant's integration by id alone.
 */
test('one tenant cannot read, change or delete another tenant integration by id', async () => {
  const { service } = makeService({
    authority: { hasUnrevokedCertificate: async () => false },
  });
  const mine = await service.create(createInput());

  await rejectsWithCode(
    service.get(TENANT_B, mine.id),
    AI_INTEGRATION_ERROR_CODES.notFound,
    'a foreign tenant must not read it',
  );
  await rejectsWithCode(
    service.setDesiredState(TENANT_B, mine.id, AI_INTEGRATION_DESIRED_STATES.enabled),
    AI_INTEGRATION_ERROR_CODES.notFound,
    'a foreign tenant must not switch it on',
  );
  await rejectsWithCode(
    service.remove(TENANT_B, mine.id),
    AI_INTEGRATION_ERROR_CODES.notFound,
    'a foreign tenant must not delete it',
  );

  assert.deepEqual(
    (await service.list(TENANT_B)).map((record) => record.id),
    [],
  );
  assert.equal((await service.get(TENANT_A, mine.id)).id, mine.id);
});

test('asking for the state it is already in is a retry, not a conflict', async () => {
  const { service } = makeService();
  const created = await service.create(createInput());

  const same = await service.setDesiredState(
    TENANT_A,
    created.id,
    AI_INTEGRATION_DESIRED_STATES.disabled,
  );
  assert.equal(same.desiredState, AI_INTEGRATION_DESIRED_STATES.disabled);
});

test('a desired-state change that lost its race is refused, not silently overwritten', async () => {
  // Somebody else moved the row between this caller's read and its write, so the compare-and-set
  // filter matches nothing. The loser is told rather than stamping its stale answer over the
  // winner. The filter itself is asserted below, because "matched nothing" is only meaningful if
  // the write is actually conditional on the state that was read.
  const filters: Record<string, unknown>[] = [];
  const stale = {
    findOne: () => ({
      lean: () => ({
        exec: async () => ({
          id: 'a1b2c3d4-1111-4111-8111-111111111111',
          tenantId: TENANT_A,
          name: 'Rooftop ANPR',
          mode: 'external',
          desiredState: AI_INTEGRATION_DESIRED_STATES.disabled,
          capabilityPack: ['alerts_ingest'],
          createdBy: 'operator-a',
        }),
      }),
    }),
    updateOne: (filter: Record<string, unknown>) => {
      filters.push(filter);
      return { exec: async () => ({ matchedCount: 0, modifiedCount: 0 }) };
    },
  } as unknown as Model<AiIntegrationEntity>;
  const service = new AiIntegrationService(stale);

  await rejectsWithCode(
    service.setDesiredState(
      TENANT_A,
      'a1b2c3d4-1111-4111-8111-111111111111',
      AI_INTEGRATION_DESIRED_STATES.enabled,
    ),
    AI_INTEGRATION_ERROR_CODES.concurrentUpdate,
    'the loser re-reads instead of overwriting',
  );

  // Mutation proof: drop `desiredState` (or `tenantId`) from the update filter and this goes red.
  assert.equal(filters.length, 1);
  assert.equal(filters[0].tenantId, TENANT_A);
  // The caller's guard sits in `$and`, not spread into the filter, so that a guard carrying a
  // `tenantId` can only narrow the match and can never replace the tenant clause asserted above.
  // Asserted as the whole array rather than by reaching into it, so moving the guard back out to a
  // top-level spread — the shape that let a caller overwrite the tenant — fails here too.
  assert.deepEqual(
    filters[0].$and,
    [{ desiredState: AI_INTEGRATION_DESIRED_STATES.disabled }],
    'the write must be conditional on the state that was read, and only ever narrowed by it',
  );
});

test('an integration is not deletable while its vendor still holds a live certificate', async () => {
  const asked: unknown[] = [];
  const { collection, service } = makeService({
    authority: {
      hasUnrevokedCertificate: async (request) => {
        asked.push(request);
        return true;
      },
    },
  });
  const created = await service.create(createInput());
  collection.findSync({ id: created.id })[0].serviceClientId = 'sc-vendor-1';

  await rejectsWithCode(
    service.remove(TENANT_A, created.id),
    AI_INTEGRATION_ERROR_CODES.certificateStillIssued,
    'deleting the commercial record while the access is live is the wrong order',
  );
  assert.deepEqual(asked, [{ tenantId: TENANT_A, serviceClientId: 'sc-vendor-1' }]);
});

/**
 * Fail-closed. With no adapter wired, "does this vendor still hold a certificate?" is
 * UNANSWERABLE, and an unanswerable question is not a no.
 *
 * Mutation proof: make the missing-authority branch fall through instead of throwing and this goes
 * red — the delete then succeeds in every environment where the RPC is not configured, which today
 * is all of them.
 */
test('with no device-identity adapter wired the delete is refused, not allowed', async () => {
  const { collection, service } = makeService();
  const created = await service.create(createInput());
  collection.findSync({ id: created.id })[0].serviceClientId = 'sc-vendor-1';

  await rejectsWithCode(
    service.remove(TENANT_A, created.id),
    AI_INTEGRATION_ERROR_CODES.serviceClientAuthorityUnavailable,
    'an unanswerable question is not a no',
  );
});

test('an integration that never got a service client needs nobody permission to delete', async () => {
  const { service } = makeService();
  const created = await service.create(createInput());

  const removed = await service.remove(TENANT_A, created.id);
  // `remove` answers an AiIntegrationDeletion, not a record that merely looks switched off — that
  // is the whole point of the change, so a screen can tell "gone" from "off". This assertion still
  // read `removed.desiredState`, a property the deletion type does not have, and it is why the
  // lane did not compile. Assert what deletion actually promises instead.
  assert.equal(removed.deleted, true);
  assert.equal(removed.id, created.id);
  assert.equal(removed.tenantId, TENANT_A);
  assert.ok(
    Number.isFinite(Date.parse(removed.deletedAt)),
    'deletedAt must be a parseable ISO 8601 instant',
  );
});

test('a deleted integration disappears from every read but keeps its billing row', async () => {
  const { collection, service } = makeService({
    authority: { hasUnrevokedCertificate: async () => false },
  });
  const created = await service.create(createInput());
  collection.findSync({ id: created.id })[0].serviceClientId = 'sc-vendor-1';

  await service.remove(TENANT_A, created.id);

  assert.deepEqual(await service.list(TENANT_A), []);
  await rejectsWithCode(
    service.get(TENANT_A, created.id),
    AI_INTEGRATION_ERROR_CODES.notFound,
    'it is gone as far as the product is concerned',
  );
  // ...and still on disk, because the grid is authoritative for money regardless of what the AI
  // physically does. A hard delete would destroy the only record of what was billed and when.
  const surviving = collection.findSync({ id: created.id })[0];
  assert.ok(surviving, 'the row survives');
  assert.ok(surviving.deletedAt instanceof Date);
  assert.deepEqual(
    (surviving.cameraAssignments as { cameraId: string }[]).map((entry) => entry.cameraId),
    ['cam-1', 'cam-2'],
  );
});

test('the layer-4 assignment read is scoped to one tenant and one enabled service client', async () => {
  const { collection, service } = makeService();

  const mine = await service.create(createInput({ name: 'Mine' }));
  const disabled = await service.create(
    createInput({ name: 'Switched off', cameraIds: ['cam-9'] }),
  );
  const theirs = await service.create(
    createInput({ tenantId: TENANT_B, name: 'Theirs', cameraIds: ['cam-7'] }),
  );

  for (const id of [mine.id, disabled.id, theirs.id]) {
    collection.findSync({ id })[0].serviceClientId = 'sc-vendor-1';
  }
  await service.setDesiredState(TENANT_A, mine.id, AI_INTEGRATION_DESIRED_STATES.enabled);
  await service.setDesiredState(TENANT_B, theirs.id, AI_INTEGRATION_DESIRED_STATES.enabled);

  const view = await service.assignmentFor(TENANT_A, 'sc-vendor-1');
  assert.deepEqual(view.integrationIds, [mine.id]);
  assert.deepEqual(view.cameraIds.sort(), ['cam-1', 'cam-2']);
  // The other tenant's camera is not on this list even though the client id string matches.
  assert.ok(!view.cameraIds.includes('cam-7'));
  // Neither is the switched-off integration's: disable must change what the checkpoint allows, or
  // it is a setting that does nothing.
  assert.ok(!view.cameraIds.includes('cam-9'));
});

/**
 * "no integration for this service client" and "an integration with no cameras on it" are
 * different facts, and the layer-4 checkpoint refuses them for different reasons. One empty array
 * cannot hold both.
 */
test('an unknown service client and an empty grid are distinguishable', async () => {
  const { collection, service } = makeService();
  const empty = await service.create(createInput({ cameraIds: [] }));
  collection.findSync({ id: empty.id })[0].serviceClientId = 'sc-vendor-1';
  await service.setDesiredState(TENANT_A, empty.id, AI_INTEGRATION_DESIRED_STATES.enabled);

  const unknown = await service.assignmentFor(TENANT_A, 'sc-nobody');
  assert.deepEqual(unknown, { integrationIds: [], cameraIds: [] });

  const known = await service.assignmentFor(TENANT_A, 'sc-vendor-1');
  assert.deepEqual(known, { integrationIds: [empty.id], cameraIds: [] });
});

/**
 * RCA class 2. A tenant paying for eight cameras must never be told it has none because the store
 * was unreachable. Wrap either query in a `catch` that returns `[]` and this goes red.
 */
test('a store failure surfaces as a failure, never as an empty list', async () => {
  const broken = {
    find: () => ({
      lean: () => ({
        exec: async () => {
          throw new Error('connection refused');
        },
      }),
    }),
  } as unknown as Model<AiIntegrationEntity>;
  const service = new AiIntegrationService(broken);

  await assert.rejects(service.list(TENANT_A), /connection refused/);
  await assert.rejects(service.assignmentFor(TENANT_A, 'sc-vendor-1'), /connection refused/);
});
