import { of, throwError } from 'rxjs';
import { LprAnalyticsSummaryDispatcher } from './lpr-analytics-summary.dispatcher';

describe('LprAnalyticsSummaryDispatcher', () => {
  const event = {
    eventId: 'fact-1',
    tenantId: 'tenant-a',
    eventType: 'lpr.analytics-summary-fact.v1',
    attemptCount: 1,
    maxAttempts: 5,
    nextAttemptAt: new Date('2026-07-11T00:00:30.000Z'),
    payload: {
      factId: 'fact-1',
      factType: 'lpr.analytics-summary-fact.v1',
      schemaVersion: 1,
      tenantId: 'tenant-a',
    },
  };

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  });

  afterEach(() => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
  });

  it('delivers a claimed versioned fact and marks it published', async () => {
    const outbox = {
      claimPendingAnalyticsSummaryFact: jest
        .fn()
        .mockResolvedValueOnce(event)
        .mockResolvedValueOnce(null),
      markPublished: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      markDeliveryFailed: jest.fn(),
      tenantHash: jest.fn().mockReturnValue('tenant-hash'),
    };
    const analytics = { send: jest.fn().mockReturnValue(of({ accepted: true })) };
    const dispatcher = new LprAnalyticsSummaryDispatcher(outbox as never, analytics as never);

    await expect(dispatcher.dispatchDue()).resolves.toEqual({
      claimed: 1,
      published: 1,
      failed: 0,
      skipped: false,
    });
    expect(analytics.send).toHaveBeenCalledWith(
      { cmd: 'analytics.lpr_summary_facts.ingest' },
      { tenantId: 'tenant-a', internalToken: 'test-token', fact: event.payload },
    );
    expect(outbox.markPublished).toHaveBeenCalledWith(event);
  });

  it('keeps failed delivery in the durable retry state', async () => {
    const outbox = {
      claimPendingAnalyticsSummaryFact: jest
        .fn()
        .mockResolvedValueOnce(event)
        .mockResolvedValueOnce(null),
      markPublished: jest.fn(),
      markDeliveryFailed: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      tenantHash: jest.fn().mockReturnValue('tenant-hash'),
    };
    const analytics = {
      send: jest.fn().mockReturnValue(throwError(() => new Error('analytics unavailable'))),
    };
    const dispatcher = new LprAnalyticsSummaryDispatcher(outbox as never, analytics as never);

    await expect(dispatcher.dispatchDue()).resolves.toEqual({
      claimed: 1,
      published: 0,
      failed: 1,
      skipped: false,
    });
    expect(outbox.markDeliveryFailed).toHaveBeenCalledWith(event, expect.any(Error));
    expect(outbox.markPublished).not.toHaveBeenCalled();
  });

  it.each(['published', 'failed'] as const)(
    'does not count a stale %s completion and continues to the current claim',
    async (outcome) => {
      const reclaimed = {
        ...event,
        attemptCount: 2,
        nextAttemptAt: new Date('2026-07-11T00:01:01.000Z'),
      };
      const completion = jest
        .fn()
        .mockResolvedValueOnce({ modifiedCount: 0 })
        .mockResolvedValueOnce({ modifiedCount: 1 });
      const outbox = {
        claimPendingAnalyticsSummaryFact: jest
          .fn()
          .mockResolvedValueOnce(event)
          .mockResolvedValueOnce(reclaimed)
          .mockResolvedValueOnce(null),
        markPublished: outcome === 'published' ? completion : jest.fn(),
        markDeliveryFailed: outcome === 'failed' ? completion : jest.fn(),
        tenantHash: jest.fn().mockReturnValue('tenant-hash'),
      };
      const analytics = {
        send: jest.fn().mockReturnValue(
          outcome === 'published'
            ? of({ accepted: true })
            : throwError(() => new Error('analytics unavailable')),
        ),
      };
      const dispatcher = new LprAnalyticsSummaryDispatcher(outbox as never, analytics as never);

      await expect(dispatcher.dispatchDue()).resolves.toEqual({
        claimed: 2,
        published: outcome === 'published' ? 1 : 0,
        failed: outcome === 'failed' ? 1 : 0,
        skipped: false,
      });
      expect(completion).toHaveBeenNthCalledWith(
        1,
        event,
        ...(outcome === 'failed' ? [expect.any(Error)] : []),
      );
      expect(completion).toHaveBeenNthCalledWith(
        2,
        reclaimed,
        ...(outcome === 'failed' ? [expect.any(Error)] : []),
      );
      expect(outbox.tenantHash).toHaveBeenCalledTimes(outcome === 'failed' ? 1 : 0);
    },
  );
});
