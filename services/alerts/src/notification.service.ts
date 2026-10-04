import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  buildDeliveryIdempotencyKey,
  DeliveryProviderError,
  type DeliveryMessagePayload,
  type DeliveryProviderAdapter,
} from '@veyviz/shared/dist/domain/delivery-outbox';
import type { AlertEvent } from '@veyviz/shared/dist/schemas/alert';
import { type Twilio } from 'twilio';
import type nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { createAlertI18n } from './i18n/alert-i18n';
import {
  errorMessage,
  sanitizeLogError,
  summarizeRecipient,
  summarizeRecipients,
  summarizeSnapshotUrl,
} from './observability/alerts-log-safety';
import { DeliveryOutboxService } from './services/delivery-outbox.service';
import type { AlertDeliveryProviderAdapter } from './models/delivery-provider';
import { NotificationRoutingService } from './services/notification-routing.service';
import {
  createNotificationDeliveryFailureMetric,
  notificationCorrelationId,
} from './observability/notification-observability';

type WhatsappConfig = {
  provider: WhatsappProviderName;
  enabled: boolean;
  accountSid?: string;
  authToken?: string;
  from?: string;
};

type WhatsappProviderName = 'meta' | 'aisensy' | 'twilio' | 'disabled';

type MetaWhatsappPayload = {
  destination: string;
  eventType: string;
  cameraName: string;
  location: string;
  siteName: string;
  timestamp: string;
  snapshotUrl?: string;
};

const META_GRAPH_API_VERSION = 'v26.0';

type AisensyConfig = {
  apiBaseUrl: string;
  apiCampaignKey?: string;
  source: string;
  requestTimeoutMs: number;
  criticalAlertCampaign: string;
  highAlertCampaign: string;
  defaultAlertCampaign: string;
  snapshotAlertCampaign?: string;
  dryRun: boolean;
  sendMediaEnabled: boolean;
};

