import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import mongoose from 'mongoose';
import { TENANT_LIFECYCLE_STATES } from '@veyviz/contracts';
import { TenantSchema } from './tenant.model';
import { TenantCreateRequestSchema } from './tenant-create-request.model';
import { TenantOperationSchema } from './tenant-operation.model';

// Compiled once: mongoose refuses a second model under the same name in one process.
const TenantModel = mongoose.model('TenantSpecEntity', TenantSchema);
const TenantOperationModel = mongoose.model('TenantOperationSpecEntity', TenantOperationSchema);
const TenantCreateRequestModel = mongoose.model(
  'TenantCreateRequestSpecEntity',
  TenantCreateRequestSchema,
);

function validTenant(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'kgf-studio',
    displayName: 'KGF Studio',
    lifecycleState: 'ACTIVE',
    planId: 'premium-shared',
    dataRegion: 'asia-south1',
    isolationTier: 'shared-cell',
    supportAccessPolicy: 'approval-required',
    retentionPolicy: 'standard-30d',
    createdBy: 'operator-a',
    ...overrides,
  };
}

test('every contract lifecycle state is accepted by the tenant document', () => {
  assert.equal(TENANT_LIFECYCLE_STATES.length, 17);

  for (const state of TENANT_LIFECYCLE_STATES) {
    const error = new TenantModel(validTenant({ lifecycleState: state })).validateSync();
    assert.equal(error, undefined, `${state} must be a storable lifecycle state`);
  }
});

// The enum is built from TENANT_LIFECYCLE_STATES, not from a hand-copied list, so a state the
// contract does not declare cannot be written. Replace the enum with a bare `String` prop and
// this test goes red.
test('a lifecycle state the contract does not declare is refused', () => {
  const error = new TenantModel(validTenant({ lifecycleState: 'SUSPENDED_MAYBE' })).validateSync();

  assert.ok(error, 'an undeclared lifecycle state must not validate');
  assert.ok(error?.errors?.lifecycleState, 'the failure must name lifecycleState');
});

test('the tenant aggregate refuses a document missing a required field', () => {
  for (const required of [
    'id',
    'slug',
    'displayName',
    'lifecycleState',
    'planId',
    'dataRegion',
    'isolationTier',
    'supportAccessPolicy',
    'retentionPolicy',
    'createdBy',
  ]) {
    const document = validTenant();
    delete (document as Record<string, unknown>)[required];
    const error = new TenantModel(document).validateSync();
    assert.ok(error?.errors?.[required], `${required} must be required on the tenant aggregate`);
  }
});

test('revisions and schema version default rather than being left unset', () => {
  const document = new TenantModel(validTenant());

  assert.equal(document.get('schemaVersion'), 1);
  assert.equal(document.get('planRevision'), 0);
  assert.equal(document.get('entitlementRevision'), 0);
  assert.equal(document.get('desiredConfigurationRevision'), 0);
  assert.equal(document.get('observedConfigurationRevision'), 0);
});

test('cellId is optional — a tenant exists before placement reserves a cell', () => {
  assert.equal(new TenantModel(validTenant()).validateSync(), undefined);
  assert.equal(new TenantModel(validTenant({ cellId: 'cell-1' })).validateSync(), undefined);
});

// WI-2 constrains the aggregate id to a UUID and the slug to a DNS/realm-safe string. Without
// these, `id: 'not-a-uuid'` and `slug: 'ACME / CORP'` validated cleanly and became canonical
// identity for a realm, a namespace and a DNS label.
//
// MUTATION PROOF: drop `match: TENANT_ID_PATTERN` / `match: TENANT_SLUG_PATTERN` from
// tenant.model.ts and the matching test below goes red.
test('an aggregate id that is not a canonical UUID is refused', () => {
  for (const id of [
    'not-a-uuid',
    '11111111111141118111111111111111',
    '11111111-1111-0111-8111-111111111111', // version nibble 0 is not an RFC version
    '11111111-1111-9111-8111-111111111111', // nor is 9
    '11111111-1111-4111-c111-111111111111', // variant nibble outside 8-b
    '11111111-1111-4111-8111-111111111111 ',
    '11111111-1111-4111-8111-11111111111', // one hex short
    'AAAAAAAA-1111-4111-8111-111111111111', // canonical UUIDs are lowercase
  ]) {
    const error = new TenantModel(validTenant({ id })).validateSync();
    assert.ok(error?.errors?.id, `${id} must not be a storable tenant aggregate id`);
  }
});

