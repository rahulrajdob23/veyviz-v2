import { HistoricalSessionStore, type HistoricalSessionRecord } from './historical-session.store';
import { HistoricalSessionSchema } from './historical-session.model';

it('uses tenant/session/revision CAS and truly unsets resumed pause state', async () => {
  const query = { lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(null) };
  const model = { findOneAndUpdate: jest.fn().mockReturnValue(query) };
  const store = new HistoricalSessionStore(model as never);
  await store.compareAndSet({ tenantId: 'tenant', id: 'session', revision: 3 } as HistoricalSessionRecord, { pausedAt: undefined, state: 'ready' }, 1000);
  expect(model.findOneAndUpdate).toHaveBeenCalledWith({ tenantId: 'tenant', id: 'session', revision: 3 }, { $set: { state: 'ready', revision: 4, updatedAt: new Date(1000) }, $unset: { pausedAt: 1 } }, { new: true });
});

it('uses unique idempotency and active connector slot indexes, with no TTL that can discard cleanup intent', () => {
  const indexes = HistoricalSessionSchema.indexes();
  expect(indexes).toEqual(expect.arrayContaining([
    [expect.objectContaining({ tenantId: 1, principalBindingHash: 1, idempotencyKeyHash: 1 }), expect.objectContaining({ unique: true })],
    [expect.objectContaining({ tenantId: 1, connectorId: 1, slot: 1 }), expect.objectContaining({ unique: true, partialFilterExpression: { capacityLeaseActive: true } })],
  ]));
  expect(indexes.some(([, options]) => options.expireAfterSeconds !== undefined)).toBe(false);
});
