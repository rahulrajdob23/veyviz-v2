import { of, throwError } from 'rxjs';
import { LprAnalyticsSummaryDispatcher } from './lpr-analytics-summary.dispatcher';

describe('LprAnalyticsSummaryDispatcher', () => {
  const event = {
    eventId: 'fact-1',
    tenantId: 'tenant-a',
    eventType: 'lpr.analytics-summary-fact.v1',
    attemptCount: 1,
    maxAttempts: 5,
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
});