// Pack 01 line 64 pins "id (UUID, immutable)" and no version. Refusing a legal v7 an importing
// producer minted would be a rule stricter than the contract, so every RFC version validates.
// `crypto.randomUUID()` is v4 and is what WI-3 will mint with, so our own ids stay inside this.
test('a canonical lowercase UUID of any RFC version is a storable aggregate id', () => {
  for (const id of [
    '11111111-1111-1111-8111-111111111111', // v1
    '11111111-1111-4111-8111-111111111111', // v4
    '018f3a2b-6c7d-7e8f-9011-2233445566aa', // v7
    randomUUID(),
  ]) {
    assert.equal(
      new TenantModel(validTenant({ id })).validateSync(),
      undefined,
      `${id} must be a storable tenant aggregate id`,
    );
  }
});

test('a slug that is not DNS/realm-safe is refused', () => {
  for (const slug of [
    'ACME / CORP',
    'acme corp',
    'acme_corp',
    '-acme',
    'acme-',
    'acme.corp',
    'acme/corp',
    '',
    'a'.repeat(64),
  ]) {
    const error = new TenantModel(validTenant({ slug })).validateSync();
    assert.ok(error?.errors?.slug, `'${slug}' must not be a storable tenant slug`);
  }
});

test('a DNS-safe slug at the label length limit is accepted', () => {
  assert.equal(new TenantModel(validTenant({ slug: 'a'.repeat(63) })).validateSync(), undefined);
  assert.equal(new TenantModel(validTenant({ slug: 'a' })).validateSync(), undefined);
  assert.equal(new TenantModel(validTenant({ slug: 'kgf-studio-01' })).validateSync(), undefined);
});

// The owner's own door enforces the catalog projection's display-name bound. A longer name makes
// the WHOLE projection incoherent — `liveTenants()` reads every row — so one over-long tenant fails
// `project-catalog` terminally for every create, not just its own. Until this prop existed the only
// bound was `max(200)` on the api-gateway's DTO: a second literal in a second package that happened
// to agree, with nothing pinning the pair, and no bound at all on the WI-2 import path.
//
// MUTATION PROOF: remove `maxlength: 200` from the displayName prop and this goes red at
// 'a display name past the projection bound is refused at the owner's own door'.
test('displayName is bounded at the length the catalog projection accepts', () => {
  assert.equal(
    new TenantModel(validTenant({ displayName: 'a'.repeat(200) })).validateSync(),
    undefined,
  );
  const error = new TenantModel(validTenant({ displayName: 'a'.repeat(201) })).validateSync();
  assert.ok(
    error?.errors?.displayName,
    "a display name past the projection bound is refused at the owner's own door",
  );
});

// Case-sensitive uniqueness would let `ACME-CORP` and `acme-corp` both exist as DNS-equivalent
// realms. Storing lowercase makes the unique index case-insensitive in practice.
// MUTATION PROOF: remove `lowercase: true` from the slug prop and this goes red.
test('a slug is stored lowercase, so uniqueness is case-insensitive', () => {
  const document = new TenantModel(validTenant({ slug: '  ACME-CORP  ' }));

  assert.equal(document.validateSync(), undefined);
  assert.equal(document.get('slug'), 'acme-corp');
});

test('the tenant id is immutable once written', () => {
  assert.equal(TenantSchema.path('id').options.immutable, true);
});

test('slug and id are unique, so two tenants cannot claim one realm string', () => {
  assert.equal(TenantSchema.path('id').options.unique, true);
  assert.equal(TenantSchema.path('slug').options.unique, true);
});