type AisensyPayload = {
  campaignName: string;
  destination: string;
  userName: string;
  source: string;
  templateParams: string[];
  tags: string[];
  attributes: Record<string, string>;
  media?: {
    url: string;
    filename: string;
  };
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
  private twilioClient: Twilio | null = null;
  private readonly waConfig: WhatsappConfig;
  private readonly aisensyConfig: AisensyConfig;
  private readonly emailConfig: EmailConfig;
  private readonly mailer: Transporter | null;
  private readonly snapshotAllowedHosts: Set<string>;
  private readonly snapshotFetchTimeoutMs: number;
  private readonly snapshotFetchMaxBytes: number;
  private readonly metaAttachImage: boolean;

  constructor(
    private readonly config: ConfigService,
    @Optional()
    private readonly deliveryOutbox?: DeliveryOutboxService,
    @Optional()
    private readonly notificationRouting?: NotificationRoutingService,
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
    this.metaAttachImage = !/^false$/i.test(
      this.config.get<string>('ATTACH_IMAGE') ?? 'true',
    );

    const twilioEnabled = /^true$/i.test(
      this.config.get<string>('ALERTS_TWILIO_ENABLED') ?? '',
    );
    const whatsappProvider = this.resolveWhatsappProvider(twilioEnabled);

    this.waConfig = {
      provider: whatsappProvider,
      enabled: whatsappProvider !== 'disabled',
      accountSid: this.config.get<string>('TWILIO_ACCOUNT_SID'),
      authToken: this.resolveConfigSecret(
        'TWILIO_AUTH_TOKEN',
        'TWILIO_AUTH_TOKEN_FILE',
      ),
      from: this.normalizeTwilioWhatsappNumber(
        this.config.get<string>('TWILIO_WHATSAPP_FROM') ??
          'whatsapp:+14155238886',
      ),
    };

    this.aisensyConfig = {
      apiBaseUrl:
        this.config.get<string>('AISENSY_API_BASE_URL')?.trim() ||
        'https://backend.aisensy.com/campaign/t1/api/v2',
      apiCampaignKey: this.resolveConfigSecret(
        'AISENSY_API_CAMPAIGN_KEY',
        'AISENSY_API_CAMPAIGN_KEY_FILE',
      ),
      source:
        this.config.get<string>('AISENSY_SOURCE')?.trim() || 'veyviz-alerts',
      requestTimeoutMs: Math.max(
        1000,
        Number(this.config.get<string>('AISENSY_REQUEST_TIMEOUT_MS') ?? '5000'),
      ),
      criticalAlertCampaign:
        this.config.get<string>('AISENSY_CRITICAL_ALERT_CAMPAIGN')?.trim() ||
        'veyviz_critical_alert_v1',
      highAlertCampaign:
        this.config.get<string>('AISENSY_HIGH_ALERT_CAMPAIGN')?.trim() ||
        'veyviz_critical_alert_v1',
      defaultAlertCampaign:
        this.config.get<string>('AISENSY_DEFAULT_ALERT_CAMPAIGN')?.trim() ||
        'veyviz_critical_alert_v1',
      snapshotAlertCampaign: this.config
        .get<string>('AISENSY_SNAPSHOT_ALERT_CAMPAIGN')
        ?.trim(),
      dryRun: !/^false$/i.test(
        this.config.get<string>('AISENSY_DRY_RUN') ?? 'true',
      ),
      sendMediaEnabled: /^true$/i.test(
        this.config.get<string>('AISENSY_SEND_MEDIA_ENABLED') ?? 'false',
      ),
    };

    if (this.waConfig.provider === 'twilio') this.getTwilioClient();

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
      // Loaded here rather than at the top of the file, same reason as Twilio
      // above: alert email is off in the committed production values, so every
      // alerts pod was paying ~70 ms and ~9 MB of resident memory at start to
      // load an SMTP client it never builds.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mailer = require('nodemailer') as typeof nodemailer;
      this.mailer = mailer.createTransport({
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

    if (this.deliveryOutbox) {
      this.deliveryOutbox.registerAdapter(this.createEmailAdapter());
      // Retained jobs keep their original provider after selection changes.
      this.deliveryOutbox.registerAdapter(this.createAisensyWhatsappAdapter());
      this.deliveryOutbox.registerAdapter(this.createTwilioWhatsappAdapter());
      this.deliveryOutbox.registerAdapter(this.createMetaWhatsappAdapter());
    }
  }

  private getTwilioClient() {
    if (this.twilioClient) return this.twilioClient;
    const waSid = this.waConfig.accountSid;
    const waToken = this.waConfig.authToken;
    const waSidValid = waSid && waSid.startsWith('AC');

    if (waSidValid && waToken) {
      try {
        // Loaded here rather than at the top of the file: the Twilio client
        // tree costs ~317 ms and ~21 MB of resident memory to require, and the
        // product default WhatsApp provider is AiSensy, so almost every alerts
        // pod was paying that on every start for a client it never builds.
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const twilio = require('twilio') as (
          sid: string,
          token: string,
        ) => Twilio;
        this.twilioClient = twilio(waSid, waToken) as unknown as Twilio;
        this.logger.log('Twilio WhatsApp client initialized');
      } catch (error) {
        this.twilioClient = null;
        this.logger.warn(
          `Twilio init failed; Twilio WhatsApp unavailable: ${errorMessage(error)}`,
        );
      }
    } else {
      this.twilioClient = null;
      this.logger.warn(
        waSidValid
          ? 'Twilio account SID or auth token missing; Twilio WhatsApp unavailable'
          : 'Twilio account SID must start with AC; Twilio WhatsApp unavailable',
      );
    }

    return this.twilioClient;
  }

  private assertWhatsappEnabled() {
    if (!this.waConfig.enabled) {
      throw new DeliveryProviderError('WhatsApp delivery disabled', {
        retryable: false,
      });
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

  private async resolveRecipientLabels(tenantId: string | undefined) {
    const labels = new Map<string, string>();
    if (!tenantId || !this.notificationRouting) return labels;
    try {
      const settings = await this.notificationRouting.getSettings(tenantId);
      for (const recipient of settings.recipients) {
        labels.set(
          this.recipientLabelKey(recipient.channel, recipient.contact),
          recipient.label,
        );
      }
    } catch {
      this.logger.warn(
        'Notification recipient labels are temporarily unavailable',
      );
    }
    return labels;
  }

  private recipientLabelKey(
    channel: 'email' | 'whatsapp',
    destination: string,
  ) {
    const normalized = destination
      .trim()
      .toLowerCase()
      .replace(/^whatsapp:/, '');
    return `${channel}:${normalized}`;
  }

  private resolveWhatsappProvider(
    twilioEnabled: boolean,
  ): WhatsappProviderName {
    const explicit = this.config
      .get<string>('ALERTS_WHATSAPP_PROVIDER')
      ?.trim()
      .toLowerCase();
    if (
      explicit === 'aisensy' ||
      explicit === 'twilio' ||
      explicit === 'meta' ||
      explicit === 'disabled'
    ) {
      return explicit;
    }
    if (explicit) {
      this.logger.warn(
        'ALERTS_WHATSAPP_PROVIDER has unsupported value; WhatsApp notifications disabled',
      );
      return 'disabled';
    }
    return twilioEnabled ? 'twilio' : 'disabled';
  }

  async notify(alert: TenantScopedAlertEvent) {
    const tasks: Promise<unknown>[] = [];
    const view = this.createAlertViewModel(alert);
    const notifyOnSeverities = alert.notifications?.notifyOnSeverities;
    if (notifyOnSeverities && !notifyOnSeverities.includes(alert.severity)) {
      this.logger.verbose(
        `Alert notification skipped by explicit severity policy severity=${alert.severity}`,
      );
      return;
    }

    const tenantId = this.getAlertTenantId(alert);
    const recipientLabels = await this.resolveRecipientLabels(tenantId);
    const whatsappRecipients = alert.notifications?.whatsapp ?? [];
    if (
      whatsappRecipients.length > 0 &&
      this.waConfig.provider !== 'disabled'
    ) {
      this.logger.verbose(
        `WhatsApp alert queued ${summarizeRecipients('whatsapp', whatsappRecipients)} ${summarizeSnapshotUrl(alert.snapshotUrl)}`,
      );
      tasks.push(
        this.sendWhatsapp(alert, whatsappRecipients, view, recipientLabels),
      );
    } else if (whatsappRecipients.length > 0) {
      this.logger.verbose(
        `WhatsApp alert skipped provider=disabled count=${whatsappRecipients.length}`,
      );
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
      tasks.push(this.sendEmail(alert, emailRecipients, view, recipientLabels));
    }

    if (!tasks.length) {
      return;
    }

    await this.settleAll(tasks, 'alert notification');
  }

  /**
   * `Promise.allSettled` where the rejections are not thrown away.
   *
   * Settling rather than racing is right — one dead recipient must not stop the
   * others — but the three call sites here then dropped every reason on the
   * floor. The per-recipient sends log their own failures, so what was being
   * lost is the failure that happens *around* them: a delivery job that cannot
   * be written to the durable outbox at all, or the production guard that
   * deliberately throws when the outbox is missing. Those left no line anywhere,
   * and `notify` returned normally, so the alert read as notified.
   *
   * Errors are reported by type only, as the rest of this file does: a provider
   * message can carry a recipient address or a credential.
   */
  private async settleAll(tasks: readonly Promise<unknown>[], stage: string) {
    const results = await Promise.allSettled(tasks);
    for (const result of results) {
      if (result.status !== 'rejected') continue;
      this.logger.error(
        `${stage} dispatch failed ${sanitizeLogError(result.reason)}`,
      );
    }
  }

  private async sendWhatsapp(
    alert: TenantScopedAlertEvent,
    recipients: string[],
    view: AlertViewModel,
    recipientLabels: Map<string, string>,
  ) {
    if (this.waConfig.provider === 'disabled') return;

    const body = this.formatAlertText(view, 'whatsapp');
    const tenantId = this.getAlertTenantId(alert);
    const activeWhatsappProvider = this.waConfig.provider;
    const adapter: AlertDeliveryProviderAdapter<Record<string, unknown>> =
      this.waConfig.provider === 'meta'
        ? (this.createMetaWhatsappAdapter() as AlertDeliveryProviderAdapter<
            Record<string, unknown>
          >)
        : this.waConfig.provider === 'aisensy'
          ? (this.createAisensyWhatsappAdapter(
              alert,
            ) as AlertDeliveryProviderAdapter<Record<string, unknown>>)
          : (this.createTwilioWhatsappAdapter() as AlertDeliveryProviderAdapter<
              Record<string, unknown>
            >);

    const tasks = recipients.map(async (raw) => {
      const stableRecipient =
        this.waConfig.provider === 'meta'
          ? this.normalizeAisensyDestination(raw)
          : this.normalizeTwilioWhatsappNumber(raw);
      if (!stableRecipient) {
        this.logger.warn(
          `Skipping WhatsApp recipient with invalid number ${summarizeRecipient('whatsapp', raw)}`,
        );
        return;
      }
      const payload =
        this.waConfig.provider === 'aisensy'
          ? this.buildAisensyPayload(alert, view, stableRecipient)
          : this.waConfig.provider === 'meta'
            ? this.buildMetaWhatsappPayload(alert, view, stableRecipient)
            : {
                from: this.waConfig.from,
                to: stableRecipient,
                body,
                mediaUrl:
                  alert.snapshotUrl && this.looksLikeUrl(alert.snapshotUrl)
                    ? [alert.snapshotUrl]
                    : undefined,
              };
      if (!payload) {
        return;
      }
      if (this.deliveryOutbox && tenantId) {
        await this.deliveryOutbox.enqueueAndSend(
          {
            tenantId,
            sourceDomain: 'alerts',
            sourceId: alert.id,
            recipient: stableRecipient,
            recipientLabel:
              recipientLabels.get(
                this.recipientLabelKey('whatsapp', stableRecipient),
              ) ?? 'WhatsApp recipient',
            channel: 'whatsapp',
            provider: activeWhatsappProvider,
            idempotencyKey: buildDeliveryIdempotencyKey({
              tenantId,
              sourceDomain: 'alerts',
              sourceId: alert.id,
              channel: 'whatsapp',
              recipient: stableRecipient,
            }),
            payload,
          },
          adapter,
        );
        return;
      }
      if (this.isProductionRuntime()) {
        this.logger.error(
          'WhatsApp delivery blocked: durable outbox or tenant context unavailable',
        );
        throw new DeliveryProviderError(
          'Durable alert delivery outbox unavailable',
          { retryable: true },
        );
      }
      const fallbackKey = this.fallbackDeliveryKey(
        tenantId,
        alert.id,
        'whatsapp',
        this.normalizeAisensyDestination(stableRecipient) ?? stableRecipient,
      );
      if (this.fallbackAlreadySent(fallbackKey)) {
        this.logger.log(
          `WhatsApp alert already delivered ${summarizeRecipient('whatsapp', stableRecipient)}; skipping replay`,
        );
        return;
      }
      try {
        const result = await adapter.send(payload);
        this.markFallbackSent(fallbackKey);
        this.logger.log(
          `WhatsApp alert sent provider=${this.waConfig.provider} ${summarizeRecipient('whatsapp', stableRecipient)}${result.providerMessageId ? ` providerMessageId=${result.providerMessageId}` : ''}`,
        );
      } catch (error) {
        this.logger.warn(
          JSON.stringify(
            createNotificationDeliveryFailureMetric({
              channel: 'whatsapp',
              provider: activeWhatsappProvider,
              recipient: stableRecipient,
              error,
              correlationId: notificationCorrelationId(
                alert as unknown as Record<string, unknown>,
              ),
            }),
          ),
        );
        this.logger.warn(
          `WhatsApp send failed provider=${this.waConfig.provider} ${summarizeRecipient('whatsapp', stableRecipient)} ${sanitizeLogError(error)}`,
        );
      }
    });

    await this.settleAll(tasks, `whatsapp/${activeWhatsappProvider}`);
  }

  private async sendEmail(
    alert: TenantScopedAlertEvent,
    recipients: string[],
    view: AlertViewModel,
    recipientLabels: Map<string, string>,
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
            recipientLabel:
              recipientLabels.get(this.recipientLabelKey('email', to)) ??
              'Email recipient',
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
      if (this.isProductionRuntime()) {
        this.logger.error(
          'Email delivery blocked: durable outbox or tenant context unavailable',
        );
        throw new DeliveryProviderError(
          'Durable alert delivery outbox unavailable',
          { retryable: true },
        );
      }
      if (!this.mailer || !this.emailConfig.from) return;
      const fallbackKey = this.fallbackDeliveryKey(
        tenantId,
        alert.id,
        'email',
        to,
      );
      if (this.fallbackAlreadySent(fallbackKey)) {
        this.logger.log(
          `Email alert already delivered ${summarizeRecipient('email', to)}; skipping replay`,
        );
        return;
      }
      try {
        await this.mailer.sendMail({
          from: this.emailConfig.from,
          to,
          subject: view.subject,
          text,
          html,
          attachments: attachment ? [attachment] : undefined,
        });
        this.markFallbackSent(fallbackKey);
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

    await this.settleAll(tasks, 'email/smtp');
  }

  private createTwilioWhatsappAdapter(): DeliveryProviderAdapter {
    return {
      channel: 'whatsapp',
      provider: 'twilio',
      send: async (payload) => {
        this.assertWhatsappEnabled();
        const message = payload as DeliveryMessagePayload;
        const to = message.to?.trim();
        if (!to) {
          throw new DeliveryProviderError('WhatsApp recipient missing', {
            retryable: false,
          });
        }
        const client = this.getTwilioClient();
        if (!client || !this.waConfig.from) {
          throw new DeliveryProviderError(
            'Twilio WhatsApp provider unavailable',
            {
              retryable: false,
            },
          );
        }
        let result;
        try {
          result = await client.messages.create({
            from: message.from ?? this.waConfig.from, to,
            body: message.body, mediaUrl: message.mediaUrl,
          });
        } catch (error) {
          const status = (error as { status?: unknown } | null)?.status;
          const rejected = typeof status === 'number' && status >= 400 && status <= 599;
          throw new DeliveryProviderError(`Twilio send failed ${sanitizeLogError(error)}`, {
            retryable: !rejected || status === 408 || status === 429 || status >= 500,
            acceptanceIndeterminate: !rejected,
          });
        }
        return {
          providerMessageId: (result as { sid?: string })?.sid,
        };
      },
    };
  }

  private createAisensyWhatsappAdapter(
    alert?: TenantScopedAlertEvent,
  ): DeliveryProviderAdapter<AisensyPayload> {
    return {
      channel: 'whatsapp',
      provider: 'aisensy',
      send: async (payload) => {
        this.assertWhatsappEnabled();
        if (!payload.destination?.trim()) {
          throw new DeliveryProviderError('AiSensy recipient missing', {
            retryable: false,
          });
        }
        if (!this.aisensyConfig.apiCampaignKey) {
          throw new DeliveryProviderError(
            'AiSensy API campaign key unavailable',
            { retryable: false },
          );
        }
        if (this.aisensyConfig.dryRun) {
          const alertId =
            alert?.id ||
            (typeof payload.attributes?.alertId === 'string'
              ? payload.attributes.alertId
              : 'unknown');
          this.logger.log(
            `WhatsApp alert dry-run provider=aisensy dryRun=true campaignName=${payload.campaignName} recipient=${summarizeRecipient('whatsapp', `+${payload.destination}`)} alertId=${alertId}`,
          );
          return {
            providerMessageId: undefined,
            submission: 'simulated' as const,
          };
        }

        const controller = new AbortController();
        const timeout = setTimeout(
          () => controller.abort(new Error('AiSensy request timeout')),
          this.aisensyConfig.requestTimeoutMs,
        );
        let response: Response | undefined;
        try {
          response = await fetch(this.aisensyConfig.apiBaseUrl, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              apiKey: this.aisensyConfig.apiCampaignKey,
              ...payload,
            }),
            signal: controller.signal,
          });
          const responseBody = await this.readProviderJson(response);
          if (!response.ok) {
            throw new DeliveryProviderError(
              `AiSensy request failed status=${response.status} ${this.safeProviderErrorSummary(responseBody)}`,
              { retryable: this.isRetryableAisensyStatus(response.status) },
            );
          }
          const providerMessageId = this.aisensyProviderMessageId(responseBody);
          if (!providerMessageId) throw new DeliveryProviderError('AiSensy success returned no receipt', {
            retryable: true, acceptanceIndeterminate: true,
          });
          return { providerMessageId };
        } catch (error) {
          if (error instanceof DeliveryProviderError) throw error;
          throw new DeliveryProviderError(
            `AiSensy request failed ${sanitizeLogError(error)}`,
            { retryable: true, acceptanceIndeterminate: !response || response.ok },
          );
        } finally {
          clearTimeout(timeout);
        }

      },
    };
  }

  private createMetaWhatsappAdapter(): AlertDeliveryProviderAdapter<MetaWhatsappPayload> {
    return {
      channel: 'whatsapp',
      provider: 'meta',
      send: async (payload) => {
        this.assertWhatsappEnabled();
        if (!this.metaAttachImage) {
          throw new DeliveryProviderError(
            'ATTACH_IMAGE=false is incompatible with the approved image-header WhatsApp template',
            { retryable: false },
          );
        }
        const token = this.resolveConfigSecret(
          'META_WHATSAPP_TOKEN',
          'META_WHATSAPP_TOKEN_FILE',
        );
        const phoneNumberId = this.resolveConfigSecret(
          'META_PHONE_NUMBER_ID',
          'META_PHONE_NUMBER_ID_FILE',
        );
        if (!token || !phoneNumberId || !/^\d+$/.test(phoneNumberId)) {
          throw new DeliveryProviderError(
            'Meta WhatsApp credentials are unavailable or invalid',
            { retryable: false },
          );
        }
        if (!payload.destination || !/^\d{7,15}$/.test(payload.destination)) {
          throw new DeliveryProviderError(
            'Meta WhatsApp recipient is invalid',
            {
              retryable: false,
            },
          );
        }
        if (!payload.snapshotUrl || !this.looksLikeUrl(payload.snapshotUrl)) {
          throw new DeliveryProviderError(
            'Meta WhatsApp delivery requires the alert snapshot image',
            { retryable: false },
          );
        }
        const snapshot = await this.fetchSnapshotAttachment(
          payload.snapshotUrl,
          { jpegOnly: true, maxBytes: 5 * 1024 * 1024, rejectRedirects: true },
        );
        if (
          !snapshot ||
          snapshot.contentType.split(';', 1)[0]?.trim().toLowerCase() !==
            'image/jpeg' ||
          snapshot.content.length < 3 ||
          snapshot.content[0] !== 0xff ||
          snapshot.content[1] !== 0xd8 ||
          snapshot.content[2] !== 0xff ||
          snapshot.content.length > 5 * 1024 * 1024
        ) {
          throw new DeliveryProviderError(
            'Meta WhatsApp requires an available JPEG snapshot within the 5 MB limit',
            { retryable: true },
          );
        }

        const form = new FormData();
        form.set('messaging_product', 'whatsapp');
        form.set('type', 'image/jpeg');
        form.set(
          'file',
          new Blob([snapshot.content], { type: 'image/jpeg' }),
          'alert-snapshot.jpg',
        );
        const uploaded = await this.postMetaWhatsapp(
          phoneNumberId,
          token,
          'media',
          form,
        );
        const mediaId = uploaded.id;
        if (typeof mediaId !== 'string' || !mediaId.trim()) {
          throw new DeliveryProviderError(
            'Meta WhatsApp media upload returned no media ID',
            { retryable: false },
          );
        }

        const sent = await this.postMetaWhatsapp(
          phoneNumberId,
          token,
          'messages',
          {
            messaging_product: 'whatsapp',
            to: payload.destination,
            type: 'template',
            template: {
              name: 'veyviz_critical_alert_v2',
              language: { code: 'en' },
              components: [
                {
                  type: 'header',
                  parameters: [
                    { type: 'image', image: { id: mediaId.trim() } },
                  ],
                },
                {
                  type: 'body',
                  parameters: [
                    { type: 'text', text: payload.eventType },
                    { type: 'text', text: payload.cameraName },
                    { type: 'text', text: payload.location },
                    { type: 'text', text: payload.siteName },
                    { type: 'text', text: payload.timestamp },
                  ],
                },
              ],
            },
          },
        );
        const messages = Array.isArray(sent.messages) ? sent.messages : [];
        const messageId = (messages[0] as { id?: unknown } | undefined)?.id;
        if (typeof messageId !== 'string' || !messageId.trim()) {
          throw new DeliveryProviderError('Meta WhatsApp success returned no message ID', {
            retryable: true, acceptanceIndeterminate: true,
          });
        }
        return {
          providerMessageId:
            typeof messageId === 'string' ? messageId : undefined,
        };
      },
    };
  }

  private async postMetaWhatsapp(
    phoneNumberId: string,
    token: string,
    endpoint: 'media' | 'messages',
    body: FormData | Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const isMultipart = body instanceof FormData;
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(new Error('Meta WhatsApp request timeout')),
      Math.max(
        1000,
        Number(
          this.config.get<string>('META_WHATSAPP_REQUEST_TIMEOUT_MS') ??
            '10000',
        ),
      ),
    );
    let response: Response | undefined;
    let responseBody: Record<string, unknown> = {};
    try {
      response = await fetch(
        `https://graph.facebook.com/${META_GRAPH_API_VERSION}/${phoneNumberId}/${endpoint}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            ...(isMultipart ? {} : { 'Content-Type': 'application/json' }),
          },
          body: isMultipart ? body : JSON.stringify(body),
          signal: controller.signal,
        },
      );
      try {
        const parsed: unknown = await response.json();
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          responseBody = parsed as Record<string, unknown>;
        }
      } catch (error) {
        if (response.ok) throw error;
      }
    } catch {
      throw new DeliveryProviderError(
        `Meta WhatsApp ${endpoint} request timed out or failed`,
        { retryable: true, acceptanceIndeterminate: endpoint === 'messages' && (!response || response.ok) },
      );
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      const providerError = responseBody.error as
        | { code?: unknown }
        | undefined;
      const code =
        typeof providerError?.code === 'number'
          ? ` code=${providerError.code}`
          : '';
      throw new DeliveryProviderError(
        `Meta WhatsApp ${endpoint} failed status=${response.status}${code}`,
        {
          retryable:
            response.status === 408 ||
            response.status === 429 ||
            response.status >= 500,
        },
      );
    }
    return responseBody;
  }

  private buildAisensyPayload(
    alert: TenantScopedAlertEvent,
    view: AlertViewModel,
    stableRecipient: string,
  ): AisensyPayload | undefined {
    const destination = this.normalizeAisensyDestination(stableRecipient);
    if (!destination) {
      return undefined;
    }
    const campaignName = this.selectAisensyCampaign(alert, view);
    if (!campaignName) {
      this.logger.warn(
        `Skipping AiSensy WhatsApp alert because campaign is not configured alertId=${alert.id}`,
      );
      return undefined;
    }
    const media = this.aisensyMediaPayload(alert, campaignName);
    const tenantId = this.getAlertTenantId(alert) ?? '';
    const severity = String(alert.severity ?? 'unknown');
    const category = String(alert.category ?? 'uncategorized');
    return {
      campaignName,
      destination,
      userName: this.safeAisensyString(
        (
          (alert as Record<string, unknown>)?.user as
            | { name?: unknown }
            | undefined
        )?.name,
        alert.payload?.userName,
        'Veyviz User',
      ),
      source: this.aisensyConfig.source,
      templateParams: [
        this.safeAisensyString(
          (
            (alert as Record<string, unknown>)?.tenant as
              | { name?: unknown }
              | undefined
          )?.name,
          alert.payload?.tenantName,
          alert.payload?.siteName,
          'Veyviz site',
        ),
        this.safeAisensyString(alert.type, 'Alert'),
        this.safeAisensyString(
          view.cameraName,
          alert.payload?.cameraName,
          alert.deviceId,
          'Camera',
        ),
        this.safeAisensyString(
          view.zoneName,
          view.floorName,
          alert.payload?.siteName,
          'Not specified',
        ),
        this.safeAisensyString(
          view.formattedTs,
          alert.createdAt,
          new Date().toISOString(),
        ),
      ],
      tags: ['Veyviz', 'alerts', severity, category],
      attributes: {
        tenantId,
        alertId: alert.id,
        provider: 'aisensy',
        severity,
        category,
      },
      ...(media ? { media } : {}),
    };
  }

  private buildMetaWhatsappPayload(
    alert: TenantScopedAlertEvent,
    view: AlertViewModel,
    destination: string,
  ): MetaWhatsappPayload {
    const tenantName = (
      (alert as Record<string, unknown>).tenant as
        | { name?: unknown }
        | undefined
    )?.name;
    const eventType =
      typeof alert.type === 'string'
        ? alert.type.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
        : undefined;
    return {
      destination,
      eventType: this.safeAisensyString(eventType, alert.message, 'Alert'),
      cameraName: this.safeAisensyString(
        view.cameraName,
        alert.payload?.cameraName,
        alert.deviceId,
        'Camera',
      ),
      location: this.safeAisensyString(
        view.zoneName,
        view.floorName,
        alert.payload?.location,
        alert.payload?.siteName,
        'Not specified',
      ),
      siteName: this.safeAisensyString(
        alert.payload?.siteName,
        alert.payload?.tenantName,
        tenantName,
        'Veyviz site',
      ),
      timestamp: this.safeAisensyString(
        view.formattedTs,
        alert.createdAt,
        new Date().toISOString(),
      ),
      snapshotUrl: view.snapshotUrl,
    };
  }

  private selectAisensyCampaign(
    alert: TenantScopedAlertEvent,
    view: AlertViewModel,
  ) {
    if (
      this.aisensyConfig.sendMediaEnabled &&
      view.snapshotUrl &&
      this.aisensyConfig.snapshotAlertCampaign
    ) {
      return this.aisensyConfig.snapshotAlertCampaign;
    }
    const severity = String(alert.severity ?? '').toLowerCase();
    if (severity === 'critical')
      return this.aisensyConfig.criticalAlertCampaign;
    if (severity === 'high') return this.aisensyConfig.highAlertCampaign;
    return this.aisensyConfig.defaultAlertCampaign;
  }

  private aisensyMediaPayload(
    alert: TenantScopedAlertEvent,
    campaignName: string,
  ): AisensyPayload['media'] | undefined {
    if (!this.aisensyConfig.sendMediaEnabled) return undefined;
    if (!this.aisensyConfig.snapshotAlertCampaign) return undefined;
    if (campaignName !== this.aisensyConfig.snapshotAlertCampaign)
      return undefined;
    if (!alert.snapshotUrl || !this.looksLikeUrl(alert.snapshotUrl)) {
      return undefined;
    }
    if (!this.isSafeAisensyMediaUrl(alert.snapshotUrl)) {
      this.logger.warn(
        `Skipping AiSensy media for unsafe snapshot URL ${summarizeSnapshotUrl(alert.snapshotUrl)}`,
      );
      return undefined;
    }
    return {
      url: alert.snapshotUrl,
      filename: 'veyviz-alert-snapshot.jpg',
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
        let result;
        try {
          result = await this.mailer.sendMail({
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
        } catch (error) {
          const smtp = error as { responseCode?: unknown; code?: unknown } | null;
          const responseCode = smtp?.responseCode;
          const rejected = typeof responseCode === 'number' && responseCode >= 400 && responseCode <= 599;
          // Nodemailer labels socket timeouts CONN even after DATA; command alone cannot prove nonacceptance.
          const preSend = smtp?.code === 'EAUTH' || smtp?.code === 'EENVELOPE';
          throw new DeliveryProviderError(`SMTP send failed ${sanitizeLogError(error)}`, {
            retryable: rejected ? responseCode < 500 : !preSend,
            acceptanceIndeterminate: !rejected && !preSend,
          });
        }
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

  private isProductionRuntime() {
    return (process.env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  }

  /**
   * Outside production a missing durable outbox falls through to the raw
   * provider, which dedupes nothing - so every re-drive of the same alert was
   * another real message to the same person. Remember what actually went out
   * and refuse to send it twice.
   *
   * ponytail: in-process, bounded FIFO. Two concurrent sends of the same key
   * can still both pass; durable cross-process dedupe is the outbox's job and
   * that is exactly the path taken when an outbox exists.
   */
  private readonly fallbackSentKeys = new Set<string>();

  private fallbackAlreadySent(key: string) {
    return this.fallbackSentKeys.has(key);
  }

  private markFallbackSent(key: string) {
    if (this.fallbackSentKeys.size >= 5000) {
      const oldest = this.fallbackSentKeys.values().next().value;
      if (oldest !== undefined) this.fallbackSentKeys.delete(oldest);
    }
    this.fallbackSentKeys.add(key);
  }

  private fallbackDeliveryKey(
    tenantId: string | undefined,
    alertId: string,
    channel: 'whatsapp' | 'email',
    recipient: string,
  ) {
    return buildDeliveryIdempotencyKey({
      tenantId: tenantId ?? 'no-tenant',
      sourceDomain: 'alerts',
      sourceId: alertId,
      channel,
      recipient,
    });
  }

  private aisensyProviderMessageId(result: unknown) {
    if (!result || typeof result !== 'object') return undefined;
    const record = result as Record<string, unknown>;
    for (const key of ['messageId', 'id', 'requestId', 'campaignId']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number') return String(value);
    }
    return undefined;
  }

  private async readProviderJson(response: Response) {
    try {
      return await response.json();
    } catch {
      if (response.ok) throw new Error('AiSensy success response was unreadable');
      try {
        const text = await response.text();
        return text ? { message: text } : {};
      } catch {
        return {};
      }
    }
  }

  private safeProviderErrorSummary(value: unknown) {
    if (!value || typeof value !== 'object') return '';
    const record = value as Record<string, unknown>;
    const apiCampaignKey = this.aisensyConfig.apiCampaignKey;
    const parts = ['message', 'error', 'status', 'code']
      .map((key) => record[key])
      .filter((entry) => typeof entry === 'string' || typeof entry === 'number')
      .map((entry) => {
        let text = String(entry);
        if (apiCampaignKey) {
          text = text.split(apiCampaignKey).join('[redacted-secret]');
        }
        return text
          .replace(/\+?\d[\d\s().-]{6,}\d/g, '[redacted-phone]')
          .replace(/xsmtpsib-[A-Za-z0-9_-]+/g, '[redacted-secret]')
          .replace(
            /apiKey["'=:\s]+[A-Za-z0-9._-]+/gi,
            'apiKey=[redacted-secret]',
          )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 160);
      })
      .filter(Boolean);
    return parts.length ? `provider=${parts.join(';')}` : '';
  }

  private isRetryableAisensyStatus(status: number) {
    if ([400, 401, 403, 404].includes(status)) return false;
    return (
      status === 408 ||
      status === 409 ||
      status === 425 ||
      status === 429 ||
      status >= 500
    );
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

  private async fetchSnapshotAttachment(
    snapshotUrl: string,
    options: {
      jpegOnly?: boolean;
      maxBytes?: number;
      rejectRedirects?: boolean;
    } = {},
  ) {
    try {
      await this.validateSnapshotUrl(snapshotUrl);
      const maxBytes = options.maxBytes ?? this.snapshotFetchMaxBytes;
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(new Error('snapshot fetch timeout')),
        this.snapshotFetchTimeoutMs,
      );
      let response: Response;
      try {
        response = await fetch(snapshotUrl, {
          signal: controller.signal,
          redirect: options.rejectRedirects ? 'error' : 'follow',
        });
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
      const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase();
      const advertisedLength = Number(response.headers.get('content-length'));
      if (Number.isFinite(advertisedLength) && advertisedLength > maxBytes) {
        this.logger.warn(
          `Snapshot download exceeds maximum size bytes=${advertisedLength} maxBytes=${maxBytes} ${summarizeSnapshotUrl(snapshotUrl)}`,
        );
        return undefined;
      }
      if (options.jpegOnly && mediaType !== 'image/jpeg') {
        this.logger.warn(
          `Snapshot download is not JPEG ${summarizeSnapshotUrl(snapshotUrl)}`,
        );
        return undefined;
      }
      const arrayBuffer = await response.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (buffer.length > maxBytes) {
        this.logger.warn(
          `Snapshot download exceeds maximum size bytes=${buffer.length} maxBytes=${maxBytes} ${summarizeSnapshotUrl(snapshotUrl)}`,
        );
        return undefined;
      }
      if (!buffer.length) return undefined;
      if (mediaType === 'image/jpeg' &&
        (buffer.length < 3 || buffer[0] !== 0xff ||
          buffer[1] !== 0xd8 || buffer[2] !== 0xff)) {
        this.logger.warn(
          `Snapshot download is not JPEG ${summarizeSnapshotUrl(snapshotUrl)}`,
        );
        return undefined;
      }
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

  private normalizeWhatsappE164(value: string | undefined) {
    if (!value) return undefined;
    const trimmed = value.trim().replace(/^whatsapp:/i, '');
    if (!trimmed) return undefined;
    if (/^\+?[1-9]\d{6,14}$/.test(trimmed)) {
      return trimmed.startsWith('+') ? trimmed : `+${trimmed}`;
    }
    return undefined;
  }

  private normalizeTwilioWhatsappNumber(value: string | undefined) {
    const e164 = this.normalizeWhatsappE164(value);
    return e164 ? `whatsapp:${e164}` : undefined;
  }

  private normalizeAisensyDestination(value: string | undefined) {
    const e164 = this.normalizeWhatsappE164(value);
    return e164 ? e164.replace(/^\+/, '') : undefined;
  }

  private safeAisensyString(...values: unknown[]) {
    for (const value of values) {
      if (typeof value !== 'string') continue;
      const normalized = value.replace(/\s+/g, ' ').trim();
      if (normalized) return normalized.slice(0, 160);
    }
    return 'Not specified';
  }

  private isSafeAisensyMediaUrl(value: string) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol)) return false;
      if (url.username || url.password) return false;
      return !this.isUnsafeHost(url.hostname.toLowerCase());
    } catch {
      return false;
    }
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
