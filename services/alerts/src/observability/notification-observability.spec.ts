import {
  NOTIFICATION_DELIVERY_FAILURE_METRIC,
  createNotificationDeliveryFailureMetric,
  notificationCorrelationId,
} from './notification-observability';

describe('notification observability', () => {
  it('builds tenant-safe delivery failure metric events', () => {
    const payload = createNotificationDeliveryFailureMetric({
      channel: 'email',
      provider: 'smtp',
      recipient: 'ops@example.com',
      error: new Error('SMTP password leaked in provider message'),
      correlationId: 'alert-1',
    });
    const serialized = JSON.stringify(payload);

    expect(payload).toEqual(
      expect.objectContaining({
        service: 'alerts',
        event: 'metric_event',
        metric: NOTIFICATION_DELIVERY_FAILURE_METRIC,
        channel: 'email',
        provider: 'smtp',
        reason: 'error',
        correlationId: 'alert-1',
        recipientHash: expect.stringMatching(/^[a-f0-9]{16}$/),
      }),
    );
    expect(serialized).not.toContain('ops@example.com');
    expect(serialized).not.toContain('password leaked');
  });

  it('derives a bounded correlation id from alert metadata', () => {
    expect(notificationCorrelationId({ id: ' alert 1 ' })).toBe('alert_1');
    expect(notificationCorrelationId({ eventId: 'evt-1' })).toBe('evt-1');
    expect(notificationCorrelationId({})).toBe('unavailable');
  });
});
