const mockTwilioCreate = jest.fn();
const mockSendMail = jest.fn();

jest.mock('twilio', () =>
  jest.fn(() => ({ messages: { create: mockTwilioCreate } })),
);
jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: mockSendMail })),
}));

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import twilio from 'twilio';
import { DeliveryProviderError, DELIVERY_PROVIDERS } from '@veyviz/shared';
import { NotificationService } from './notification.service';

describe('NotificationService provider secrets', () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
    delete (global as unknown as { fetch?: unknown }).fetch;
  });

  const configFrom = (values: Record<string, string | undefined>) =>
    ({
      get: (key: string) => values[key],
    }) as never;

  const alertEvent = (overrides: Record<string, unknown> = {}) =>
    ({
      tenantId: 'tenant-a',
      id: 'alert-1',
      deviceId: 'cam-1',
      type: 'crowd_threshold_exceeded',
      category: 'operational',
      severity: 'critical',
      level: 'critical',
      message: 'Crowd threshold exceeded',
      createdAt: '2026-07-04T08:00:00.000Z',
      notifications: {
        whatsapp: ['+919999999999'],
      },
      payload: {
        siteName: 'Kgf Studio',
        cameraName: 'Camera 1',
        zoneName: 'Entrance',
      },
      ...overrides,
    }) as never;

  it('loads Twilio and SMTP secrets from CSI-mounted files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'alerts-notification-'));
    const twilioTokenFile = join(dir, 'twilio');
    const smtpPasswordFile = join(dir, 'smtp');
    writeFileSync(twilioTokenFile, 'twilio-token-from-file');
    writeFileSync(smtpPasswordFile, 'smtp-password-from-file');

    try {
      new NotificationService({
        get: (key: string) =>
          ({
            ALERTS_TWILIO_ENABLED: 'true',
            TWILIO_ACCOUNT_SID: 'AC1234567890',
            TWILIO_AUTH_TOKEN_FILE: twilioTokenFile,
            TWILIO_WHATSAPP_FROM: 'whatsapp:+15550001111',
            ALERTS_EMAIL_ENABLED: 'true',
            SMTP_HOST: 'smtp.example.com',
            SMTP_PORT: '587',
            SMTP_SECURE: 'false',
            SMTP_USER: 'smtp-user',
            SMTP_PASSWORD_FILE: smtpPasswordFile,
            SMTP_FROM: 'alerts@example.com',
          })[key],
      } as never);

      expect(twilio).toHaveBeenCalledWith(
        'AC1234567890',
        'twilio-token-from-file',
      );
      expect(nodemailer.createTransport).toHaveBeenCalledWith(
        expect.objectContaining({
          auth: {
            user: 'smtp-user',
            pass: 'smtp-password-from-file',
          },
        }),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('includes AiSensy in shared delivery provider enum', () => {
    expect(DELIVERY_PROVIDERS).toContain('aisensy');
  });

  it('sends AiSensy as primary WhatsApp provider without Twilio', async () => {
    const fetchMock = jest.fn(async (url: unknown, init?: unknown) => {
      void url;
      void init;
      return {
        ok: true,
        status: 200,
        json: async () => ({ messageId: 'aisensy-msg-1' }),
      };
    });
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;

    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'false',
        AISENSY_CRITICAL_ALERT_CAMPAIGN: 'veyviz_critical_alert_v1',
      }),
    );

    await service.notify(alertEvent());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockTwilioCreate).not.toHaveBeenCalled();
    const requestInit = fetchMock.mock.calls[0]?.[1] as { body: string };
    const body = JSON.parse(requestInit.body);
    expect(body.apiKey).toBe('campaign-key');
    expect(body.campaignName).toBe('veyviz_critical_alert_v1');
    expect(body.destination).toBe('919999999999');
    expect(body.destination).not.toContain('+');
    expect(body.destination).not.toContain('whatsapp:');
    expect(body.templateParams).toHaveLength(5);
  });

  it('dry-runs AiSensy without calling fetch or Twilio', async () => {
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'true',
      }),
    );

    await service.notify(alertEvent());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockTwilioCreate).not.toHaveBeenCalled();
  });

  it('keeps AiSensy non-2xx failures inside notify and logs safe provider metrics', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        message: 'bad phone +919999999999 for key campaign-key',
      }),
    }));
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'false',
      }),
    ) as unknown as {
      notify: NotificationService['notify'];
      logger: { log: jest.Mock; warn: jest.Mock; verbose: jest.Mock };
    };
    service.logger = { log: jest.fn(), warn: jest.fn(), verbose: jest.fn() };

    await expect(service.notify(alertEvent())).resolves.toBeUndefined();

    const warnings = service.logger.warn.mock.calls.flat().join('\n');
    expect(warnings).toContain('"provider":"aisensy"');
    expect(warnings).not.toContain('campaign-key');
    expect(warnings).not.toContain('+919999999999');
    expect(warnings).not.toContain('9999999999');
  });

  it('marks AiSensy adapter retryability by status and network errors', async () => {
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'false',
      }),
    ) as any;
    const adapter = service.createAisensyWhatsappAdapter(alertEvent()) as {
      send: (payload: Record<string, unknown>) => Promise<unknown>;
    };
    const payload = service.buildAisensyPayload(
      alertEvent(),
      service.createAlertViewModel(alertEvent()),
      'whatsapp:+919999999999',
    );

    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ message: 'bad request' }),
    }));
    await expect(adapter.send(payload)).rejects.toMatchObject({
      retryable: false,
    } satisfies Partial<DeliveryProviderError>);

    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => ({
      ok: false,
      status: 429,
      json: async () => ({ message: 'rate limited' }),
    }));
    await expect(adapter.send(payload)).rejects.toMatchObject({
      retryable: true,
    } satisfies Partial<DeliveryProviderError>);

    (global as unknown as { fetch: jest.Mock }).fetch = jest.fn(async () => {
      throw new Error('network down');
    });
    await expect(adapter.send(payload)).rejects.toMatchObject({
      retryable: true,
    } satisfies Partial<DeliveryProviderError>);
  });

  it('skips invalid AiSensy WhatsApp recipients without leaking raw numbers', async () => {
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'false',
      }),
    ) as unknown as {
      notify: NotificationService['notify'];
      logger: { log: jest.Mock; warn: jest.Mock; verbose: jest.Mock };
    };
    service.logger = { log: jest.fn(), warn: jest.fn(), verbose: jest.fn() };

    await service.notify(
      alertEvent({ notifications: { whatsapp: ['bad-number-raw'] } }),
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(service.logger.warn.mock.calls.flat().join('\n')).not.toContain(
      'bad-number-raw',
    );
  });

  // The alert is written down before it is notified, so a delivery that cannot
  // even be queued is the whole notification lost. `Promise.allSettled` used to
  // discard that rejection, and `notify` returned as though the message had gone.
  it('records a delivery that could not be queued at all', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async () => {
        throw new Error('outbox write failed');
      }),
    };
    const service = new (NotificationService as any)(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'true',
      }),
      deliveryOutbox,
    );
    service.logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      verbose: jest.fn(),
    };

    await service.notify(alertEvent());

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalled();
    const reported = service.logger.error.mock.calls.flat().join('\n');
    expect(reported).toContain('whatsapp/aisensy');
    expect(reported).toContain('errorType=Error');
    // The number must not ride along into the log line.
    expect(reported).not.toContain('919999999999');
  });

  it('enqueues AiSensy delivery without storing the API key in outbox payload', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async () => ({ status: 'sent' })),
    };
    const service = new (NotificationService as any)(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'aisensy',
        AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
        AISENSY_DRY_RUN: 'true',
      }),
      deliveryOutbox,
    );

    await service.notify(alertEvent());

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        provider: 'aisensy',
        channel: 'whatsapp',
        recipient: 'whatsapp:+919999999999',
        idempotencyKey:
          'tenant-a:alerts:alert-1:whatsapp:whatsapp:+919999999999',
        payload: expect.not.objectContaining({
          apiKey: expect.anything(),
        }),
      }),
      expect.objectContaining({
        provider: 'aisensy',
        channel: 'whatsapp',
      }),
    );
  });

  it('keeps Twilio available when explicitly selected', async () => {
    mockTwilioCreate.mockResolvedValue({ sid: 'SM123' });
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    const service = new NotificationService(
      configFrom({
        ALERTS_WHATSAPP_PROVIDER: 'twilio',
        ALERTS_TWILIO_ENABLED: 'true',
        TWILIO_ACCOUNT_SID: 'AC1234567890',
        TWILIO_AUTH_TOKEN: 'twilio-token',
        TWILIO_WHATSAPP_FROM: 'whatsapp:+15550001111',
      }),
    );

    await service.notify(alertEvent());

    expect(mockTwilioCreate).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('enqueues alert email delivery through the durable delivery outbox with tenant idempotency', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async () => ({
        status: 'sent',
        providerMessageId: 'smtp-alert-1',
      })),
    };
    const service = new (NotificationService as any)(
      {
        get: (key: string) =>
          ({
            ALERTS_EMAIL_ENABLED: 'true',
            SMTP_HOST: 'smtp.example.com',
            SMTP_PORT: '587',
            SMTP_SECURE: 'false',
            SMTP_USER: 'smtp-user',
            SMTP_PASS: 'smtp-pass',
            SMTP_FROM: 'alerts@example.com',
          })[key],
      },
      deliveryOutbox,
    );

    await service.notify({
      tenantId: 'tenant-a',
      id: 'alert-1',
      deviceId: 'cam-1',
      type: 'motion',
      category: 'operational',
      severity: 'high',
      level: 'critical',
      message: 'Motion detected',
      createdAt: '2026-07-04T08:00:00.000Z',
      notifications: {
        email: ['ops@example.com'],
      },
      payload: {},
    });

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        recipient: 'ops@example.com',
        channel: 'email',
        provider: 'smtp',
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
      }),
      expect.objectContaining({
        channel: 'email',
        provider: 'smtp',
      }),
    );
  });

  it('uses tenant-scoped idempotency keys for identical alert recipients in different tenants', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn(async () => ({ status: 'sent' })),
    };
    const service = new (NotificationService as any)(
      {
        get: (key: string) =>
          ({
            ALERTS_EMAIL_ENABLED: 'true',
            SMTP_HOST: 'smtp.example.com',
            SMTP_PORT: '587',
            SMTP_SECURE: 'false',
            SMTP_USER: 'smtp-user',
            SMTP_PASS: 'smtp-pass',
            SMTP_FROM: 'alerts@example.com',
          })[key],
      },
      deliveryOutbox,
    );

    const baseAlert = {
      id: 'alert-1',
      deviceId: 'cam-1',
      type: 'motion',
      category: 'operational',
      severity: 'high',
      level: 'critical',
      message: 'Motion detected',
      createdAt: '2026-07-04T08:00:00.000Z',
      notifications: {
        email: ['ops@example.com'],
      },
      payload: {},
    };

    await service.notify({ ...baseAlert, tenantId: 'tenant-a' });
    await service.notify({ ...baseAlert, tenantId: 'tenant-b' });

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        tenantId: 'tenant-a',
        idempotencyKey: 'tenant-a:alerts:alert-1:email:ops@example.com',
      }),
      expect.any(Object),
    );
    expect(deliveryOutbox.enqueueAndSend).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        tenantId: 'tenant-b',
        idempotencyKey: 'tenant-b:alerts:alert-1:email:ops@example.com',
      }),
      expect.any(Object),
    );
  });

  it('persists the configured recipient label snapshot with the delivery job', async () => {
    const deliveryOutbox = {
      registerAdapter: jest.fn(),
      enqueueAndSend: jest.fn().mockResolvedValue({ status: 'queued' }),
    };
    const routing = {
      getSettings: jest.fn().mockResolvedValue({
        recipients: [
          {
            id: 'security-manager',
            label: 'Rahul, Security Manager',
            contact: 'ops@example.com',
            channel: 'email',
          },
        ],
      }),
    };
    const service = new NotificationService(
      configFrom({
        ALERTS_EMAIL_ENABLED: 'true',
        SMTP_HOST: 'smtp.example.com',
      }),
      deliveryOutbox as never,
      routing as never,
    );

    await service.notify(
      alertEvent({
        tenantId: 'tenant-a',
        notifications: { email: ['ops@example.com'] },
      }),
    );

    expect(deliveryOutbox.enqueueAndSend).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        recipientLabel: 'Rahul, Security Manager',
      }),
      expect.any(Object),
    );
  });

  it('fails closed in production instead of bypassing a missing durable outbox', async () => {
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const fetchMock = jest.fn();
    (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
    try {
      const service = new NotificationService(
        configFrom({
          ALERTS_WHATSAPP_PROVIDER: 'aisensy',
          AISENSY_API_CAMPAIGN_KEY: 'campaign-key',
          AISENSY_DRY_RUN: 'false',
        }),
      );

      await expect(service.notify(alertEvent())).resolves.toBeUndefined();

      expect(fetchMock).not.toHaveBeenCalled();
      expect(mockTwilioCreate).not.toHaveBeenCalled();
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }
  });

  it('emits tenant-safe delivery failure metric events for provider failures', async () => {
    mockTwilioCreate.mockRejectedValue(
      new Error('twilio token for +15550002222 failed'),
    );
    mockSendMail.mockRejectedValue(
      new Error('smtp password for ops@example.com failed'),
    );
    const service = new NotificationService({
      get: (key: string) =>
        ({
          ALERTS_TWILIO_ENABLED: 'true',
          TWILIO_ACCOUNT_SID: 'AC1234567890',
          TWILIO_AUTH_TOKEN: 'twilio-token',
          TWILIO_WHATSAPP_FROM: 'whatsapp:+15550001111',
          ALERTS_EMAIL_ENABLED: 'true',
          SMTP_HOST: 'smtp.example.com',
          SMTP_PORT: '587',
          SMTP_SECURE: 'false',
          SMTP_USER: 'smtp-user',
          SMTP_PASS: 'smtp-pass',
          SMTP_FROM: 'alerts@example.com',
        })[key],
    } as never) as unknown as {
      notify: NotificationService['notify'];
      logger: { log: jest.Mock; warn: jest.Mock; verbose: jest.Mock };
    };
    service.logger = {
      log: jest.fn(),
      warn: jest.fn(),
      verbose: jest.fn(),
    };

    await service.notify({
      id: 'alert-1',
      type: 'queue_threshold',
      severity: 'high',
      deviceId: 'cam-1',
      createdAt: new Date().toISOString(),
      notifications: {
        whatsapp: ['+15550002222'],
        email: ['ops@example.com'],
      },
      payload: {},
    } as never);

    const warnings = service.logger.warn.mock.calls.flat().join('\n');
    expect(warnings).toContain('notification_delivery_failures_total');
    expect(warnings).toContain('"channel":"whatsapp"');
    expect(warnings).toContain('"channel":"email"');
    expect(warnings).toContain('"correlationId":"alert-1"');
    expect(warnings).not.toContain('+15550002222');
    expect(warnings).not.toContain('ops@example.com');
    expect(warnings).not.toContain('twilio token');
    expect(warnings).not.toContain('smtp password');
  });

  it('does not enqueue channels outside explicit notifyOnSeverities policy', async () => {
    const service = new NotificationService({
      get: (key: string) =>
        ({
          ALERTS_EMAIL_ENABLED: 'true',
          SMTP_HOST: 'smtp.example.com',
          SMTP_FROM: 'alerts@example.com',
        })[key],
    } as never) as unknown as {
      notify: NotificationService['notify'];
      logger: { verbose: jest.Mock };
    };
    service.logger = { verbose: jest.fn() };

    await service.notify({
      id: 'alert-policy-1',
      type: 'intrusion',
      severity: 'medium',
      deviceId: 'cam-1',
      createdAt: new Date().toISOString(),
      notifications: {
        email: ['ops@example.com'],
        notifyOnSeverities: ['high', 'critical'],
      },
      payload: {},
    } as never);

    expect(mockSendMail).not.toHaveBeenCalled();
    expect(service.logger.verbose).toHaveBeenCalledWith(
      expect.stringContaining('skipped by explicit severity policy'),
    );
  });
});
