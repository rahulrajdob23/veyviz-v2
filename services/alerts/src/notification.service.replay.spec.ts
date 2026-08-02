const mockSendMail = jest.fn(async () => ({ messageId: 'smtp-1' }));

jest.mock('twilio', () => jest.fn(() => ({ messages: { create: jest.fn() } })));
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: mockSendMail })),
}));

import { NotificationService } from './notification.service';

/**
 * Outside production, a missing durable outbox falls through to the raw
 * provider, which dedupes nothing. Re-driving a stored-but-unsent alert would
 * otherwise be another real message to the same person every single time.
 */
describe('NotificationService fallback delivery is send-once per recipient', () => {
  const configFrom = (values: Record<string, string | undefined>) =>
    ({ get: (key: string) => values[key] }) as never;

  const alertEvent = (overrides: Record<string, unknown> = {}) =>
    ({
      tenantId: 'tenant-a',
      id: 'alert-1',
      deviceId: 'cam-1',
      type: 'intrusion',
      category: 'suspicious',
      severity: 'critical',
      level: 'critical',
      message: 'Intrusion detected',
      createdAt: '2026-08-01T08:00:00.000Z',
      notifications: { email: ['owner@example.com'] },
      payload: { cameraName: 'Front Door' },
      ...overrides,
    }) as never;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.NODE_ENV = 'test';
  });

  const emailService = () =>
    new NotificationService(
      configFrom({
        ALERTS_EMAIL_ENABLED: 'true',
        SMTP_HOST: 'smtp.example.com',
        SMTP_PORT: '587',
        SMTP_SECURE: 'false',
        SMTP_USER: 'smtp-user',
        SMTP_PASSWORD: 'smtp-password',
        SMTP_FROM: 'alerts@example.com',
      }),
    );

  it('sends email once no matter how often the same alert is replayed', async () => {
    const service = emailService();

    await service.notify(alertEvent());
    await service.notify(alertEvent());
    await service.notify(alertEvent());

    expect(mockSendMail).toHaveBeenCalledTimes(1);
  });

  it('still sends to a recipient that was added after the first delivery', async () => {
    const service = emailService();

    await service.notify(alertEvent());
    await service.notify(
      alertEvent({
        notifications: { email: ['owner@example.com', 'guard@example.com'] },
      }),
    );

    expect(mockSendMail).toHaveBeenCalledTimes(2);
    expect(mockSendMail.mock.calls.map((call: any[]) => call[0].to)).toEqual([
      'owner@example.com',
      'guard@example.com',
    ]);
  });

  it('retries a recipient whose first send failed', async () => {
    mockSendMail
      .mockRejectedValueOnce(new Error('smtp down') as never)
      .mockResolvedValueOnce({ messageId: 'smtp-2' } as never);
    const service = emailService();

    await service.notify(alertEvent());
    await service.notify(alertEvent());

    expect(mockSendMail).toHaveBeenCalledTimes(2);
  });

  it('sends WhatsApp once no matter how often the same alert is replayed', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ messageId: 'aisensy-1' }),
    }));
    (global as unknown as { fetch: unknown }).fetch = fetchMock;
    try {
      const service = new NotificationService(
        configFrom({
          ALERTS_WHATSAPP_PROVIDER: 'aisensy',
          AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
          AISENSY_DRY_RUN: 'false',
          AISENSY_CRITICAL_ALERT_CAMPAIGN: 'veyviz_critical_alert_v1',
        }),
      );

      const whatsappAlert = alertEvent({
        notifications: { whatsapp: ['+919999999999'] },
      });
      await service.notify(whatsappAlert);
      await service.notify(whatsappAlert);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      delete (global as unknown as { fetch?: unknown }).fetch;
    }
  });
});
