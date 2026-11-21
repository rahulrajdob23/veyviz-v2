import { AlertFactConsumerService, toReportMobileEvent } from './alert-fact-consumer.service';

describe('report delivery notification projection', () => {
  it('creates a requester-scoped metadata event without a camera, recipient, or provider payload', () => {
    const event = toReportMobileEvent({
      claimId: 'claim-1',
      claimToken: 'opaque-claim-token',
      tenantId: 'tenant-a',
      eventId: 'event-1',
      eventType: 'reports.delivery.accepted.v1',
      deliveryJobId: 'delivery-1',
      requesterHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      occurredAt: '2026-07-17T00:00:00.000Z',
    });

    expect(event).toEqual({
      eventId: 'event-1',
      eventType: 'reports.delivery.accepted',
      sourceDomain: 'reports',
      resourceType: 'report-delivery',
      resourceId: 'delivery-1',
      requesterHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      severity: 'info',
      occurredAt: '2026-07-17T00:00:00.000Z',
    });
    expect(event).not.toHaveProperty('cameraId');
    expect(event).not.toHaveProperty('recipient');
    expect(event).not.toHaveProperty('provider');
  });

  it('claims report facts, ingests requester-scoped inbox events, and acknowledges each claim', async () => {
    const requesterA = 'sha256:' + 'a'.repeat(64);
    const requesterB = 'sha256:' + 'b'.repeat(64);
    const facts = [
      {
        claimId: 'claim-a',
        claimToken: 'token-a',
        tenantId: 'tenant-a',
        eventId: 'event-a',
        eventType: 'reports.delivery.accepted.v1',
        deliveryJobId: 'delivery-a',
        requesterHash: requesterA,
        occurredAt: '2026-07-17T10:00:00.000Z',
      },
      {
        claimId: 'claim-b',
        claimToken: 'token-b',
        tenantId: 'tenant-a',
        eventId: 'event-b',
        eventType: 'reports.delivery.failed.v1',
        deliveryJobId: 'delivery-b',
        requesterHash: requesterB,
        occurredAt: '2026-07-17T10:01:00.000Z',
      },
    ];
    const sendSubscriberSystem = jest.fn(
      async (_owner: string, command: string): Promise<unknown> => {
        if (command === 'alerts.notification-facts.claim') return [];
        if (command === 'reports.notification-facts.claim') return facts;
        return command.endsWith('.ack') ? { acknowledged: true } : { failed: true };
      },
    );
    const ingest = jest.fn(async (_tenantId: string, event: { eventId: string }) => ({
      notificationId: `notification-${event.eventId}`,
      sourceEventId: event.eventId,
      accepted: true,
    }));
    const enqueueNotification = jest.fn();
    const service = new AlertFactConsumerService(
      { sendSubscriberSystem } as never,
      { ingest } as never,
      { enqueueNotification } as never,
    );
    const now = new Date('2026-07-17T10:02:00.000Z');

    await expect(service.consumeDue(now)).resolves.toEqual({
      claimed: 2,
      acknowledged: 2,
      failed: 0,
    });
    expect(ingest).toHaveBeenNthCalledWith(
      1,
      'tenant-a',
      expect.objectContaining({
        eventId: 'event-a',
        resourceId: 'delivery-a',
        requesterHash: requesterA,
      }),
      now,
    );
    expect(ingest).toHaveBeenNthCalledWith(
      2,
      'tenant-a',
      expect.objectContaining({
        eventId: 'event-b',
        resourceId: 'delivery-b',
        requesterHash: requesterB,
      }),
      now,
    );
    expect(requesterA).not.toBe(requesterB);
    expect(sendSubscriberSystem).toHaveBeenCalledWith('reports', 'reports.notification-facts.ack', {
      consumer: 'mobile-experience',
      tenantId: 'tenant-a',
      claimId: 'claim-a',
      claimToken: 'token-a',
    });
    expect(sendSubscriberSystem).toHaveBeenCalledWith(
      'reports',
      'reports.notification-facts.ack',
      expect.objectContaining({ claimId: 'claim-b', claimToken: 'token-b' }),
    );
    expect(enqueueNotification).not.toHaveBeenCalled();
  });

  it('fails an unprojectable report claim and acknowledges its safe redelivery on retry', async () => {
    const fact = {
      claimId: 'claim-retry',
      claimToken: 'token-retry',
      tenantId: 'tenant-a',
      eventId: 'event-retry',
      eventType: 'reports.delivery.retrying.v1',
      deliveryJobId: 'delivery-retry',
      requesterHash: 'sha256:' + 'c'.repeat(64),
      occurredAt: '2026-07-17T10:00:00.000Z',
    };
    const sendSubscriberSystem = jest.fn(
      async (_owner: string, command: string): Promise<unknown> => {
        if (command === 'alerts.notification-facts.claim') return [];
        if (command === 'reports.notification-facts.claim') return [fact];
        return command.endsWith('.ack') ? { acknowledged: true } : { failed: true };
      },
    );
    const ingest = jest
      .fn()
      .mockRejectedValueOnce(new Error('temporary mobile inbox outage'))
      .mockResolvedValueOnce({
        notificationId: 'notification-retry',
        sourceEventId: 'event-retry',
        accepted: true,
      });
    const service = new AlertFactConsumerService(
      { sendSubscriberSystem } as never,
      { ingest } as never,
      { enqueueNotification: jest.fn() } as never,
    );

    await expect(service.consumeDue(new Date('2026-07-17T10:01:00.000Z'))).resolves.toEqual({
      claimed: 1,
      acknowledged: 0,
      failed: 1,
    });
    expect(sendSubscriberSystem).toHaveBeenCalledWith(
      'reports',
      'reports.notification-facts.fail',
      {
        consumer: 'mobile-experience',
        tenantId: 'tenant-a',
        claimId: 'claim-retry',
        claimToken: 'token-retry',
        reason: 'mobile report delivery inbox projection failed',
      },
    );

    await expect(service.consumeDue(new Date('2026-07-17T10:01:05.000Z'))).resolves.toEqual({
      claimed: 1,
      acknowledged: 1,
      failed: 0,
    });
    expect(ingest).toHaveBeenCalledTimes(2);
    expect(sendSubscriberSystem).toHaveBeenCalledWith('reports', 'reports.notification-facts.ack', {
      consumer: 'mobile-experience',
      tenantId: 'tenant-a',
      claimId: 'claim-retry',
      claimToken: 'token-retry',
    });
  });

  it('fails a stale report acknowledgment and safely acknowledges the redelivered claim', async () => {
    const fact = {
      claimId: 'claim-stale',
      claimToken: 'token-stale',
      tenantId: 'tenant-a',
      eventId: 'event-stale',
      eventType: 'reports.delivery.accepted.v1',
      deliveryJobId: 'delivery-stale',
      requesterHash: 'sha256:' + 'd'.repeat(64),
      occurredAt: '2026-07-17T10:00:00.000Z',
    };
    let acknowledgmentAttempts = 0;
    const sendSubscriberSystem = jest.fn(
      async (_owner: string, command: string): Promise<unknown> => {
        if (command === 'alerts.notification-facts.claim') return [];
        if (command === 'reports.notification-facts.claim') return [fact];
        if (command === 'reports.notification-facts.ack') {
          acknowledgmentAttempts += 1;
          return { acknowledged: acknowledgmentAttempts > 1 };
        }
        return { failed: true };
      },
    );
    const ingest = jest.fn().mockResolvedValue({
      notificationId: 'notification-stale',
      sourceEventId: 'event-stale',
      accepted: true,
    });
    const service = new AlertFactConsumerService(
      { sendSubscriberSystem } as never,
      { ingest } as never,
      { enqueueNotification: jest.fn() } as never,
    );

    await expect(service.consumeDue(new Date('2026-07-17T10:01:00.000Z'))).resolves.toEqual({
      claimed: 1,
      acknowledged: 0,
      failed: 1,
    });
    expect(sendSubscriberSystem).toHaveBeenCalledWith(
      'reports',
      'reports.notification-facts.fail',
      expect.objectContaining({
        claimId: 'claim-stale',
        claimToken: 'token-stale',
      }),
    );

    await expect(service.consumeDue(new Date('2026-07-17T10:01:05.000Z'))).resolves.toEqual({
      claimed: 1,
      acknowledged: 1,
      failed: 0,
    });
    expect(ingest).toHaveBeenCalledTimes(2);
  });
});

