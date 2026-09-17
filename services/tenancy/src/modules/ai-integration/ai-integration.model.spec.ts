import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import {
  AI_INTEGRATION_MODES,
  AiIntegrationSchema,
  type AiIntegrationEntity,
} from './ai-integration.model';
import {
  AI_INTEGRATION_GATE_OUTCOMES,
  AI_INTEGRATION_READINESS_STAGES,
} from './ai-integration.readiness';

// Compiled once: mongoose refuses a second model under the same name in one process.
const AiIntegrationModel = mongoose.model('AiIntegrationSpecEntity', AiIntegrationSchema);

function validIntegration(overrides: Record<string, unknown> = {}) {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    tenantId: 'kgf-studio',
    name: 'Rooftop ANPR',
    mode: 'external',
    desiredState: 'DISABLED',
    capabilityPack: ['lpr_recognitions_ingest'],
    createdBy: 'operator-a',
    ...overrides,
  };
}

test('a valid AI integration document validates', () => {
  assert.equal(new AiIntegrationModel(validIntegration()).validateSync(), undefined);
});

test('the aggregate refuses a document missing a required field', () => {
  for (const required of ['id', 'tenantId', 'name', 'mode', 'desiredState', 'createdBy']) {
    const document = validIntegration();
    delete (document as Record<string, unknown>)[required];
    const error = new AiIntegrationModel(document).validateSync();
    assert.ok(error?.errors?.[required], `${required} must be required`);
  }
});

/**
 * `required: true` on an ARRAY path enforces nothing: mongoose defaults it to `[]` and then finds
 * it present. This test caught that on `capabilityPack` — an integration whose service client can
 * do nothing would have validated. Revert the validator to `required: true` and it goes red again.
 */
test('an integration with no purposes is refused, empty array included', () => {
  for (const capabilityPack of [undefined, []]) {
    const document = validIntegration({ capabilityPack });
    if (capabilityPack === undefined) delete (document as Record<string, unknown>).capabilityPack;
    const error = new AiIntegrationModel(document).validateSync();
    assert.ok(
      error?.errors?.capabilityPack,
      `capabilityPack ${JSON.stringify(capabilityPack)} must not validate`,
    );
  }
});

test('mode and desiredState are closed sets', () => {
  for (const mode of AI_INTEGRATION_MODES) {
    assert.equal(new AiIntegrationModel(validIntegration({ mode })).validateSync(), undefined);
  }
  assert.ok(
    new AiIntegrationModel(validIntegration({ mode: 'kubernetes' })).validateSync()?.errors?.mode,
  );
  assert.ok(
    new AiIntegrationModel(validIntegration({ desiredState: 'ENABLING' })).validateSync()?.errors
      ?.desiredState,
  );
});

// The stage enum is built from AI_INTEGRATION_READINESS_STAGES, so a gate naming a stage the ladder
// does not declare is a document Mongo refuses. Replace the enum with a bare String and this goes
// red — and a canary could then write `stage: 'READY'`.
test('a readiness gate outside the declared ladder is refused', () => {
  for (const stage of AI_INTEGRATION_READINESS_STAGES) {
    const document = validIntegration({
      readinessGates: [{ stage, outcome: AI_INTEGRATION_GATE_OUTCOMES.passed }],
    });
    assert.equal(new AiIntegrationModel(document).validateSync(), undefined, stage);
  }

  const invented = new AiIntegrationModel(
    validIntegration({
      readinessGates: [{ stage: 'READY', outcome: AI_INTEGRATION_GATE_OUTCOMES.passed }],
    }),
  ).validateSync();
  assert.ok(invented, 'READY is a verdict, not a stage anything may record');

  const invalidOutcome = new AiIntegrationModel(
    validIntegration({
      readinessGates: [{ stage: 'IDENTITY_ISSUED', outcome: 'PROBABLY' }],
    }),
  ).validateSync();
  assert.ok(invalidOutcome, 'a gate outcome outside the declared four is refused');
});

// `strict: 'throw'` rather than the mongoose default, which DROPS the field silently. This
// collection is the billing truth; a field that vanishes is money nobody can reconstruct.
test('an undeclared field is refused, not silently dropped', () => {
  assert.throws(
    () => new AiIntegrationModel(validIntegration({ vendorApiKey: 'hunter2' })),
    /Field `vendorApiKey` is not in schema/,
  );
});

/**
 * No index on this collection is unique on anything that does not start with `tenantId`.
 *
 * A globally unique index on tenant data is a channel by which one tenant's caller collides with
 * another's: two customers may both call their integration "Rooftop ANPR", and neither may learn
 * the other exists by being refused. The one exception is `id`, which is a minted UUID and carries
 * no customer-chosen text.
 */
test('every unique index is tenant-scoped, except the minted id', () => {
  const unique = AiIntegrationSchema.indexes().filter(([, options]) => options?.unique);
  assert.ok(unique.length > 0, 'the name uniqueness index must exist');

  for (const [fields] of unique) {
    const keys = Object.keys(fields);
    assert.ok(
      keys[0] === 'tenantId' || (keys.length === 1 && keys[0] === 'id'),
      `unique index on ${keys.join('+')} is not tenant-scoped`,
    );
  }
});

/**
 * The name index is PARTIAL on `deletedAt`. Without it a soft-deleted row keeps the name occupied
 * forever, and "remove it and set it up again" — the ordinary way a customer fixes a mis-configured
 * integration — becomes a permanent refusal.
 */
test('a deleted integration frees its name', () => {
  const nameIndex = AiIntegrationSchema.indexes().find(
    ([fields]) => Object.keys(fields).join('+') === 'tenantId+name',
  );
  assert.ok(nameIndex, 'the { tenantId, name } index must exist');
  assert.deepEqual(nameIndex?.[1]?.partialFilterExpression, { deletedAt: { $exists: false } });
});

test('there is no stored observedState column to contradict the gates', () => {
  const paths = Object.keys(AiIntegrationSchema.paths) as (keyof AiIntegrationEntity | string)[];
  assert.ok(!paths.includes('observedState'), 'observedState is derived on read, never stored');
});
