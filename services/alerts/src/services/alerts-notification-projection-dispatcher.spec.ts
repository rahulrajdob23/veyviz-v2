import {
  AlertsNotificationProjectionDispatcher,
  toProjection,
} from './alerts-notification-projection-dispatcher';

describe('AlertsNotificationProjectionDispatcher', () => {
  beforeEach(() => {
    delete process.env.ALERTS_MOBILE_NOTIFICATION_PROJECTION_BATCH_SIZE;
    delete process.env.ALERTS_MOBILE_NOTIFICATION_PROJECTION_CLAIM_LEASE_MS;
  });

  it('deduplicates same-alert rows and publishes each only after one downstream acknowledgement', async () => {
    const rows = [claimed('outbox-1'), claimed('outbox-2')];
    const outbox = store({ claimedRows: rows });
    const mobileExperience = {
      ingestAlertCreated: jest.fn().mockResolvedValue({
        accepted: true,
        notificationId: 'notification-opaque-1',
        sourceEventId: 'alert-1',
      }),
    };
    const dispatcher = new AlertsNotificationProjectionDispatcher(
      outbox as never,
      mobileExperience as never,
    );

    await expect(dispatcher.dispatchDue(now)).resolves.toEqual({
      claimedCount: 2,
      publishedCount: 2,
      failedCount: 0,
    });
    expect(mobileExperience.ingestAlertCreated).toHaveBeenCalledTimes(1);
    expect(outbox.markPublished).toHaveBeenCalledTimes(2);
    expect(outbox.markFailed).not.toHaveBeenCalled();
    const [, projection] = mobileExperience.ingestAlertCreated.mock.calls[0];
    expect(projection).toEqual({
      eventId: 'alert-1',
      eventType: 'alerts.alert.created',
      sourceDomain: 'alerts',
      resourceType: 'alert',
      resourceId: 'alert-1',
      cameraId: 'camera-1',
      siteId: 'site-1',
      floorId: 'floor-1',
      zoneId: 'zone-1',
      alertType: 'intrusion',
      category: 'security',
      severity: 'critical',
      occurredAt: '2026-07-17T00:00:00.000Z',
    });
    expect(JSON.stringify(projection)).not.toMatch(
      /snapshot|recording|watchlist|plate|recipient|pushToken|bucket|objectKey|url/i,
    );
  });

  it('requeues an outage and safely retries the same stable source event', async () => {
    const outbox = store();
    outbox.claimDueAlertCreated
      .mockResolvedValueOnce([claimed('outbox-1', 1)])
      .mockResolvedValueOnce([claimed('outbox-1', 2)]);
    const mobileExperience = {
      ingestAlertCreated: jest
        .fn()
        .mockRejectedValueOnce(
          new Error('token-shaped transport detail must not persist'),
        )
        .mockResolvedValueOnce({
          accepted: true,
          notificationId: 'notification-opaque-1',
          sourceEventId: 'alert-1',
        }),
    };
    const dispatcher = new AlertsNotificationProjectionDispatcher(
      outbox as never,
      mobileExperience as never,
    );

    await expect(dispatcher.dispatchDue(now)).resolves.toEqual({
      claimedCount: 1,
      publishedCount: 0,
      failedCount: 1,
    });
    expect(outbox.markFailed).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'outbox-1', tenantId: 'tenant-a' }),
      expect.objectContaining({
        message: 'mobile-experience notification ingest failed',
      }),
      now,
    );
    expect(JSON.stringify(outbox.markFailed.mock.calls)).not.toContain(
      'token-shaped',
    );

    await expect(dispatcher.dispatchDue(now)).resolves.toEqual({
      claimedCount: 1,
      publishedCount: 1,
      failedCount: 0,
    });
    expect(mobileExperience.ingestAlertCreated).toHaveBeenNthCalledWith(
      2,
      'tenant-a',
      expect.objectContaining({ eventId: 'alert-1', resourceId: 'alert-1' }),
    );
    expect(outbox.markPublished).toHaveBeenCalledTimes(1);
  });

  it('rejects malformed or sensitive-only source rows without calling downstream', async () => {
    const invalid = claimed('outbox-invalid');
    invalid.payload = {
      alertId: 'alert-1',
      cameraId: '',
      severity: 'critical',
      occurredAt: 'invalid',
      snapshotUrl: 'https://forbidden.example/evidence',
    };
    const outbox = store({ claimedRows: [invalid] });
    const mobileExperience = { ingestAlertCreated: jest.fn() };
    const dispatcher = new AlertsNotificationProjectionDispatcher(
      outbox as never,
      mobileExperience as never,
    );

    await expect(dispatcher.dispatchDue(now)).resolves.toEqual({
      claimedCount: 1,
      publishedCount: 0,
      failedCount: 1,
    });
    expect(mobileExperience.ingestAlertCreated).not.toHaveBeenCalled();
    expect(outbox.markPublished).not.toHaveBeenCalled();
  });

  it('builds a strict metadata projection from legacy numeric timestamps', () => {
    const row = claimed('outbox-legacy');
    delete row.payload.occurredAt;
    row.payload.ts = Date.parse('2026-07-17T00:00:00.000Z');
    expect(toProjection(row as never).occurredAt).toBe(
      '2026-07-17T00:00:00.000Z',
    );
  });
});

const now = new Date('2026-07-17T00:01:00.000Z');

function claimed(id: string, attemptCount = 1) {
  return {
    _id: id,
    tenantId: 'tenant-a',
    eventType: 'alerts.alert.created',
    aggregateId: 'alert-1',
    attemptCount,
    maxAttempts: 8,
    payload: {
      alertId: 'alert-1',
      cameraId: 'camera-1',
      siteId: 'site-1',
      floorId: 'floor-1',
      zoneId: 'zone-1',
      type: 'intrusion',
      category: 'security',
      severity: 'critical',
      occurredAt: '2026-07-17T00:00:00.000Z',
      snapshotUrl: 'https://forbidden.example/snapshot',
      alertRecordingUrl: 'https://forbidden.example/recording',
      watchlistPersonId: 'person-sensitive',
      plateText: 'SECRET',
      recipient: 'user@example.com',
      pushToken: 'push-secret',
    } as Record<string, unknown>,
  };
}

function store(options: { claimedRows?: ReturnType<typeof claimed>[] } = {}) {
  return {
    recoverStaleAlertCreatedClaims: jest
      .fn()
      .mockResolvedValue({ modifiedCount: 0 }),
    claimDueAlertCreated: jest
      .fn()
      .mockResolvedValue(options.claimedRows ?? []),
    markPublished: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    markFailed: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
  };
}