test('an operation is keyed uniquely per tenant, type and idempotency key', () => {
  const uniqueIndexes = TenantOperationSchema.indexes()
    .filter(([, options]) => options?.unique)
    .map(([fields]) => fields);

  // Two, both load-bearing: `operationId` is the handle callers follow the timeline by, and the
  // compound key is what makes a duplicate create resolve to the SAME operation (WI-3) instead
  // of starting a second one.
  assert.deepEqual(uniqueIndexes, [
    { operationId: 1 },
    { tenantId: 1, operationType: 1, idempotencyKey: 1 },
  ]);
});

// The allowlist that decides what a cross-tenant store persists, asserted where it is actually
// decided. `check-tenant-isolation-source.mjs` pins the same reviewed WI-3 list by reading the
// source, and Codex round 3 showed source text can be smuggled past: a valid semicolonless
// declaration hides the field on the NEXT line from that scan's `;` split, and `// prettier-ignore`
// keeps that form through formatting. Compiled schema paths cannot be smuggled — a `@Prop`, a
// `Schema.add(...)` and a plugin all land here, which is what Mongo sees.
//
// `_id`, `createdAt` and `updatedAt` are mongoose's own bookkeeping (`timestamps: true`), not
// tenant data, and are listed so their disappearance is also a change somebody has to make here.
//
// MUTATION PROOF: add `@Prop() provisioningPayload!: unknown;` to `TenantOperationEntity` — with
// or without a trailing semicolon, with or without `// prettier-ignore` — or
// `TenantOperationSchema.add({ provisioningPayload: String })`, and this goes red.
test('the operation store persists exactly the reviewed WI-3 fields, and nothing else', () => {
  assert.deepEqual(Object.keys(TenantOperationSchema.paths).sort(), [
    '_id',
    'actorId',
    'attemptCount',
    'claimExpiresAt',
    'claimOwner',
    'compensationState',
    'createdAt',
    'currentStep',
    'deletionRequestedAt',
    'deletionRetentionPolicy',
    'desiredRevision',
    // The SHA-256 of the entitlement-read capability. It is listed here rather than waved through
    // because this test's whole job is that a field cannot reach the cross-tenant operation store
    // without a reviewer seeing it: this one is a HASH, never the plaintext, and the plaintext is
    // never written anywhere. See `entitlements/entitlement-read-capability.ts`.
    'entitlementReadCapabilityHash',
    'evidenceRefs',
    'failureCode',
    'failureDetailSafe',
    'idempotencyKey',
    'measurementExpectedHold',
    'measurementPlanIntents',
    'measurementPlanReceipts',
    'nextAttemptAt',
    'operationId',
    'operationType',
    'purgeApprovalPermission',
    'purgeApprovalPrincipalType',
    'purgeApprovalRealm',
    'purgeApprovedAt',
    'purgeConfirmedSlugHash',
    'reason',
    'requestFingerprint',
    // The retry audit. Reviewed and listed rather than waved through, which is this test's whole
    // job: `retriedBy` is an OPERATOR's subject claim out of a verified assertion — a platform
    // identity, never a customer's — and it sits beside `actorId` rather than overwriting it so the
    // human who opened the operation is not erased by whoever re-drove it. No payload, no
    // credential, no customer data. See `TenancyService.retryOperation`.
    'retentionUntil',
    'retriedAt',
    'retriedBy',
    // The operator's own words about why they re-drove it, beside `reason` rather than over it. A
    // free-text OPERATOR string, bounded at the door, of the same class as `reason` — which has been
    // on this list since WI-3. Not a customer's words and not a payload.
    'retryCount',
    'retryReason',
    'schemaVersion',
    'state',
    'stepResults',
    'tenantId',
    'traceId',
    'updatedAt',
    // The acceptance audit for a verification nobody could complete. Same provenance and same
    // privacy class as the retry trio: `verificationAcceptedBy` is a platform OPERATOR's subject
    // claim out of a verified assertion, never a customer identity; `...At` is a timestamp; and
    // `...Reason` is that operator's own sentence, bounded at the door. Reviewed and listed rather
    // than waved through, because this is the one write on this row that records a customer as good
    // on a person's word instead of a machine check. See `TenancyService.acceptVerification`.
    'verificationAcceptedAt',
    'verificationAcceptedBy',
    'verificationAcceptedReason',
  ]);

  // The embedded subdocument, read off the parent rather than off the export, so this is the
  // shape the parent actually stores. `_id: false`, so a step result carries no key of its own.
  const stepResults = (
    TenantOperationSchema.path('stepResults') as unknown as { schema: mongoose.Schema }
  ).schema;
  assert.deepEqual(Object.keys(stepResults.paths).sort(), [
    'completedAt',
    'detailSafe',
    'evidenceRefs',
    'startedAt',
    'state',
    'step',
  ]);
});

