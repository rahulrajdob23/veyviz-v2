import assert from 'node:assert/strict';
import test from 'node:test';
import { LEGAL_DOCUMENT_TYPES, LegalService } from './legal.service';

test('flag-off acknowledgements use the prior policy bytes and keep tenant and principal scope', async () => {
  const now = new Date('2026-11-18T00:00:00.000Z');
  const principal = { tenantId: 'tenant-a', principalType: 'user', principalId: 'user-a' } as const;
  const documents = new Map<string, Record<string, unknown>>();
  const acceptances: Record<string, unknown>[] = LEGAL_DOCUMENT_TYPES.map((documentType) => ({
    ...principal,
    documentType,
    documentVersion: '2026-05-03',
    documentHash: 'previous-hash',
    acceptedAt: new Date('2026-05-03T00:00:00.000Z'),
  }));
  const service = new LegalService({
    updateOne: (filter: { documentType: string }, change: { $set: Record<string, unknown> }) => ({
      exec: async () => { documents.set(filter.documentType, { ...filter, ...change.$set }); },
    }),
    find: (filter: { effectiveDate: { $lte: Date } }) => ({
      sort: () => ({ lean: () => ({ exec: async () => {
        assert.deepEqual(filter, {
          locale: 'en', version: { $ne: '2026-11-18' }, active: true,
          requiredForProductAccess: true, effectiveDate: { $lte: now },
        });
        return [...documents.values()];
      } }) }),
    }),
  } as never, {
    find: (filter: typeof principal) => ({
      sort: () => ({ lean: () => ({ exec: async () => acceptances.filter((row) =>
        row.tenantId === filter.tenantId && row.principalId === filter.principalId &&
        row.principalType === filter.principalType,
      ) }) }),
    }),
    updateOne: (_filter: unknown, change: { $setOnInsert: Record<string, unknown> }) => ({
      exec: async () => { acceptances.push(change.$setOnInsert); },
    }),
  } as never);

  const before = await service.getUserAcceptanceStatus(principal, 'en', now);
  assert.equal(before.productAccessAllowed, false);
  assert.deepEqual(before.missingDocuments.map((doc) => doc.documentType), [...LEGAL_DOCUMENT_TYPES]);
  for (const doc of before.currentRequiredDocuments) {
    assert.equal(doc.version, '2026-05-03');
    assert.equal(doc.effectiveDate, '2026-05-03T00:00:00.000Z');
    assert.equal(doc.documentHash, service.hashLegalContent(doc.content));
  }

  assert.equal((await service.acceptRequiredDocuments(principal, 'en', now)).productAccessAllowed, true);
  for (const other of [{ ...principal, principalId: 'user-b' }, { ...principal, tenantId: 'tenant-b' }]) {
    assert.equal((await service.getUserAcceptanceStatus(other, 'en', now)).productAccessAllowed, false);
  }
});
