import { AlertsWatchlistProjectionDispatcher } from './alerts-watchlist-projection-dispatcher';

describe('AlertsWatchlistProjectionDispatcher', () => {
  const now = new Date('2026-07-20T00:00:00.000Z');
  const row = {
    _id: 'row-1',
    tenantId: 'tenant-a',
    eventType: 'alerts.watchlist.match.requested.v2',
    aggregateId: 'alert-1',
    attemptCount: 1,
    maxAttempts: 8,
    claimToken: 'claim-1',
    payload: {
      alertId: 'alert-1',
      watchlistPersonId: 'person-1',
      cameraResourceId: 'camera-1',
      occurredAt: now.toISOString(),
      matchScore: 0.8,
      thresholdApplied: 0.6,
      thresholdSource: 'person',
      decision: 'matched',
      profileRevision: 4,
      evidenceState: 'still',
    },
  };
  function outbox() {
    return {
      recoverStaleClaimsByEventType: jest.fn(),
      claimDueByEventType: jest
        .fn()
        .mockResolvedValueOnce([row])
        .mockResolvedValueOnce([]),
      markPublished: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      markFailed: jest.fn(),
    };
  }

  it('publishes only after a valid idempotent downstream acknowledgement', async () => {
    const store = outbox();
    const watchlist = {
      ingestAlertMatch: jest.fn().mockResolvedValue({
        accepted: true,
        sourceAlertId: 'alert-1',
        projectionStatus: 'already_projected',
      }),
    };
    const dispatcher = new AlertsWatchlistProjectionDispatcher(
      store as never,
      watchlist as never,
    );
    await expect(dispatcher.dispatchDue(now)).resolves.toEqual({
      claimedCount: 1,
      publishedCount: 1,
      failedCount: 0,
    });
    expect(store.markPublished).toHaveBeenCalledWith(row, now);
  });

  it('requeues an outage through the durable outbox without leaking its detail', async () => {
    const store = outbox();
    const watchlist = {
      ingestAlertMatch: jest
        .fn()
        .mockRejectedValue(new Error('secret transport detail')),
    };
    const dispatcher = new AlertsWatchlistProjectionDispatcher(
      store as never,
      watchlist as never,
    );
    await expect(dispatcher.dispatchDue(now)).resolves.toEqual({
      claimedCount: 1,
      publishedCount: 0,
      failedCount: 1,
    });
    expect(store.markFailed).toHaveBeenCalledWith(
      row,
      expect.objectContaining({ message: 'watchlist_projection_failed' }),
      now,
    );
    expect(JSON.stringify(store.markFailed.mock.calls)).not.toContain(
      'secret transport detail',
    );
  });
});
