import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  buildDeliveryIdempotencyKey,
  DeliveryProviderError,
  type AlertEvent,
  type DeliveryMessagePayload,
  type DeliveryProviderAdapter,
} from '@veyviz/shared';
import twilio, { type Twilio } from 'twilio';
import nodemailer from 'nodemailer';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { createAlertI18n } from './i18n/alert-i18n';
import {
  sanitizeLogError,
  summarizeRecipient,
  summarizeRecipients,
  summarizeSnapshotUrl,
} from './observability/alerts-log-safety';
import { DeliveryOutboxService } from './services/delivery-outbox.service';
import {
  createNotificationDeliveryFailureMetric,
  notificationCorrelationId,
} from './observability/notification-observability';

type WhatsappConfig = {
  enabled: boolean;
  accountSid?: string;
  authToken?: string;
  from?: string;
};

type EmailConfig = {
  enabled: boolean;
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from?: string;
};

type AlertViewModel = ReturnType<NotificationService['createAlertViewModel']>;
type TenantScopedAlertEvent = AlertEvent & { tenantId?: string };

@Injectable()
export class NotificationService {
  private readonly logger = new Logger(NotificationService.name);
  private readonly twilioClient: Twilio | null;
  private readonly waConfig: WhatsappConfig;
  private readonly emailConfig: EmailConfig;
  private readonly mailer: nodemailer.Transporter | null;
  private readonly snapshotAllowedHosts: Set<string>;
  private readonly snapshotFetchTimeoutMs: number;
  private readonly snapshotFetchMaxBytes: number;

  constructor(
    private readonly config: ConfigService,
    @Optional()
    private readonly deliveryOutbox?: DeliveryOutboxService,
  ) {
    this.snapshotAllowedHosts = new Set(
      (this.config.get<string>('ALERT_SNAPSHOT_ALLOWED_HOSTS') ?? '')
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean),
    );
    this.snapshotFetchTimeoutMs = Math.max(
      1000,
      Number(
        this.config.get<string>('ALERT_SNAPSHOT_FETCH_TIMEOUT_MS') ?? '5000',
      ),
    );
    this.snapshotFetchMaxBytes = Math.max(
      32 * 1024,
      Number(
        this.config.get<string>('ALERT_SNAPSHOT_FETCH_MAX_BYTES') ??
          `${2 * 1024 * 1024}`,
      ),
    );

    this.waConfig = {
      enabled: /^true$/i.test(
        this.config.get<string>('ALERTS_TWILIO_ENABLED') ?? '',
      ),
      accountSid: this.config.get<string>('TWILIO_ACCOUNT_SID'),
      authToken: this.resolveConfigSecret(
        'TWILIO_AUTH_TOKEN',
        'TWILIO_AUTH_TOKEN_FILE',
      ),
      from: this.normalizeWhatsappNumber(
        this.config.get<string>('TWILIO_WHATSAPP_FROM') ??
          'whatsapp:+14155238886',
      ),
    };

    const waSid = this.waConfig.accountSid;
    const waToken = this.waConfig.authToken;
    const waSidValid = waSid && waSid.startsWith('AC');

    if (this.waConfig.enabled && waSidValid && waToken) {
      try {
        this.twilioClient = twilio(waSid, waToken) as unknown as Twilio;
        this.logger.log('Twilio WhatsApp client initialized');
      } catch (error) {
        this.twilioClient = null;
        this.logger.warn(
          `Twilio init failed; WhatsApp notifications disabled: ${(error as Error).message}`,
        );
      }
    } else {
      this.twilioClient = null;
      if (this.waConfig.enabled) {
        this.logger.warn(
          waSidValid
            ? 'ALERTS_TWILIO_ENABLED is true but TWILIO_ACCOUNT_SID or TWILIO_AUTH_TOKEN missing; WhatsApp notifications disabled'
            : 'ALERTS_TWILIO_ENABLED is true but TWILIO_ACCOUNT_SID must start with AC; WhatsApp notifications disabled',
        );
      }
    }

