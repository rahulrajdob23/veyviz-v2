import { WatchlistStore } from './watchlist.store';

/* eslint-disable @typescript-eslint/no-explicit-any */
const query = (value: unknown) => ({ lean: () => ({ exec: async () => value }), exec: async () => value });
const pending = { personId: 'person-a', eventId: 'event-a', occurredAt: '2026-10-02T00:00:00.000Z',
  status: 'pending', attemptCount: 0, nextAttemptAt: new Date(0) };
function ready(model?: any) {
  const store = new WatchlistStore(model);
  const pipeline = { eval: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue([[null, '10-0']]) };
  const redis = { multi: jest.fn().mockReturnValue(pipeline), lrange: jest.fn().mockResolvedValue([]),
    xrevrange: jest.fn().mockResolvedValue([['10-0', []]]), xrange: jest.fn().mockResolvedValue([]) };
  Object.assign(store, { redis, ready: true });
  return { store, redis, pipeline };
}

describe('Watchlist durable withdrawal', () => {
  it('retains one PII-free terminal identity and reconciles repeated DELETE with the saved event', async () => {
    const row: any = { tenantId: 'tenant-a', personId: 'person-a' };
    const model = { findOneAndUpdate: jest.fn((_filter, update) => {
      if (!row.withdrawal) { row.withdrawal = update.$set.withdrawal; return query(row); }
      return query(null);
    }), findOne: jest.fn(() => query(row)), updateOne: jest.fn((_filter, update) => {
      row.withdrawal.status = update.$set['withdrawal.status']; row.withdrawal.cursor = update.$set['withdrawal.cursor'];
      return query({ matchedCount: 1 });
    }) };
    const { store, pipeline } = ready(model);
    const first = await store.deletePerson('tenant-a', 'person-a'), second = await store.deletePerson('tenant-a', 'person-a');
    expect(first).toEqual(second);
    expect(model.findOneAndUpdate.mock.calls[0][0]).toEqual({ tenantId: 'tenant-a', personId: 'person-a', withdrawal: { $exists: false } });
    expect(model.findOneAndUpdate.mock.calls[0][1].$unset).toEqual({ person: '', faces: '' });
    expect(row.withdrawal).toMatchObject({ eventId: first?.eventId, occurredAt: first?.occurredAt, status: 'projected', cursor: '10-0' });
    expect(pipeline.eval.mock.calls[0]).toContain(first?.eventId);
    expect(pipeline.eval.mock.calls[1]).toContain(first?.eventId);
    expect(pipeline.eval.mock.calls[0][0]).toContain("redis.call('SET', KEYS[1]");
    expect(pipeline.eval.mock.calls[0][0].indexOf("redis.call('TYPE'")).toBeLessThan(pipeline.eval.mock.calls[0][0].indexOf("redis.call('XADD'"));
    expect(pipeline.eval.mock.calls[0][0]).toContain("redis.call('HSET', KEYS[6], ARGV[#ARGV], cursor)");
    expect(pipeline.eval.mock.calls[0]).toContain('watchlist:sync:notice:pending');
    expect(pipeline.eval.mock.calls[0].at(-1)).toBe('tenant-a');
  });

  it('checks every EXEC error and leaves durable failed projection pending for recovery', async () => {
    const model = { updateOne: jest.fn((_filter: any, _update: any) => query({ matchedCount: 1 })) };
    const { store, pipeline } = ready(model);
    pipeline.exec.mockResolvedValue([[new Error('real command refused'), null], [null, '10-0']] as any);
    await expect((store as any).projectWithdrawal('tenant-a', pending)).rejects.toThrow('real command refused');
    expect(model.updateOne.mock.calls[0][1].$set).toMatchObject({ 'withdrawal.status': 'pending', 'withdrawal.nextAttemptAt': expect.any(Date) });
    expect(model.updateOne.mock.calls.some(([, u]) => u.$set['withdrawal.status'] === 'projected')).toBe(false);
  });

  it('fences claimed completion/failure by the exact attempt and lease', async () => {
    const model = { updateOne: jest.fn((_filter: any, _update: any) => query({ matchedCount: 0 })) };
    const { store, pipeline } = ready(model);
    const claim = { ...pending, status: 'projecting', attemptCount: 3, leaseUntil: new Date(30000) };
    await (store as any).projectWithdrawal('tenant-a', claim, true);
    expect(model.updateOne.mock.calls[0][0]).toMatchObject({ 'withdrawal.status': 'projecting', 'withdrawal.attemptCount': 3, 'withdrawal.leaseUntil': claim.leaseUntil });
    pipeline.exec.mockRejectedValue(new Error('lost connection'));
    await expect((store as any).projectWithdrawal('tenant-a', claim, true)).rejects.toThrow('lost connection');
    expect(model.updateOne.mock.calls[1][0]).toEqual(model.updateOne.mock.calls[0][0]);
  });

  it('prevents missing/withdrawn Mongo rows being recreated by update or last-seen', async () => {
    const model = { updateOne: jest.fn((_filter: any, _update: any, _options: any) => query({ matchedCount: 0 })) };
    const { store, redis } = ready(model);
    const person = { id: 'person-a', name: 'old payload', attachments: [] };
    expect(await (store as any).persistPersonAuthority('tenant-a', person, [])).toBe(false);
    expect(model.updateOne.mock.calls[0][0]).toMatchObject({ withdrawal: { $exists: false } });
    expect(model.updateOne.mock.calls[0][2]).toEqual({ upsert: false });
    jest.spyOn(store, 'getPerson').mockResolvedValue(person as any);
    await (store as any).updateLastSeen('tenant-a', 'person-a', pending.occurredAt);
    expect(redis.multi).not.toHaveBeenCalled();
  });

  it('refuses explicit reenrollment on a terminal unique identity', async () => {
    const model = { updateOne: jest.fn(() => ({ exec: async () => { throw Object.assign(new Error('duplicate identity'), { code: 11000 }); } })) };
    const { store, redis } = ready(model);
    await expect(store.createPerson('tenant-a', { id: 'person-a', name: 'New profile', riskLevel: 'low', faces: [] } as any)).rejects.toThrow('enroll with a new person id');
    expect(redis.multi).not.toHaveBeenCalled();
  });

  it('does not expose a terminal row even if a legacy fake row still contains payload', async () => {
    const model = { findOne: jest.fn((_filter: any) => query({ personId: 'person-a', person: { id: 'person-a' }, withdrawal: pending })) };
    const { store } = ready(model);
    expect(await store.getPerson('tenant-a', 'person-a')).toBeNull();
    expect(model.findOne.mock.calls[0][0]).toEqual({ tenantId: 'tenant-a', personId: 'person-a', withdrawal: { $exists: false } });
    expect(await store.resolveAlertMatchThreshold('tenant-a', 'person-a')).toMatchObject({ resolved: false });
  });

  it('captures snapshot cursor before inventory so concurrent withdrawal remains replayable', async () => {
    const { store } = ready(); const order: string[] = [];
    jest.spyOn(store as any, 'getLatestChangeCursor').mockImplementation(async () => { order.push('cursor'); return '10-0'; });
    jest.spyOn(store, 'getPolicy').mockResolvedValue(undefined);
    jest.spyOn(store, 'listPeople').mockImplementation(async () => { order.push('people'); return []; });
    expect(await store.getSnapshot('tenant-a')).toEqual({ people: [], policy: undefined, nextCursor: '10-0' });
    expect(order).toEqual(['cursor', 'people']);
  });

  it.each([{ latest: [] }, { latest: [['9-0', []]] }])('requires snapshot reset for missing or ahead stream (%j)', async ({ latest }) => {
    const { store, redis } = ready(); redis.xrevrange.mockResolvedValue(latest as any);
    await expect(store.listChanges('tenant-a', '10-0')).rejects.toThrow('recover with snapshot');
    expect(redis.xrange).not.toHaveBeenCalled();
  });
});
