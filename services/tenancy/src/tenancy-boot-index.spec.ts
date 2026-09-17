import assert from 'node:assert/strict';
import test from 'node:test';
import type { Model } from 'mongoose';
import type { TenantCreateRequestEntity } from './models/tenant-create-request.model';
import type { TenantOperationEntity } from './models/tenant-operation.model';
import type { TenantEntity } from './models/tenant.model';
import { TenancyService } from './tenancy.service';
import {
  FakeCollection,
  createRequestCollection,
  fakeModel,
  operationCollection,
  tenantCollection,
} from './testing/fake-mongo';

// Only the create-request model matters to the boot index check; the other two are along for the
// constructor.
function serviceWith(createRequests: FakeCollection): TenancyService {
  return new TenancyService(
    fakeModel(tenantCollection()) as unknown as Model<TenantEntity>,
    fakeModel(operationCollection()) as unknown as Model<TenantOperationEntity>,
    fakeModel(createRequests) as unknown as Model<TenantCreateRequestEntity>,
  );
}

// C1. `unique: true` only DECLARES the index; mongoose builds it in the background and throws the
// outcome away, so a pod can go ready before the build finishes — or after it failed — and then let
// two different slugs share one idempotency key and mint two tenants. Boot must therefore prove the
// index exists, not assume the declaration took.
test('boot: readiness passes when the { idempotencyKey: 1 } unique index is present', async () => {
  const service = serviceWith(createRequestCollection());
  await assert.doesNotReject(() => service.onModuleInit());
});

// MUTATION PROOF: empty `onModuleInit` (drop the createIndexes/listIndexes verification) and this
// goes red — the collection with no unique index boots without complaint.
test('boot: readiness fails closed when the global create-key index is absent', async () => {
  // A tenant_create_requests collection carrying no unique index: exactly the state of a pod that
  // became ready before the background build finished, or whose build failed. The create path's
  // whole global-uniqueness guarantee rests on this index, so boot must refuse rather than serve
  // traffic two racing creates could both mint under.
  const service = serviceWith(new FakeCollection([]));
  await assert.rejects(() => service.onModuleInit(), /idempotencyKey/);
});

/**
 * THE FAKE REFUSES A PROJECTION AT EVERY READ DOOR IT HAS, and this is the test the first two doors
 * never got.
 *
 * A fake that ignores a projection returns whole documents, so a production read that projects too
 * narrowly stays green here and reads `undefined` against a real driver. Measured once already on
 * the D15 migration sweep: dropping `planId` from its projection left the tenancy suite green at
 * 570/570 while the migration would have been a total no-op on the wire.
 *
 * `findOneAndUpdate` was the door still open — it takes the projection inside `options` rather than
 * positionally, so the positional guard never saw it.
 *
 * MUTATION PROOF: delete the `refuseProjection` call from any one of the three and that case goes
 * green at `rejects`/`throws`.
 */
test('the fake refuses a projection at find, findOne and findOneAndUpdate alike', async () => {
  const model = fakeModel(tenantCollection());
  const projection = { id: 1 };

  await assert.rejects(() => model.find({}, projection).lean().exec(), /cannot honour one/);
  await assert.rejects(() => model.findOne({}, projection).lean().exec(), /cannot honour one/);
  assert.throws(() => model.findOneAndUpdate({}, {}, { projection }), /cannot honour one/);
  // Mongoose's deprecated alias for the same option, refused by the same guard.
  assert.throws(() => model.findOneAndUpdate({}, {}, { fields: projection }), /cannot honour one/);

  // POSITIVE CONTROL. Without it every case above would pass for a fake whose read doors always
  // threw, which is how an over-tight guard looks exactly like a working one.
  assert.equal(await model.findOne({}).lean().exec(), null);
});
