import { WatchlistMatchReconciliationService } from './watchlist-match-reconciliation.service';

describe('WatchlistMatchReconciliationService', () => {
  it('reports hashed missing matches and performs no writes', async () => {
    const query = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([{ id: 'alert-1' }, { id: 'alert-2' }]),
    };
    const model = {
      find: jest.fn().mockReturnValue(query),
      updateOne: jest.fn(),
      create: jest.fn(),
    };
    const watchlist = {
      listAlertMatchIds: jest.fn().mockResolvedValue(['alert-1']),
    };
    const service = new WatchlistMatchReconciliationService(
      model as never,
      watchlist as never,
    );
    const result = await service.inspectTenant('tenant-a');
    expect(result).toMatchObject({
      eligibleCount: 2,
      projectedCount: 1,
      missingCount: 1,
      dryRun: true,
      writesPerformed: 0,
    });
    expect(result.missingAlertHashes[0]).not.toBe('alert-2');
    expect(model.updateOne).not.toHaveBeenCalled();
    expect(model.create).not.toHaveBeenCalled();
  });
});
