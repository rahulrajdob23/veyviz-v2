import {hashDeliveryRecipient} from '@veyviz/shared/dist/domain/delivery-outbox-hash';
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
import {alertEventSchema,type AlertEvent} from '@veyviz/shared/dist/schemas/alert';
import { normalizeRecipientContact } from '@veyviz/shared/dist/domain/notification-recipient';
import {
  displayResourceName, isTestReplay, operatorTerm, resolveAlertDisplayLabel,
  unavailableLabel, withTestReplay, type OperatorLocale,
} from '@veyviz/shared/dist/domain/operator-presentation';
import { type Twilio } from 'twilio';
import type nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import type { TicketEscalationSmtpEvidence } from './services/ticket-escalation-native';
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
import { AlertMediaUploadGrantService } from './uploads/alert-media-upload-grant.service';
import {policyNotificationText} from './notification-decisions/policy-notification-renderer';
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
  useOfflineGraphic?: true;
  eventType: string;
  cameraName: string;
  location: string;
  siteName: string;
  timestamp: string;
  snapshotUrl?: string;
  ownerMedia?: NotificationMediaIdentity;
  presentation?: DeliveryPresentation;
};

type TemplateParameter = 'eventType' | 'cameraName' | 'location' | 'siteName' | 'timestamp' | 'alertUrl';
type DeliveryPresentation = {
  version: 'operator.v1';
  locale: OperatorLocale;
  resolvedAt: string;
  testReplay: boolean;
  typeLabel: string;
  cameraName: string;
  location: string;
  siteName: string;
  alertUrl?: string;
  ruleName?: string;
  drawingAreaName?: string;
  zoneName?: string;
  floorName?: string;
  template?: { name: string; version: string; language: string; parameters: string[]; urlButtonIndex?: string; urlButtonSuffix?: string; urlButtonUrl?: string };
  unavailableReason?: string;
};

const META_GRAPH_API_VERSION = 'v26.0';
const META_JPEG_MAX_BYTES = 5 * 1024 * 1024;

function isWhatsappJpeg(content: Buffer): boolean {
  return content.length >= 3 && content.length <= META_JPEG_MAX_BYTES &&
    content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff;
}

