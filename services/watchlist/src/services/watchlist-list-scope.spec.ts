import { WatchlistService } from './watchlist.service';

describe('Watchlist selected site preserves tenant catalog summary', () => {
  it('returns scoped matches but computes summary from the existing tenant owner view', async () => {
    const tenantMatches = [{ id: 'b' }]; const selectedMatches = [{ id: 'a' }];
    const store = { listPeople: jest.fn().mockResolvedValue([]), listSubscribers: jest.fn().mockResolvedValue([]),
      listMatches: jest.fn((_tenant, _limit, keys) => Promise.resolve(keys ? selectedMatches : tenantMatches)),
      computeSummary: jest.fn().mockReturnValue({ total: 0, active: 0, flaggedToday: 1 }) };
    const service = new WatchlistService(store as never, { isEnabled: () => false } as never);
    expect(await service.list('t', ['a'])).toEqual({ data: [], whatsapp: [], matches: selectedMatches,
      summary: { total: 0, active: 0, flaggedToday: 1 } });
    expect(store.computeSummary).toHaveBeenCalledWith([], tenantMatches);
    expect(store.listMatches).toHaveBeenCalledWith('t', 100, ['a']);
  });
});