describe('alert push enqueue', () => {
  it('passes the inbox alert severity to the push delivery gate', async () => {
    const fact = {
      claimId: 'claim-low',
      claimToken: 'token-low',
      tenantId: 'tenant-a',
      aggregateId: 'alert-low',
      payload: {
        alertId: 'alert-low',
        cameraId: 'camera-a',
        severity: 'low',
        occurredAt: '2026-07-17T10:00:00.000Z',
      },
    };
    const sendSubscriberSystem = jest.fn(
      async (_owner: string, command: string): Promise<unknown> => {
        if (command === 'alerts.notification-facts.claim') return [fact];
        if (command === 'reports.notification-facts.claim') return [];
        return command.endsWith('.ack') ? { acknowledged: true } : { failed: true };
      },
    );
    const ingest = jest.fn().mockResolvedValue({
      notificationId: 'notification-low',
      sourceEventId: 'alert-low',
      accepted: true,
    });
    const enqueueNotification = jest.fn().mockResolvedValue({ queued: 1 });
    const service = new AlertFactConsumerService(
      { sendSubscriberSystem } as never,
      { ingest } as never,
      { enqueueNotification } as never,
    );

    await expect(service.consumeDue(new Date('2026-07-17T10:01:00.000Z'))).resolves.toEqual({
      claimed: 1,
      acknowledged: 1,
      failed: 0,
    });
    expect(enqueueNotification).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      eventId: 'alert-low',
      cameraId: 'camera-a',
      notificationId: 'notification-low',
      severity: 'low',
    });
  });
});