const META_DEFAULT_TEMPLATE = {
  approved: true, name: 'veyviz_alerts_v3', version: 'v3', language: 'en_US',
  bodyParameters: ['eventType', 'cameraName', 'location', 'siteName', 'timestamp'],
  urlButtonIndex: '0', urlButtonUrl: 'https://staging.veyviz.com/en/alerts',
};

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
  presentation?: DeliveryPresentation;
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
type NotificationMediaIdentity = { version: 1; tenantId: string; alertId: string; cameraId: string };
type OwnerEmailPayload = DeliveryMessagePayload & { ownerMedia?: NotificationMediaIdentity };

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
    @Optional()
    private readonly mediaUploads?: AlertMediaUploadGrantService,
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
    const labels = new Map<string, { label: string; locale?: OperatorLocale }>();
    if (!tenantId || !this.notificationRouting) return labels;
    try {
      const settings = await this.notificationRouting.getSettings(tenantId);
      for (const recipient of settings.recipients) {
        labels.set(
          this.recipientLabelKey(recipient.channel, recipient.contact),
          { label: recipient.label, locale: recipient.locale },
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
    const normalized = normalizeRecipientContact(channel, destination);
    return `${channel}:${channel === 'whatsapp' ? normalized.replace(/^\+/, '') : normalized}`;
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

  /** Server-owned legacy selection; null means the selected channel cannot be proven in this slice. */
  legacyDurablePlan(alert:{severity:string;notifications?:{email?:string[];whatsapp?:string[];notifyOnSeverities?:string[]}}){
    const selected=alert.notifications;if(!selected)return [];
    if((selected.email!==undefined&&!Array.isArray(selected.email))||(selected.whatsapp!==undefined&&!Array.isArray(selected.whatsapp))||
      (selected.notifyOnSeverities!==undefined&&(!Array.isArray(selected.notifyOnSeverities)||selected.notifyOnSeverities.some(value=>!['low','medium','high','critical'].includes(value))))||
      (selected.email?.length??0)>100||(selected.whatsapp?.length??0)>100)return null;
    if(selected.notifyOnSeverities&&!selected.notifyOnSeverities.includes(alert.severity))return [];
    const result:Array<{channel:'email'|'whatsapp';provider:'smtp'|'twilio';recipientHash:string}>=[];
    for(const contact of selected.email??[]){if(typeof contact!=='string')return null;if(!this.looksLikeEmail(contact))continue;
      if(!this.deliveryOutbox)return null;result.push({channel:'email',provider:'smtp',recipientHash:hashDeliveryRecipient(contact)});}
    for(const contact of selected.whatsapp??[]){if(typeof contact!=='string')return null;
      if(this.waConfig.provider==='disabled')continue;
      if(this.waConfig.provider!=='twilio'||!this.deliveryOutbox)return null;
      const destination=this.normalizeTwilioWhatsappNumber(contact);if(!destination)continue;
      result.push({channel:'whatsapp',provider:'twilio',recipientHash:hashDeliveryRecipient(destination.replace(/^whatsapp:/i,'').replace(/^\+/,''))});
    }
    const unique=new Map(result.map(item=>[`${item.channel}:${item.recipientHash}`,item]));return [...unique.values()];
  }

  /** Reuse the existing operator email rendering for an owner-projected source. No admission or send occurs here. */
  buildI4SourceEmail(raw:unknown,to:string,locale?:OperatorLocale){
    const parsed=alertEventSchema.safeParse(raw);
    if(!this.mailer||!parsed.success||isTestReplay(parsed.data)||!this.looksLikeEmail(to))throw new DeliveryProviderError('Notification source view unavailable',{retryable:false});
    const view=this.createAlertViewModel(parsed.data,locale);
    return {from:this.emailConfig.from,to,subject:view.subject,text:this.buildEmailText(view,false),
      html:this.buildEmailHtml(view,false),presentation:this.deliveryPresentation(view),ownerMedia:this.notificationMediaIdentity(raw)};
  }

  /** Twilio's existing text format carries the exact reference and link; other templates need a verified reference slot. */
  buildI4SourceWhatsapp(raw:unknown,to:string,locale?:OperatorLocale){
    const parsed=alertEventSchema.safeParse(raw),destination=this.normalizeTwilioWhatsappNumber(to);
    if(!this.waConfig.enabled||!this.waConfig.accountSid||!this.waConfig.authToken||!this.waConfig.from||!parsed.success||isTestReplay(parsed.data)||!destination||this.waConfig.provider!=='twilio')
      throw new DeliveryProviderError('Approved notification reference format unavailable',{retryable:false});
    const view=this.createAlertViewModel(parsed.data,locale);
    return {provider:'twilio' as const,recipient:destination,payload:{from:this.waConfig.from,to:destination,
      body:this.formatAlertText(view,'whatsapp'),presentation:this.deliveryPresentation(view)}};
  }

  buildI4PolicyEmail(raw:unknown,to:string,locale?:OperatorLocale){
    if(!this.mailer||!this.looksLikeEmail(to))throw new DeliveryProviderError('Notification recipient unavailable',{retryable:false});
    const view=policyNotificationText(raw,locale);
    return {from:this.emailConfig.from,to,subject:view.subject,text:view.text,html:`<p>${this.escapeHtml(view.text).replace(/\n/g,'<br>')}</p>`};
  }
  buildI4PolicyWhatsapp(raw:unknown,to:string,locale?:OperatorLocale){
    const destination=this.normalizeTwilioWhatsappNumber(to);
    if(!this.waConfig.enabled||!this.waConfig.accountSid||!this.waConfig.authToken||!this.waConfig.from||!destination||this.waConfig.provider!=='twilio')
      throw new DeliveryProviderError('Approved notification reference format unavailable',{retryable:false});
    return {provider:'twilio' as const,recipient:destination,payload:{from:this.waConfig.from,to:destination,body:policyNotificationText(raw,locale).text}};
  }
  async notify(alert: TenantScopedAlertEvent) {
    const tasks: Promise<unknown>[] = [];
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
        this.sendWhatsapp(alert, whatsappRecipients, recipientLabels),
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
      tasks.push(this.sendEmail(alert, emailRecipients, recipientLabels));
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
    recipientLabels: Map<string, { label: string; locale?: OperatorLocale }>,
  ) {
    if (this.waConfig.provider === 'disabled') return;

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
      const recipient = recipientLabels.get(this.recipientLabelKey('whatsapp', stableRecipient));
      const recipientView = this.createAlertViewModel(alert, recipient?.locale);
      const body = this.formatAlertText(recipientView, 'whatsapp');
      const payload =
        this.waConfig.provider === 'aisensy'
          ? this.buildAisensyPayload(alert, recipientView, stableRecipient)
          : this.waConfig.provider === 'meta'
            ? this.buildMetaWhatsappPayload(alert, recipientView, stableRecipient)
            : {
                from: this.waConfig.from,
                to: stableRecipient,
                body,
                presentation: this.deliveryPresentation(recipientView),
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
              )?.label ?? 'WhatsApp recipient',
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
    recipientLabels: Map<string, { label: string; locale?: OperatorLocale }>,
  ) {
    const snapshot = this.looksLikeUrl(alert.snapshotUrl)
      ? alert.snapshotUrl
      : undefined;
    const attachment = snapshot
      ? await this.fetchSnapshotAttachment(snapshot)
      : undefined;
    const hasAttachment = Boolean(attachment);
    const tenantId = this.getAlertTenantId(alert);
    const adapter = this.createEmailAdapter();

    const tasks = recipients.map(async (to) => {
      const recipient = recipientLabels.get(this.recipientLabelKey('email', to));
      const recipientView = this.createAlertViewModel(alert, recipient?.locale);
      const html = this.buildEmailHtml(recipientView, hasAttachment);
      const text = this.buildEmailText(recipientView, hasAttachment);
      if (this.deliveryOutbox && tenantId) {
        await this.deliveryOutbox.enqueueAndSend(
          {
            tenantId,
            sourceDomain: 'alerts',
            sourceId: alert.id,
            recipient: to,
            recipientLabel:
              recipientLabels.get(this.recipientLabelKey('email', to))?.label ??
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
              subject: recipientView.subject,
              text,
              html,
              presentation: this.deliveryPresentation(recipientView),
              ownerMedia: this.notificationMediaIdentity(alert),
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
          subject: recipientView.subject,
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
        this.assertPresentationAvailable(payload.presentation);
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
          const { presentation: _presentation, ...requestPayload } = payload;
          response = await fetch(this.aisensyConfig.apiBaseUrl, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
            },
            body: JSON.stringify({
              apiKey: this.aisensyConfig.apiCampaignKey,
              ...requestPayload,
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
        this.assertPresentationAvailable(payload.presentation);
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
        const snapshotUrl = payload.snapshotUrl;
        const hasSnapshotUrl = snapshotUrl && this.looksLikeUrl(snapshotUrl);
        if (!payload.ownerMedia && !hasSnapshotUrl && payload.useOfflineGraphic !== true) {
          throw new DeliveryProviderError(
            'Meta WhatsApp delivery requires the alert snapshot image',
            { retryable: false },
          );
        }
        let snapshot = payload.ownerMedia
          ? await this.readOwnedNotificationMedia(payload.ownerMedia, 'snapshot', META_JPEG_MAX_BYTES, true)
          : null;
        if (snapshot === null && hasSnapshotUrl) {
          snapshot = await this.fetchSnapshotAttachment(snapshotUrl, {
            jpegOnly: true, maxBytes: META_JPEG_MAX_BYTES, rejectRedirects: true,
          });
        }
        const usableSnapshot = snapshot &&
          snapshot.contentType.split(';', 1)[0]?.trim().toLowerCase() === 'image/jpeg' &&
          isWhatsappJpeg(snapshot.content);
        const image = snapshot && usableSnapshot ? snapshot.content : payload.useOfflineGraphic === true
          ? readFileSync(resolve(__dirname, '../assets/cameras-offline.jpg'))
          : undefined;
        if (!image || !isWhatsappJpeg(image)) {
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
          new Blob([image], { type: 'image/jpeg' }),
          usableSnapshot ? 'alert-snapshot.jpg' : 'cameras-offline.jpg',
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
              name: payload.presentation?.template?.name ?? 'veyviz_critical_alert_v2',
              language: { code: payload.presentation?.template?.language ?? 'en' },
              components: [
                {
                  type: 'header',
                  parameters: [
                    { type: 'image', image: { id: mediaId.trim() } },
                  ],
                },
                {
                  type: 'body',
                  parameters: (payload.presentation?.template?.parameters ?? [
                    payload.eventType, payload.cameraName, payload.location, payload.siteName, payload.timestamp,
                  ]).map((text) => ({ type: 'text', text })),
                },
                ...(payload.presentation?.template?.urlButtonIndex !== undefined && payload.presentation.alertUrl ? [{
                  type: 'button', sub_type: 'url', index: payload.presentation.template.urlButtonIndex,
                  parameters: [{ type: 'text', text: payload.presentation.template.urlButtonSuffix ?? payload.presentation.alertUrl }],
                }] : []),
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
    const presentation = this.whatsappPresentation(view, 'aisensy', campaignName);
    return {
      campaignName: presentation.template?.name ?? campaignName,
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
      templateParams: presentation.template?.parameters ?? [],
      presentation,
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
    const presentation = this.whatsappPresentation(view, 'meta', META_DEFAULT_TEMPLATE.name);
    return {
      destination,
      ...(alert.type === 'cameras_offline' ? { useOfflineGraphic: true } : {}),
      eventType: withTestReplay(view.typeLabel, view.testReplay),
      cameraName: presentation.cameraName,
      location: presentation.location,
      siteName: presentation.siteName,
      timestamp: view.formattedTs,
      snapshotUrl: view.snapshotUrl,
      ownerMedia: this.notificationMediaIdentity(alert),
      presentation,
    };
  }

  private assertPresentationAvailable(presentation?: DeliveryPresentation) {
    if (presentation?.unavailableReason) {
      throw new DeliveryProviderError(presentation.unavailableReason, { retryable: false });
    }
  }

  private whatsappPresentation(view: AlertViewModel, provider: 'meta' | 'aisensy', legacyName: string): DeliveryPresentation {
    const snapshot = this.deliveryPresentation(view);
    const values: Record<TemplateParameter, string> = {
      eventType: withTestReplay(view.typeLabel, view.testReplay), cameraName: snapshot.cameraName,
      location: snapshot.location, siteName: snapshot.siteName, timestamp: view.formattedTs,
      alertUrl: snapshot.alertUrl ?? '',
    };
    const configKey = provider === 'meta' ? 'ALERTS_WHATSAPP_APPROVED_TEMPLATES' : 'ALERTS_AISENSY_APPROVED_TEMPLATES';
    const configured = this.config.get<string>(configKey)?.trim();
    if (configured || provider === 'meta') {
      try {
        if (!configured && view.i18n.locale !== 'en') return { ...snapshot, unavailableReason: 'Approved Arabic WhatsApp template unavailable' };
        const mapping = configured ? JSON.parse(configured) as Record<string, unknown> : { en: META_DEFAULT_TEMPLATE };
        const template = mapping[view.i18n.locale] as Record<string, unknown> | undefined;
        const order = template?.bodyParameters;
        const buttonIndex = template?.urlButtonIndex;
        const language = template?.language ?? view.i18n.locale;
        const buttonUrl = template?.urlButtonUrl;
        if (template?.approved !== true || typeof template.name !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(template.name) ||
            typeof template.version !== 'string' || !template.version.trim() || !Array.isArray(order) || !order.length ||
            typeof language !== 'string' || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language) ||
            !order.every((key): key is TemplateParameter => typeof key === 'string' && Object.prototype.hasOwnProperty.call(values, key)) ||
            !order.includes('eventType') || (!order.includes('alertUrl') && buttonIndex === undefined) || !snapshot.alertUrl ||
            (buttonIndex !== undefined && (provider !== 'meta' || typeof buttonIndex !== 'string' || !/^\d$/.test(buttonIndex))) ||
            (buttonUrl !== undefined && (typeof buttonUrl !== 'string' || buttonIndex === undefined))) {
          return { ...snapshot, unavailableReason: 'Approved WhatsApp language and alert-link template unavailable' };
        }
        let urlButtonSuffix: string | undefined;
        if (typeof buttonUrl === 'string') {
          const dynamic = buttonUrl.endsWith('{{1}}');
          const base = dynamic ? buttonUrl.slice(0, -5) : buttonUrl;
          const approvedUrl = new URL(base), targetUrl = new URL(snapshot.alertUrl);
          if (approvedUrl.protocol !== 'https:' || approvedUrl.username || approvedUrl.password || approvedUrl.hash ||
              approvedUrl.origin !== targetUrl.origin || /[{}\r\n]/.test(base) ||
              (dynamic && (!snapshot.alertUrl.startsWith(base) || snapshot.alertUrl.length === base.length))) {
            return { ...snapshot, unavailableReason: 'Approved WhatsApp URL button does not match the alert link' };
          }
          if (dynamic) urlButtonSuffix = snapshot.alertUrl.slice(base.length);
        }
        return { ...snapshot, template: { name: template.name, version: template.version.trim(), language,
          parameters: order.map((key) => values[key as TemplateParameter]),
          ...(typeof buttonUrl === 'string' ? { urlButtonUrl: buttonUrl } : {}),
          ...(typeof buttonIndex === 'string' && (buttonUrl === undefined || urlButtonSuffix !== undefined) ? { urlButtonIndex: buttonIndex } : {}),
          ...(urlButtonSuffix !== undefined ? { urlButtonSuffix } : {}),
        } };
      } catch { return { ...snapshot, unavailableReason: 'Approved WhatsApp template configuration unavailable' }; }
    }
    if (view.i18n.locale !== 'en') return { ...snapshot, unavailableReason: 'Approved Arabic WhatsApp template unavailable' };
    const order: TemplateParameter[] = ['siteName', 'eventType', 'cameraName', 'location', 'timestamp'];
    return { ...snapshot, template: { name: legacyName, version: 'legacy',
      language: 'en', parameters: order.map((key) => values[key]),
    } };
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

  private createEmailAdapter(): DeliveryProviderAdapter & {
    readonly ticketEscalationSmtpConfigRevision?: string;
    send(payload: Parameters<DeliveryProviderAdapter['send']>[0]): Promise<TicketEscalationSmtpEvidence>;
  } {
    return {
      channel: 'email',
      provider: 'smtp',
      ticketEscalationSmtpConfigRevision: this.config.get<string>('ALERTS_SMTP_CONFIG_REVISION')?.trim(),
      send: async (payload) => {
        const message = payload as OwnerEmailPayload;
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
        const owned: Array<{ filename: string; content: Buffer; contentType: string }> = [];
        if (message.ownerMedia) {
          const budget = Number.isSafeInteger(this.snapshotFetchMaxBytes) ? Math.min(this.snapshotFetchMaxBytes, 25 * 1024 * 1024) : 2 * 1024 * 1024;
          for (const kind of ['snapshot', 'alertRecording'] as const) {
            const remaining = budget - owned.reduce((total, attachment) => total + attachment.content.length, 0);
            if (remaining <= 0) break;
            const attachment = await this.readOwnedNotificationMedia(message.ownerMedia, kind, remaining);
            if (attachment) owned.push(attachment);
            else if (attachment === null && kind === 'snapshot') {
              for (const legacy of message.attachments ?? []) {
                if (!legacy.contentBase64 || legacy.contentBase64.length > Math.ceil(remaining / 3) * 4) continue;
                const content = Buffer.from(legacy.contentBase64, 'base64');
                if (content.length && content.length <= budget - owned.reduce((total, item) => total + item.content.length, 0)) owned.push({ filename: legacy.filename, content, contentType: legacy.contentType ?? 'application/octet-stream' });
              }
            }
          }
        }
        try {
          result = await this.mailer.sendMail({
          from: message.from ?? this.emailConfig.from,
          to,
          subject: message.subject,
          text: message.text,
          html: message.html,
          attachments: message.ownerMedia ? owned : message.attachments?.map((attachment) => ({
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
          const failure = new DeliveryProviderError(`SMTP send failed ${sanitizeLogError(error)}`, {
            retryable: rejected ? responseCode < 500 : !preSend,
            acceptanceIndeterminate: !rejected && !preSend,
          });
          if (rejected) Object.defineProperty(failure, 'smtpResponseCode', { value: responseCode });
          throw failure;
        }
        const accepted = (result as { accepted?: unknown } | undefined)?.accepted;
        const acceptedRecipient = Array.isArray(accepted) && accepted.length === 1 &&
          typeof accepted[0] === 'string' && accepted[0].trim().toLowerCase() === to.toLowerCase()
          ? to : undefined;
        return {
          providerMessageId: this.providerMessageId(result),
          ...(acceptedRecipient ? { smtpAcceptedRecipient: acceptedRecipient } : {}),
        };
      },
    };
  }

  private providerMessageId(result: unknown) {
    if (!result || typeof result !== 'object') return undefined;
    const value = (result as { messageId?: unknown }).messageId;
    return typeof value === 'string' ? value : undefined;
  }

  private notificationMediaIdentity(raw: unknown): NotificationMediaIdentity | undefined {
    if (!this.mediaUploads || !raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const alert = raw as Record<string, unknown>;
    if (![alert.tenantId, alert.id, alert.deviceId].every(value => typeof value === 'string' && value.length > 0 && value.length <= 256 && value === value.trim())) return undefined;
    return { version: 1, tenantId: alert.tenantId as string, alertId: alert.id as string, cameraId: alert.deviceId as string };
  }

  private async readOwnedNotificationMedia(identity: NotificationMediaIdentity, kind: 'snapshot' | 'alertRecording', maxBytes: number, jpegOnly = false) {
    if (!this.mediaUploads || !identity || identity.version !== 1 || Object.keys(identity).some(key => !['version', 'tenantId', 'alertId', 'cameraId'].includes(key)) ||
        ![identity.tenantId, identity.alertId, identity.cameraId].every(value => typeof value === 'string' && value.length > 0 && value.length <= 256 && value === value.trim()))
      throw new DeliveryProviderError('Private alert media identity unavailable', { retryable: false });
    try { return await this.mediaUploads.readNotificationMedia({ ...identity, kind, maxBytes: Math.min(maxBytes, 25 * 1024 * 1024), jpegOnly }); }
    catch { throw new DeliveryProviderError('Private alert media unavailable', { retryable: true }); }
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
      cameraName,
      floorName,
      formattedTs,
      infoMessage,
      i18n,
      severityLabel,
      zoneName,
    } = view;

    const parts = [
      i18n.formatBodyLine(i18n.strings.alert, view.typeLabel),
      i18n.formatBodyLine(i18n.strings.severity, severityLabel),
      view.alert.category
        ? i18n.formatBodyLine(i18n.strings.category, view.categoryLabel)
        : null,
      i18n.formatBodyLine(i18n.strings.camera, cameraName),
      zoneName ? i18n.formatBodyLine(i18n.strings.zone, zoneName) : null,
      floorName ? i18n.formatBodyLine(i18n.strings.floor, floorName) : null,
      view.ruleName ? i18n.formatBodyLine(i18n.strings.rule, view.ruleName) : null,
      view.drawingAreaReferenced ? i18n.formatBodyLine(i18n.strings.drawingArea, view.drawingAreaName ?? unavailableLabel('area', i18n.locale)) : null,
      formattedTs
        ? i18n.formatBodyLine(i18n.strings.dateTime, formattedTs)
        : null,
      infoMessage ? i18n.formatBodyLine(i18n.strings.info, infoMessage) : null,
      view.alertUrl ? `${i18n.locale === 'ar' ? 'عرض التنبيه' : 'View alert'}: ${view.alertUrl}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    if (channel === 'whatsapp') {
      return withTestReplay(view.snapshotUrl
        ? `${parts}\n${i18n.formatMessage(i18n.strings.summarySnapshot, {
            url: view.snapshotUrl,
          })}`
        : parts, view.testReplay);
    }
    return withTestReplay(parts, view.testReplay);
  }

  private buildEmailHtml(view: AlertViewModel, hasAttachment: boolean) {
    const {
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
        <h3 style="margin:0 0 8px 0;">${this.escapeHtml(withTestReplay(i18n.formatMessage(
          i18n.strings.emailTitle,
          {
            type: view.typeLabel,
            severity: severityLabel,
          },
        ), view.testReplay))}</h3>
        <p style="margin:0 0 6px 0;">${i18n.strings.category}: ${this.escapeHtml(view.categoryLabel)}</p>
        <p style="margin:0 0 6px 0;">${i18n.strings.camera}: ${this.escapeHtml(cameraName)}</p>
        ${zoneName ? `<p style="margin:0 0 6px 0;">${i18n.strings.zone}: ${this.escapeHtml(zoneName)}</p>` : ''}
        ${floorName ? `<p style="margin:0 0 6px 0;">${i18n.strings.floor}: ${this.escapeHtml(floorName)}</p>` : ''}
        ${view.ruleName ? `<p style="margin:0 0 6px 0;">${i18n.strings.rule}: ${this.escapeHtml(view.ruleName)}</p>` : ''}
        ${view.drawingAreaReferenced ? `<p style="margin:0 0 6px 0;">${i18n.strings.drawingArea}: ${this.escapeHtml(view.drawingAreaName ?? unavailableLabel('area', i18n.locale))}</p>` : ''}
        ${formattedTs ? `<p style="margin:0 0 6px 0;">${i18n.strings.dateTime}: ${this.escapeHtml(formattedTs)}</p>` : ''}
        ${infoMessage ? `<p>${i18n.strings.info}: ${this.escapeHtml(infoMessage)}</p>` : ''}
        ${view.alertUrl ? `<p><a href="${this.escapeHtml(view.alertUrl)}">${i18n.locale === 'ar' ? 'عرض التنبيه' : 'View alert'}</a></p>` : ''}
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

  private escapeHtml(value: string) {
    const escaped: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return value.replace(/[&<>"']/g, (character) => escaped[character]);
  }

  private createAlertViewModel(alert: AlertEvent, recipientLocale?: OperatorLocale) {
    const i18n = createAlertI18n(recipientLocale ?? alert);
    const timeZone = process.env.ALERTS_TIMEZONE || 'Asia/Kolkata';
    const cameraName = displayResourceName(alert.presentation?.cameraName, 'camera', i18n.locale);
    const zoneName = alert.presentation?.zoneName;
    const floorName = alert.presentation?.floorName;
    const ruleName = alert.presentation?.ruleName;
    const drawingAreaName = alert.presentation?.drawingAreaName;
    const aiRule = alert.payload?.aiRule as { geometryId?: unknown } | undefined;
    const drawingAreaReferenced = alert.presentation?.drawingAreaReferenced === true || Boolean(drawingAreaName) ||
      [aiRule?.geometryId, alert.payload?.geometryId].some(value => typeof value === 'string' && Boolean(value.trim()));
    const siteName = displayResourceName(alert.presentation?.siteName, 'site', i18n.locale);
    const typeLabel = resolveAlertDisplayLabel({ key: alert.type, configuredLabel: alert.presentation?.typeLabel, locale: i18n.locale });
    const categoryLabel = operatorTerm(alert.category, i18n.locale);
    const testReplay = isTestReplay(alert);
    const alertUrl = this.exactAlertUrl(alert, i18n.locale);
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
          type: typeLabel,
          location: cameraName,
        })
      : i18n.formatMessage(i18n.strings.alertFallback, {
          severity: severityLabel,
          type: typeLabel,
        });

    return {
      alert,
      i18n,
      timeZone,
      formattedTs: `${i18n.formatDateTime(alert.createdAt, timeZone)} (${timeZone})`,
      cameraName,
      zoneName,
      floorName,
      infoMessage,
      severityLabel,
      snapshotUrl,
      subject: withTestReplay(subject, testReplay),
      siteName, typeLabel, categoryLabel, testReplay, alertUrl, ruleName, drawingAreaName, drawingAreaReferenced,
    };
  }

  private exactAlertUrl(alert: AlertEvent, locale: OperatorLocale) {
    try {
      const base = new URL(this.config.get<string>('ALERTS_WEB_BASE_URL') ?? 'https://staging.veyviz.com');
      if (base.protocol !== 'https:' || base.username || base.password) return undefined;
      const url = new URL(`/${locale}/alerts`, base.origin);
      url.searchParams.set('alertId', alert.id);
      url.searchParams.set('siteId', 'all');
      return url.toString();
    } catch { return undefined; }
  }

  private deliveryPresentation(view: AlertViewModel): DeliveryPresentation {
    return {
      version: 'operator.v1', locale: view.i18n.locale, resolvedAt: new Date().toISOString(),
      testReplay: view.testReplay, typeLabel: view.typeLabel, cameraName: view.cameraName,
      location: view.drawingAreaReferenced
        ? view.drawingAreaName ?? unavailableLabel('area', view.i18n.locale)
        : view.zoneName ?? view.floorName ?? unavailableLabel('location', view.i18n.locale),
      siteName: view.siteName, alertUrl: view.alertUrl,
      ruleName: view.ruleName, drawingAreaName: view.drawingAreaName, zoneName: view.zoneName, floorName: view.floorName,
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
