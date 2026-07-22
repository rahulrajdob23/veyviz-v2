import { WatchlistMatchReconciliationService } from './watchlist-match-reconciliation.service';

describe('WatchlistMatchReconciliationService', () => {
  it('reports hashed missing matches and performs no writes', async () => {
    const query = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([
        {
          id: 'alert-1',
          type: 'watchlist_match',
          watchlistPersonId: 'person-1',
          payload: {
            watchlistThresholdApplied: 0.6,
            watchlistThresholdSource: 'person',
          },
        },
        {
          id: 'alert-2',
          type: 'watchlist_match',
          watchlistPersonId: 'person-2',
          payload: {
            watchlistThresholdApplied: 0.6,
            watchlistThresholdSource: 'person',
          },
        },
      ]),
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
      classificationCounts: {
        missing_projection: 1,
        missing_person: 0,
        threshold_unavailable: 0,
      },
    });
    expect(result.missingAlertHashes[0]).not.toBe('alert-2');
    expect(model.updateOne).not.toHaveBeenCalled();
    expect(model.create).not.toHaveBeenCalled();
  });

  it('classifies missing person and unavailable threshold without exposing identifiers', async () => {
    const query = {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue([
        { id: 'alert-missing-person', type: 'watchlist_match', payload: {} },
        {
          id: 'alert-missing-threshold',
          type: 'watchlist_match',
          watchlistPersonId: 'person-2',
          payload: {
            watchlistThresholdApplied: null,
            watchlistThresholdSource: 'unknown',
          },
        },
      ]),
    };
    const service = new WatchlistMatchReconciliationService(
      { find: jest.fn().mockReturnValue(query) } as never,
      { listAlertMatchIds: jest.fn().mockResolvedValue([]) } as never,
    );

    const result = await service.inspectTenant('tenant-a');

    expect(result.classificationCounts).toEqual({
      missing_projection: 0,
      missing_person: 1,
      threshold_unavailable: 1,
    });
    expect(
      result.reconciliationItems.map((item) => item.classification),
    ).toEqual(['missing_person', 'threshold_unavailable']);
    expect(JSON.stringify(result)).not.toContain('alert-missing-person');
    expect(JSON.stringify(result)).not.toContain('person-2');
  });
});