    this.emailConfig = {
      enabled: /^true$/i.test(
        this.config.get<string>('ALERTS_EMAIL_ENABLED') ?? '',
      ),
      host: this.config.get<string>('SMTP_HOST'),
      port: Number(this.config.get<string>('SMTP_PORT') ?? '587'),
      secure: /^true$/i.test(this.config.get<string>('SMTP_SECURE') ?? 'false'),
      user:
        this.config.get<string>('SMTP_USER') ??
        this.config.get<string>('SMTP_USERNAME'),
      pass: this.resolveConfigSecret(
        ['SMTP_PASS', 'SMTP_PASSWORD'],
        ['SMTP_PASS_FILE', 'SMTP_PASSWORD_FILE'],
      ),
      from:
        this.config.get<string>('SMTP_FROM') ??
        this.config.get<string>('ALERTS_EMAIL_FROM'),
    };

    if (
      this.emailConfig.enabled &&
      this.emailConfig.host &&
      this.emailConfig.user
    ) {
      this.mailer = nodemailer.createTransport({
        host: this.emailConfig.host,
        port: this.emailConfig.port,
        secure: this.emailConfig.secure,
        auth: {
          user: this.emailConfig.user,
          pass: this.emailConfig.pass,
        },
      });
      this.logger.log('SMTP mailer initialized for alert emails');
    } else {
      this.mailer = null;
      if (this.emailConfig.enabled) {
        this.logger.warn(
          'ALERTS_EMAIL_ENABLED is true but SMTP config incomplete; email notifications disabled',
        );
      }
    }
  }

  private resolveConfigSecret(
    valueKeys: string | string[],
    fileKeys: string | string[],
  ) {
    const directKeys = Array.isArray(valueKeys) ? valueKeys : [valueKeys];
    for (const key of directKeys) {
      const value = this.config.get<string>(key)?.trim();
      if (value) return value;
    }

    const pathKeys = Array.isArray(fileKeys) ? fileKeys : [fileKeys];
    for (const key of pathKeys) {
      const filePath = this.config.get<string>(key)?.trim();
      if (!filePath) continue;
      try {
        const value = readFileSync(filePath, 'utf8').trim();
        if (value) return value;
      } catch {
        this.logger.warn(`${key} points to an unreadable secret file`);
      }
    }
    return undefined;
  }

  async notify(alert: TenantScopedAlertEvent) {
    const tasks: Promise<unknown>[] = [];
    const view = this.createAlertViewModel(alert);

    const whatsappRecipients = alert.notifications?.whatsapp ?? [];
    if (
      (this.twilioClient || this.deliveryOutbox) &&
      whatsappRecipients.length > 0
    ) {
      this.logger.verbose(
        `WhatsApp alert queued ${summarizeRecipients('whatsapp', whatsappRecipients)} ${summarizeSnapshotUrl(alert.snapshotUrl)}`,
      );
      tasks.push(this.sendWhatsapp(alert, whatsappRecipients, view));
    }

    const emailRecipients = (alert.notifications?.email ?? []).filter((entry) =>
      this.looksLikeEmail(entry),
    );
    const invalidEmailRecipients =
      alert.notifications?.email?.filter(
        (entry) => !this.looksLikeEmail(entry),
      ) ?? [];
    if (invalidEmailRecipients.length > 0) {
      this.logger.warn(
        `Skipping invalid email recipients count=${invalidEmailRecipients.length}`,
      );
    }
    if ((this.mailer || this.deliveryOutbox) && emailRecipients.length > 0) {
      this.logger.verbose(
        `Email alert queued ${summarizeRecipients('email', emailRecipients)} ${summarizeSnapshotUrl(alert.snapshotUrl)}`,
      );
      tasks.push(this.sendEmail(alert, emailRecipients, view));
    }

    if (!tasks.length) {
      return;
    }

    await Promise.allSettled(tasks);
  }

  private async sendWhatsapp(
    alert: TenantScopedAlertEvent,
    recipients: string[],
    view: AlertViewModel,
  ) {
    const mediaUrl =
      alert.snapshotUrl && this.looksLikeUrl(alert.snapshotUrl)
        ? alert.snapshotUrl
        : undefined;
    const body = this.formatAlertText(view, 'whatsapp');
    const tenantId = this.getAlertTenantId(alert);
    const adapter = this.createWhatsappAdapter();

    const tasks = recipients.map(async (raw) => {
      const to = this.normalizeWhatsappNumber(raw);
      if (!to) {
        this.logger.warn(
          `Skipping WhatsApp recipient with invalid number ${summarizeRecipient('whatsapp', raw)}`,
        );
        return;
      }
      if (this.deliveryOutbox && tenantId) {
        await this.deliveryOutbox.enqueueAndSend(
          {
            tenantId,
            sourceDomain: 'alerts',
            sourceId: alert.id,
            recipient: to,
            channel: 'whatsapp',
            provider: 'twilio',
            idempotencyKey: buildDeliveryIdempotencyKey({
              tenantId,
              sourceDomain: 'alerts',
              sourceId: alert.id,
              channel: 'whatsapp',
              recipient: to,
            }),
            payload: {
              from: this.waConfig.from,
              to,
              body,
              mediaUrl: mediaUrl ? [mediaUrl] : undefined,
            },
          },
          adapter,
        );
        return;
      }
      if (!this.twilioClient || !this.waConfig.from) return;
      try {
        await this.twilioClient!.messages.create({
          from: this.waConfig.from!,
          to,
          body,
          mediaUrl: mediaUrl ? [mediaUrl] : undefined,
        });
        this.logger.log(
          `WhatsApp alert sent ${summarizeRecipient('whatsapp', to)}`,
        );
      } catch (error) {
        this.logger.warn(
          JSON.stringify(
            createNotificationDeliveryFailureMetric({
              channel: 'whatsapp',
              provider: 'twilio',
              recipient: to,
              error,
              correlationId: notificationCorrelationId(
                alert as unknown as Record<string, unknown>,
              ),
            }),
          ),
        );
        this.logger.warn(
          `WhatsApp send failed ${summarizeRecipient('whatsapp', to)} ${sanitizeLogError(error)}`,
        );
      }
    });

    await Promise.allSettled(tasks);
  }

  private async sendEmail(
    alert: TenantScopedAlertEvent,
    recipients: string[],
    view: AlertViewModel,
  ) {
    const snapshot = this.looksLikeUrl(alert.snapshotUrl)
      ? alert.snapshotUrl
      : undefined;
    const attachment = snapshot
      ? await this.fetchSnapshotAttachment(snapshot)
      : undefined;
    const hasAttachment = Boolean(attachment);
    const html = this.buildEmailHtml(view, hasAttachment);
    const text = this.buildEmailText(view, hasAttachment);
    const tenantId = this.getAlertTenantId(alert);
    const adapter = this.createEmailAdapter();

    const tasks = recipients.map(async (to) => {
      if (this.deliveryOutbox && tenantId) {
        await this.deliveryOutbox.enqueueAndSend(
          {
            tenantId,
            sourceDomain: 'alerts',
            sourceId: alert.id,
            recipient: to,
            channel: 'email',
            provider: 'smtp',
            idempotencyKey: buildDeliveryIdempotencyKey({
              tenantId,
              sourceDomain: 'alerts',
              sourceId: alert.id,
              channel: 'email',
              recipient: to,
            }),
            payload: {
              from: this.emailConfig.from,
              to,
              subject: view.subject,
              text,
              html,
              attachments: attachment
                ? [
                    {
                      filename: attachment.filename,
                      contentBase64: attachment.content.toString('base64'),
                      contentType: attachment.contentType,
                    },
                  ]
                : undefined,
            },
          },
          adapter,
        );
        return;
      }
      if (!this.mailer || !this.emailConfig.from) return;
      try {
        await this.mailer!.sendMail({
          from: this.emailConfig.from!,
          to,
          subject: view.subject,
          text,
          html,
          attachments: attachment ? [attachment] : undefined,
        });
        this.logger.log(`Email alert sent ${summarizeRecipient('email', to)}`);
      } catch (error) {
        this.logger.warn(
          JSON.stringify(
            createNotificationDeliveryFailureMetric({
              channel: 'email',
              provider: 'smtp',
              recipient: to,
              error,
              correlationId: notificationCorrelationId(
                alert as unknown as Record<string, unknown>,
              ),
            }),
          ),
        );
        this.logger.warn(
          `Email send failed ${summarizeRecipient('email', to)} ${sanitizeLogError(error)}`,
        );
      }
    });

    await Promise.allSettled(tasks);
  }

  private createWhatsappAdapter(): DeliveryProviderAdapter {
    return {
      channel: 'whatsapp',
      provider: 'twilio',
      send: async (payload) => {
        const message = payload as DeliveryMessagePayload;
        const to = message.to?.trim();
        if (!to) {
          throw new DeliveryProviderError('WhatsApp recipient missing', {
            retryable: false,
          });
        }
        if (!this.twilioClient || !this.waConfig.from) {
          throw new DeliveryProviderError(
            'Twilio WhatsApp provider unavailable',
            {
              retryable: false,
            },
          );
        }
        const result = await this.twilioClient.messages.create({
          from: message.from ?? this.waConfig.from,
          to,
          body: message.body,
          mediaUrl: message.mediaUrl,
        });
        return {
          providerMessageId: (result as { sid?: string })?.sid,
        };
      },
    };
  }

  private createEmailAdapter(): DeliveryProviderAdapter {
    return {
      channel: 'email',
      provider: 'smtp',
      send: async (payload) => {
        const message = payload as DeliveryMessagePayload;
        const to = message.to?.trim();
        if (!to) {
          throw new DeliveryProviderError('Email recipient missing', {
            retryable: false,
          });
        }
        if (!this.mailer || !this.emailConfig.from) {
          throw new DeliveryProviderError('SMTP alert provider unavailable', {
            retryable: false,
          });
        }
        const result = await this.mailer.sendMail({
          from: message.from ?? this.emailConfig.from,
          to,
          subject: message.subject,
          text: message.text,
          html: message.html,
          attachments: message.attachments?.map((attachment) => ({
            filename: attachment.filename,
            content: attachment.contentBase64
              ? Buffer.from(attachment.contentBase64, 'base64')
              : Buffer.alloc(0),
            contentType: attachment.contentType,
          })),
        });
        return {
          providerMessageId: this.providerMessageId(result),
        };
      },
    };
  }

  private providerMessageId(result: unknown) {
    if (!result || typeof result !== 'object') return undefined;
    const value = (result as { messageId?: unknown }).messageId;
    return typeof value === 'string' ? value : undefined;
  }

  private getAlertTenantId(alert: TenantScopedAlertEvent) {
    const tenantId = alert.tenantId?.trim();
    if (!tenantId && this.deliveryOutbox) {
      this.logger.warn(
        `Skipping durable alert delivery without tenant scope for alert ${alert.id}`,
      );
    }
    return tenantId;
  }

  private formatAlertText(view: AlertViewModel, channel: 'whatsapp' | 'email') {
    const {
      alert,
      cameraName,
      floorName,
      formattedTs,
      infoMessage,
      i18n,
      severityLabel,
      zoneName,
    } = view;

    const parts = [
      i18n.formatBodyLine(i18n.strings.alert, alert.type),
      i18n.formatBodyLine(i18n.strings.severity, severityLabel),
      alert.category
        ? i18n.formatBodyLine(i18n.strings.category, alert.category)
        : null,
      i18n.formatBodyLine(i18n.strings.camera, cameraName || alert.deviceId),
      zoneName ? i18n.formatBodyLine(i18n.strings.zone, zoneName) : null,
      floorName ? i18n.formatBodyLine(i18n.strings.floor, floorName) : null,
      formattedTs
        ? i18n.formatBodyLine(i18n.strings.dateTime, formattedTs)
        : null,
      infoMessage ? i18n.formatBodyLine(i18n.strings.info, infoMessage) : null,
    ]
      .filter(Boolean)
      .join('\n');

    if (channel === 'whatsapp') {
      return view.snapshotUrl
        ? `${parts}\n${i18n.formatMessage(i18n.strings.summarySnapshot, {
            url: view.snapshotUrl,
          })}`
        : parts;
    }
    return parts;
  }

  private buildEmailHtml(view: AlertViewModel, hasAttachment: boolean) {
    const {
      alert,
      cameraName,
      floorName,
      formattedTs,
      infoMessage,
      i18n,
      severityLabel,
      zoneName,
    } = view;

    return `
      <div style="font-family: Arial, sans-serif; color: #111;" dir="${i18n.direction}" lang="${i18n.locale}">
        <h3 style="margin:0 0 8px 0;">${i18n.formatMessage(
          i18n.strings.emailTitle,
          {
            type: alert.type,
            severity: severityLabel,
          },
        )}</h3>
        <p style="margin:0 0 6px 0;">${i18n.strings.category}: ${alert.category ?? i18n.strings.categoryNA}</p>
        <p style="margin:0 0 6px 0;">${i18n.strings.camera}: ${cameraName}</p>
        ${zoneName ? `<p style="margin:0 0 6px 0;">${i18n.strings.zone}: ${zoneName}</p>` : ''}
        ${floorName ? `<p style="margin:0 0 6px 0;">${i18n.strings.floor}: ${floorName}</p>` : ''}
        ${formattedTs ? `<p style="margin:0 0 6px 0;">${i18n.strings.dateTime}: ${formattedTs}</p>` : ''}
        ${infoMessage ? `<p>${i18n.strings.info}: ${infoMessage}</p>` : ''}
        ${hasAttachment ? `<p>${i18n.strings.snapshotAttached}</p>` : ''}
      </div>
    `;
  }

  private buildEmailText(view: AlertViewModel, hasAttachment: boolean) {
    const base = this.formatAlertText(view, 'email');
    return hasAttachment
      ? `${base}\n${view.i18n.strings.snapshotAttached}`
      : base;
  }

  private createAlertViewModel(alert: AlertEvent) {
    const i18n = createAlertI18n(alert);
    const timeZone = process.env.ALERTS_TIMEZONE || 'Asia/Kolkata';
    const cameraName =
      ((alert as Record<string, unknown>)?.cameraName as string | undefined) ??
      (alert.payload?.cameraName as string | undefined) ??
      alert.deviceId;
    const zoneName =
      ((alert as Record<string, unknown>)?.zoneName as string | undefined) ??
      (alert.payload?.zoneName as string | undefined);
    const floorName =
      ((alert as Record<string, unknown>)?.floorName as string | undefined) ??
      (alert.payload?.floorName as string | undefined);
    const infoMessage =
      (alert.payload?.message as string | undefined) ?? alert.message;
    const severityLabel = i18n.severityLabel(alert.severity);
    const snapshotUrl =
      alert.snapshotUrl && this.looksLikeUrl(alert.snapshotUrl)
        ? alert.snapshotUrl
        : undefined;
    const subject = cameraName
      ? i18n.formatMessage(i18n.strings.alertAt, {
          severity: severityLabel,
          type: alert.type,
          location: cameraName,
        })
      : i18n.formatMessage(i18n.strings.alertFallback, {
          severity: severityLabel,
          type: alert.type,
        });

    return {
      alert,
      i18n,
      timeZone,
      formattedTs: i18n.formatDateTime(alert.createdAt, timeZone),
      cameraName,
      zoneName,
      floorName,
      infoMessage,
      severityLabel,
      snapshotUrl,
      subject,
    };
  }

  private looksLikeUrl(value: string | undefined) {
    if (!value) return false;
    return /^https?:\/\//i.test(value);
  }

  private looksLikeEmail(value: string | undefined) {
    if (!value) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
  }

  private async fetchSnapshotAttachment(snapshotUrl: string) {
    try {
      await this.validateSnapshotUrl(snapshotUrl);
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(new Error('snapshot fetch timeout')),
        this.snapshotFetchTimeoutMs,
      );
      let response: Response;
      try {
        response = await fetch(snapshotUrl, { signal: controller.signal });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) {
        this.logger.warn(
          `Snapshot download failed status=${response.status} ${summarizeSnapshotUrl(snapshotUrl)}`,
        );
        return undefined;
      }
      const contentType = response.headers.get('content-type') ?? 'image/jpeg';
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length > this.snapshotFetchMaxBytes) {
        this.logger.warn(
          `Snapshot download exceeds maximum size bytes=${buffer.length} maxBytes=${this.snapshotFetchMaxBytes} ${summarizeSnapshotUrl(snapshotUrl)}`,
        );
        return undefined;
      }
      if (!buffer.length) return undefined;
      const ext = contentType.includes('png')
        ? 'png'
        : contentType.includes('webp')
          ? 'webp'
          : 'jpg';
      return {
        filename: `alert-snapshot.${ext}`,
        content: buffer,
        contentType,
      };
    } catch (error) {
      this.logger.warn(
        `Snapshot download failed ${summarizeSnapshotUrl(snapshotUrl)} ${sanitizeLogError(error)}`,
      );
      return undefined;
    }
  }

  private normalizeWhatsappNumber(value: string | undefined) {
    if (!value) return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith('whatsapp:')) return trimmed;
    if (/^\+?[1-9]\d{6,14}$/.test(trimmed)) {
      return `whatsapp:${trimmed.startsWith('+') ? trimmed : `+${trimmed}`}`;
    }
    return undefined;
  }

  private async validateSnapshotUrl(value: string) {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error('snapshot URL must use http/https');
    }
    if (url.username || url.password) {
      throw new Error('snapshot URL must not include userinfo');
    }
    const host = url.hostname.toLowerCase();
    if (
      this.snapshotAllowedHosts.size > 0 &&
      !this.snapshotAllowedHosts.has(host)
    ) {
      throw new Error(`snapshot host is not allowed: ${host}`);
    }
    if (this.isUnsafeHost(host)) {
      throw new Error(`snapshot host is not allowed: ${host}`);
    }

    try {
      const resolved = await lookup(host, { all: true });
      if (
        resolved.some((entry) =>
          this.isUnsafeHost((entry.address ?? '').toLowerCase()),
        )
      ) {
        throw new Error(`snapshot host resolves to a private address: ${host}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`snapshot URL host resolution failed: ${message}`);
    }
  }

  private isUnsafeHost(host: string): boolean {
    if (!host) return true;
    if (
      host === 'localhost' ||
      host === 'metadata.google.internal' ||
      host.endsWith('.internal')
    ) {
      return true;
    }
    if (!isIP(host)) {
      return false;
    }
    if (host === '::1' || host === '::') return true;
    if (
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:')
    ) {
      return true;
    }
    if (host.includes(':')) {
      return false;
    }

    const octets = host
      .split('.')
      .map((entry) => Number.parseInt(entry, 10))
      .filter((entry) => Number.isFinite(entry));
    if (octets.length !== 4) return true;

    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a >= 224) return true;
    return false;
  }
}
