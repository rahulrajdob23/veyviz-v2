import assert from 'node:assert/strict';
import test from 'node:test';
import { TENANT_PURGE_OWNED_COLLECTIONS } from '@veyviz/contracts';
import { LegalService } from './legal.service';

/**
 * A minimal Mongoose `deleteMany` double that actually filters an in-memory array, rather than
 * merely recording the call it received. Asserting on the filter object alone would still pass if
 * `purgeTenant` matched the right shape but the wrong field name; this catches that, because a
 * wrong field means the "other tenant" row is removed too or the target row survives.
 */
function fakeAcceptanceModel(seed: Array<{ tenantId: string; principalId: string }>) {
  let docs = [...seed];
  return {
    deleteMany(filter: Record<string, unknown>) {
      const before = docs.length;
      docs = docs.filter(
        (doc) => !Object.entries(filter).every(([key, value]) => (doc as never)[key] === value),
      );
      const deletedCount = before - docs.length;
      return { exec: async () => ({ deletedCount }) };
    },
    remaining: () => docs,
  };
}

function buildService(seed: Array<{ tenantId: string; principalId: string }>) {
  const acceptanceModel = fakeAcceptanceModel(seed);
  const service = new LegalService(
    undefined as never, // documentModel — purgeTenant never touches it, see legal.service.ts
    acceptanceModel as never,
  );
  return { service, acceptanceModel };
}

test('legal.tenant.purge coverage matches TENANT_PURGE_OWNED_COLLECTIONS exactly', async () => {
  const { service } = buildService([{ tenantId: 'tenant-a', principalId: 'p1' }]);

  const result = await service.purgeTenant('tenant-a');

  assert.equal(result.ok, true);
  const deleted = (result as { deleted: Record<string, number> }).deleted;
  assert.deepEqual(
    Object.keys(deleted).sort(),
    [...TENANT_PURGE_OWNED_COLLECTIONS['legal.tenant.purge']].sort(),
  );
});

// MUTATION PROOF (recorded, not left as an assertion nobody ran): widening the filter passed to
// `acceptanceModel.deleteMany` from `{ tenantId: tenant }` to `{}` in legal.service.ts made this
// test go RED — tenant-b's row was removed and 0 rows remained instead of 1. Reverted immediately
// after confirming red; `git status` was clean afterward. This is the invariant the whole purge
// contract exists to protect: a handler that can ever delete another tenant's rows.
test('legal.tenant.purge deletes only the target tenant; another tenant survives', async () => {
  const { service, acceptanceModel } = buildService([
    { tenantId: 'tenant-a', principalId: 'p1' },
    { tenantId: 'tenant-a', principalId: 'p2' },
    { tenantId: 'tenant-b', principalId: 'p3' },
  ]);

  const result = await service.purgeTenant('tenant-a');

  assert.deepEqual(result, { ok: true, deleted: { legalDocuments: 0, legalAcceptances: 2 } });
  assert.deepEqual(
    acceptanceModel.remaining().map((doc) => doc.tenantId),
    ['tenant-b'],
  );
});

test('legal.tenant.purge reports legalDocuments as a hard zero (global catalogue, not tenant-owned)', async () => {
  const { service } = buildService([{ tenantId: 'tenant-a', principalId: 'p1' }]);

  const result = await service.purgeTenant('tenant-a');

  assert.equal((result as { deleted: Record<string, number> }).deleted.legalDocuments, 0);
});

test('legal.tenant.purge is idempotent: a second call finds nothing left and still answers ok', async () => {
  const { service } = buildService([{ tenantId: 'tenant-a', principalId: 'p1' }]);

  const first = await service.purgeTenant('tenant-a');
  const second = await service.purgeTenant('tenant-a');

  assert.deepEqual(first, { ok: true, deleted: { legalDocuments: 0, legalAcceptances: 1 } });
  assert.deepEqual(second, { ok: true, deleted: { legalDocuments: 0, legalAcceptances: 0 } });
});

test('legal.tenant.purge refuses an empty tenant id rather than deleting unscoped', async () => {
  const { service, acceptanceModel } = buildService([{ tenantId: 'tenant-a', principalId: 'p1' }]);

  assert.deepEqual(await service.purgeTenant(''), {
    ok: false,
    reason: 'legal_purge_tenant_id_required',
  });
  assert.deepEqual(
    acceptanceModel.remaining().map((doc) => doc.tenantId),
    ['tenant-a'],
  );
});

test('legal.tenant.purge is a terminal refusal, not a partial success, on a store failure', async () => {
  const { service } = buildService([]);
  (service as unknown as { acceptanceModel: unknown }).acceptanceModel = undefined;
  // Reach the failure path without a real DB: deleteMany on `undefined` throws synchronously inside
  // the try block, which is exactly the "store unreachable" shape the handler is written against.

  const result = await service.purgeTenant('tenant-a');

  assert.deepEqual(result, { ok: false, reason: 'legal_purge_store_unavailable' });
});
