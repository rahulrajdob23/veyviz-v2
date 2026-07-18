import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { MobileExperienceProjectionClient } from './mobile-experience-projection.client';

jest.mock('../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

describe('MobileExperienceProjectionClient', () => {
  const send = jest.fn();
  const close = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.MOBILE_EXPERIENCE_INTERNAL_SERVICE_TOKEN =
      'projection-test-token';
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send, close });
    send.mockReturnValue(
      of({
        accepted: true,
        notificationId: 'notification-opaque-1',
        sourceEventId: 'alert-1',
      }),
    );
  });

  afterEach(() => {
    delete process.env.MOBILE_EXPERIENCE_INTERNAL_SERVICE_TOKEN;
    delete process.env.MOBILE_EXPERIENCE_INTERNAL_SERVICE_TOKEN_FILE;
    delete process.env.INTERNAL_SERVICE_TOKEN;
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
  });

  it('uses authenticated mobile-experience TLS transport and sends metadata only', async () => {
    const client = new MobileExperienceProjectionClient();
    const event = {
      eventId: 'alert-1',
      eventType: 'alerts.alert.created' as const,
      sourceDomain: 'alerts' as const,
      resourceType: 'alert' as const,
      resourceId: 'alert-1',
      cameraId: 'camera-1',
      siteId: 'site-1',
      floorId: 'floor-1',
      zoneId: 'zone-1',
      alertType: 'intrusion',
      category: 'security',
      severity: 'critical',
      occurredAt: '2026-07-17T00:00:00.000Z',
    };

    await expect(client.ingestAlertCreated('tenant-a', event)).resolves.toEqual(
      {
        accepted: true,
        notificationId: 'notification-opaque-1',
        sourceEventId: 'alert-1',
      },
    );

    expect(createInternalTcpClient).toHaveBeenCalledWith({
      hostEnvKeys: ['MOBILE_EXPERIENCE_SERVICE_HOST', 'MOBILE_EXPERIENCE_HOST'],
      portEnvKeys: ['MOBILE_EXPERIENCE_SERVICE_PORT', 'MOBILE_EXPERIENCE_PORT'],
      defaultHost: 'mobile-experience-service',
      defaultPort: 7001,
      tlsServername: 'mobile-experience-service',
      tlsEnabledEnvKeys: [
        'MOBILE_EXPERIENCE_SERVICE_TLS_ENABLED',
        'MOBILE_EXPERIENCE_TLS_ENABLED',
      ],
    });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'mobile.v1.notifications.ingest' },
      { internalToken: 'projection-test-token', tenantId: 'tenant-a', event },
    );
    expect(JSON.stringify(send.mock.calls[0][1])).not.toMatch(
      /snapshot|recording|watchlist|plate|recipient|pushToken|bucket|objectKey|url/i,
    );
  });

  it('propagates transport outage so the durable outbox controls retries', async () => {
    send.mockReturnValue(throwError(() => new Error('connection refused')));
    const client = new MobileExperienceProjectionClient();

    await expect(
      client.ingestAlertCreated('tenant-a', sourceEvent()),
    ).rejects.toThrow('connection refused');
  });

  it('fails closed before transport when the internal token is absent', async () => {
    delete process.env.MOBILE_EXPERIENCE_INTERNAL_SERVICE_TOKEN;
    const client = new MobileExperienceProjectionClient();

    await expect(
      client.ingestAlertCreated('tenant-a', sourceEvent()),
    ).rejects.toThrow('INTERNAL_SERVICE_TOKEN is required');
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects mismatched or incomplete ingest acknowledgements', async () => {
    send.mockReturnValue(
      of({
        accepted: true,
        notificationId: 'notification-opaque-1',
        sourceEventId: 'other',
      }),
    );
    const client = new MobileExperienceProjectionClient();

    await expect(
      client.ingestAlertCreated('tenant-a', sourceEvent()),
    ).rejects.toThrow('acknowledgement is invalid');
  });
});

function sourceEvent() {
  return {
    eventId: 'alert-1',
    eventType: 'alerts.alert.created' as const,
    sourceDomain: 'alerts' as const,
    resourceType: 'alert' as const,
    resourceId: 'alert-1',
    cameraId: 'camera-1',
    severity: 'critical',
    occurredAt: '2026-07-17T00:00:00.000Z',
  };
}
