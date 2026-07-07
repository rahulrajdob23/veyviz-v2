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
import { NotificationService } from './notification.service';

describe('NotificationService provider secrets', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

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

  it('enqueues alert email delivery through the durable delivery outbox with tenant idempotency', async () => {
    const deliveryOutbox = {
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
});
