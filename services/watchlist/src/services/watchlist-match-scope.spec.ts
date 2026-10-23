import { WatchlistStore } from './watchlist.store';

describe('Watchlist latest matches before limit', () => {
  it('puts canonical camera scope into the Mongo query before latest100', async () => {
    const limit = jest.fn().mockReturnThis();
    const find = jest.fn().mockReturnValue({ sort: jest.fn().mockReturnThis(), limit,
      lean: () => ({ exec: async () => [{ match: { id: 'legacy', cameraId: 'local-a' } }] }) });
    const store = new WatchlistStore(undefined, { find } as never);
    expect(await store.listMatches('t', 100, ['canonical-a', 'local-a'])).toEqual([{ id: 'legacy', cameraId: 'local-a' }]);
    expect(find.mock.calls[0][0]).toMatchObject({ tenantId: 't', $and: [expect.anything(), { $or: [
      { 'match.cameraResourceId': { $in: ['canonical-a', 'local-a'] } },
      { $and: [expect.anything(), { 'match.cameraId': { $in: ['canonical-a', 'local-a'] } }] },
    ] }] });
    expect(limit).toHaveBeenCalledWith(100);
  });
  it('does not query any owner when the grant is empty', async () => {
    const find = jest.fn(); const store = new WatchlistStore(undefined, { find } as never);
    expect(await store.listMatches('t', 100, [])).toEqual([]); expect(find).not.toHaveBeenCalled();
  });
  it('filters the legacy Redis view before100 and never accepts a conflicting canonical camera', async () => {
    const entries = [
      ...Array.from({ length: 100 }, (_, n) => JSON.stringify({ id: 'other-' + n, cameraId: 'local-b' })),
      JSON.stringify({ id: 'wrong-canonical', cameraResourceId: 'canonical-b', cameraId: 'local-a' }),
      JSON.stringify({ id: 'legacy-a', cameraId: 'local-a' }),
    ];
    const store = new WatchlistStore();
    const redis = { lrange: jest.fn().mockResolvedValue(entries) };
    Object.assign(store, { redis, ready: true });
    jest.spyOn(store as never as { requiresMongoAuthority(): boolean }, 'requiresMongoAuthority').mockReturnValue(false);
    expect(await store.listMatches('t', 100, ['canonical-a', 'local-a'])).toEqual([{ id: 'legacy-a', cameraId: 'local-a' }]);
    expect(redis.lrange).toHaveBeenCalledWith(expect.any(String), 0, -1);
  });
});