// Codex round 4: the paths equality above is only an allowlist while the schema is the ONLY way a
// field reaches the collection. Two settings quietly break that, and neither shows up in
// `Object.keys(...paths)`:
//
//   `strict: false`  - the collection accepts any field the caller sends; paths stay reviewed.
//   `.discriminator(...)` - a child schema adds its own paths to the SAME collection, under the
//                           same model, and the parent's `paths` never mentions them.
//
// Both are asserted here rather than assumed from the mongoose default, on the parent AND on the
// embedded step result, because a default is a thing somebody can change without touching a test.
//
// MUTATION PROOF: set `strict: false` on either @Schema in tenant-operation.model.ts and the
// strict test goes red; call
// `TenantOperationSchema.discriminator('x', new mongoose.Schema({ payload: String }))` and the
// discriminator test goes red - as does the `.discriminator(` refusal in the source gate.
test("the operation store's allowlist cannot be bypassed by a lax or discriminated schema", () => {
  const stepResults = (
    TenantOperationSchema.path('stepResults') as unknown as { schema: mongoose.Schema }
  ).schema;

  for (const [label, schema] of [
    ['tenant_operations', TenantOperationSchema],
    ['stepResults', stepResults],
  ] as const) {
    // Exactly `'throw'`, not merely `true`: plain `true` silently DROPS a smuggled field, which
    // is the wrong failure for a cross-tenant store - the write succeeds and the operator never
    // learns the payload was discarded. Both schemas pin 'throw' (Codex round 5: the subdocument
    // regressing to `true` alone left every test green while nested fields were dropped).
    assert.equal(
      schema.options.strict,
      'throw',
      `${label} must refuse fields outside the reviewed allowlist with strict='throw', got strict=${JSON.stringify(schema.options.strict)}`,
    );

    const discriminated = schema as unknown as {
      discriminators?: unknown;
      discriminatorMapping?: unknown;
    };
    assert.equal(discriminated.discriminators, undefined, `${label} must have no discriminators`);
    assert.equal(
      discriminated.discriminatorMapping,
      undefined,
      `${label} must not be a discriminator itself`,
    );
  }
});

// The write path, not just the declaration: `strict: 'throw'` has to be the setting that actually
// refuses the smuggled field, so the refusal is exercised rather than inferred from an option.
test('a field outside the reviewed allowlist is refused at write time, not silently dropped', () => {
  assert.throws(
    () =>
      new TenantOperationModel({
        operationId: 'op-2',
        tenantId: '11111111-1111-4111-8111-111111111111',
        idempotencyKey: 'create-2',
        operationType: 'tenant.create',
        state: 'PENDING',
        actorId: 'operator-a',
        provisioningPayload: { secret: 'smuggled' },
      }),
    /provisioningPayload/,
  );
});

// The NESTED write path too: the subdocument schema is a separate strict setting, and a smuggled
// field inside a step result must be refused, not silently dropped (Codex round 5). Unlike the
// top-level case, mongoose defers the subdocument's StrictModeError to validation - the array
// casts to [] and validateSync reports it - so the assertion lives there, on the error the write
// path would actually surface.
test('a smuggled field inside a step result is refused at validation, not silently dropped', () => {
  const error = new TenantOperationModel({
    operationId: 'op-3',
    tenantId: '11111111-1111-4111-8111-111111111111',
    idempotencyKey: 'create-3',
    operationType: 'tenant.create',
    state: 'PENDING',
    actorId: 'operator-a',
    stepResults: [
      {
        step: 'placement',
        startedAt: new Date(),
        state: 'PENDING',
        provisioningPayload: { secret: 'smuggled' },
      },
    ],
  }).validateSync();

  assert.ok(error, 'a smuggled step-result field must not validate');
  assert.match(String(error.errors.stepResults?.message), /provisioningPayload/);
  assert.match(String(error.errors.stepResults?.message), /StrictModeError/);
});

// The one globally unique index in this service, and the reason it is allowed to be one: the row
// holds a caller-minted key and a one-way digest, and no tenant data at all. The unique key is
// asserted because the create path's "two different slugs cannot share one idempotency key" rests
// on nothing else, and the path list is asserted because the day somebody adds `slug` or
// `displayName` here is the day a global index starts leaking one tenant's request into another's.
//
// MUTATION PROOF: drop `unique: true` from `idempotencyKey`, add `{ idempotencyKey: 1, ... }` as a
// compound index instead, or add `@Prop() slug!: string;` — each goes red on its own assertion.
test('the create-request row is a global key claim and carries no tenant data', () => {
  assert.equal(TenantCreateRequestSchema.path('idempotencyKey').options.unique, true);
  assert.equal(TenantCreateRequestSchema.path('idempotencyKey').options.immutable, true);
  assert.deepEqual(
    TenantCreateRequestSchema.indexes()
      .filter(([, options]) => options?.unique)
      .map(([fields]) => fields),
    [{ idempotencyKey: 1 }],
    'the key is unique on its own, never as one column of a compound index',
  );
  assert.deepEqual(Object.keys(TenantCreateRequestSchema.paths).sort(), [
    '_id',
    'createdAt',
    'idempotencyKey',
    'requestFingerprint',
    'schemaVersion',
    'updatedAt',
  ]);

  assert.throws(
    () =>
      new TenantCreateRequestModel({
        idempotencyKey: 'create-9',
        requestFingerprint: 'a'.repeat(64),
        slug: 'kgf-studio',
      }),
    /slug/,
    'a field outside the reviewed list is refused at write time, not silently dropped',
  );
});

test('an operation carries its tenant, actor and claim lease', () => {
  const error = new TenantOperationModel({
    operationId: 'op-1',
    tenantId: '11111111-1111-4111-8111-111111111111',
    idempotencyKey: 'create-1',
    operationType: 'tenant.create',
    state: 'PENDING',
    actorId: 'operator-a',
  }).validateSync();

  assert.equal(error, undefined);
  for (const path of ['claimOwner', 'claimExpiresAt', 'nextAttemptAt', 'compensationState']) {
    assert.ok(TenantOperationSchema.path(path), `${path} must exist on the operation record`);
  }
});


test('owner-private current control and operation intent evidence are retained by owner models',()=>{
 const intent={version:1,authorityEventId:'fixture-event',payloadHash:'a'.repeat(64)};
 const tenant=new TenantModel(validTenant({measurementPlanControl:{desired:intent}}));assert.equal(tenant.validateSync(),undefined);
 assert.deepEqual((tenant.toObject() as any).measurementPlanControl,{desired:intent});
 const operation=new TenantOperationModel({operationId:'op-control',tenantId:'11111111-1111-4111-8111-111111111111',idempotencyKey:'control',operationType:'tenant.create',state:'PENDING',actorId:'operator-a',measurementPlanIntents:[intent]});
 assert.equal(operation.validateSync(),undefined);assert.deepEqual((operation.toObject() as any).measurementPlanIntents,[intent]);
});
