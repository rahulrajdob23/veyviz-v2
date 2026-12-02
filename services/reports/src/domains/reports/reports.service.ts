import { reportGenerationScopeSchema, reportGenerationQuerySchema, type ReportGenerationScope, type ReportGenerationQuery } from '@veyviz/contracts/dist/report-generation-scope';
import { BadRequestException, ForbiddenException, Injectable, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import {
  ReportSettingsService,
  normalizeReportRecipientEmails,
  normalizeReportRecipientSites,
  type ReportRecipientSites,
  type ReportSettingsInput,
} from '../../services/report-settings.service';
import { ReportsService } from '../../services/reports.service';
import { ReportGenerationRequestsService, reportGenerationRequestSchema, reportFixedCutSchema } from '../../services/report-generation-requests.service';
import { ReportGenerationWorker } from '../../services/report-generation.worker';
import { DeliveryOutboxService } from '../../services/delivery-outbox.service';
import { verifyProviderDeliveryCallbackV1 } from '../../services/provider-delivery-callback-v1';
import {
  clamAvConfigFromEnv,
  scanBufferWithClamAv,
  validateUploadDataUrl,
} from '../../services/upload-security';
import { createReportI18n } from '../../i18n/report-i18n';
import {
  requireInternalServiceToken,
  requireMobileNotificationSubscriber,
  type InternalMessage,
} from '../internal-auth';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  createReportRunId,
  type ReportRunContext,
} from '@veyviz/shared/dist/domain/report-run-context';
import { createReportsNatsTenantContextFromAuthenticatedTenant } from '../../events/reports-nats-publisher';
import { reportArtifactReadRequestSchema, reportArtifactHistoryRequestSchema } from '@veyviz/contracts/dist/report-artifact-access';
import { reportBrowserSummaryRequestSchema, type ReportBrowserSummaryRequest } from '@veyviz/contracts/dist/report-browser-summary';

type LocaleMessage = {
  locale?: string;
  timezone?: string;
  preferredLanguage?: string;
  language?: string;
  user?: {
    locale?: string;
    preferredLanguage?: string;
    language?: string;
  };
  tenant?: {
    locale?: string;
    preferredLanguage?: string;
    language?: string;
    defaultLocale?: string;
    defaultLanguage?: string;
  };
};

type ReportSettingsMessage = InternalMessage & {
  emails?: string[];
  locale?: string;
  timezone?: string;
  schedule?: {
    enabled?: boolean;
    cron?: string;
    timezone?: string;
  };
  templateMetadata?: Record<string, unknown>;
  delivery?: {
    email?: {
      enabled?: boolean;
      recipients?: string[];
      useConfiguredRecipients?: boolean;
      recipientSites?: ReportRecipientSites[];
    };
  };
};

type ReportDeliveryMessage = {
  email?: {
    enabled?: boolean;
    recipients?: string[];
    useConfiguredRecipients?: boolean;
  };
};

type ReportRunContextMessage = {
  source?: string;
  trigger?: string;
  reason?: string;
  requestedBy?: string;
};

type ReportsRunMessage = InternalMessage & {
  generationScope?: ReportGenerationScope;
  idempotencyKey?: string;
  windowMs?: number;
  site?: string;
  email?: boolean;
  recipients?: string[];
  delivery?: ReportDeliveryMessage;
  context?: ReportRunContextMessage;
} & LocaleMessage;

type ReportsTemplateMessage = InternalMessage & {
  generationScope?: ReportGenerationScope;
  generationRequest?: ReportGenerationQuery;
  browserSummary?: ReportBrowserSummaryRequest;
  idempotencyKey?: string;
  windowMs?: number;
  site?: string;
} & LocaleMessage;

type ReportStoreMessage = InternalMessage & {
  filename: string;
  pdfBase64: string;
} & LocaleMessage;

type ReportUploadMessage = InternalMessage & {
  filename?: string;
  pdfBase64: string;
  site?: string;
  email?: boolean;
  recipients?: string[];
  delivery?: ReportDeliveryMessage;
  context?: ReportRunContextMessage;
} & LocaleMessage;

type PdfUploadPayload = {
  filename?: string;
  pdfBase64: string;
};

@Injectable()
export class ReportsDomainService {
  artifactRead(payload: Record<string, unknown>) {
    requireInternalServiceToken(payload);
    const input = reportArtifactReadRequestSchema.parse(payload);
    return this.reports.readArtifact(input.tenantId, input.reportRunId, input.allowedCameraIds, input.includeBytes);
  }

  artifactHistory(payload: Record<string, unknown>) {
    requireInternalServiceToken(payload);
    const input = reportArtifactHistoryRequestSchema.parse(payload);
    return this.reports.artifactHistory(input.tenantId, input.allowedCameraIds, input.site);
  }
  constructor(
    private readonly reportSettings: ReportSettingsService,
    private readonly reports: ReportsService,
    private readonly deliveryOutbox: DeliveryOutboxService,
    @Optional() private readonly generationRequests?: ReportGenerationRequestsService,
    @Optional() private readonly generationWorker?: ReportGenerationWorker,
  ) {}

  private buildExecutionContext(
    payload: LocaleMessage & {
      tenantId: string;
      windowMs: number;
      site: string;
      idempotencyKey?: string;
      context?: ReportRunContextMessage;
    },
  ) {
    const now = Date.now();
    const generatedAt = new Date(now).toISOString();
    const locale = createReportI18n(payload).locale;
    const timezone =
      typeof payload.timezone === 'string' && payload.timezone.trim()
        ? payload.timezone.trim()
        : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    return {
      reportRunId: this.resolveReportRunId(payload.tenantId, payload.idempotencyKey, now),
      ...(payload.idempotencyKey?.trim() ? { relativeWindow: true } : {}),
      tenantId: payload.tenantId,
      site: payload.site,
      locale,
      timezone,
      from: new Date(now - payload.windowMs).toISOString(),
      to: generatedAt,
      generatedAt,
      user: payload.user,
      tenant: payload.tenant,
      source: payload.context?.source,
      trigger: payload.context?.trigger,
      reason: payload.context?.reason,
      requestedBy: payload.context?.requestedBy,
    } satisfies ReportRunContext;
  }

  private resolveReportRunId(tenantId: string, idempotencyKey: string | undefined, now: number) {
    const normalized = idempotencyKey?.trim();
    if (!normalized) return `${createReportRunId(tenantId, now)}-${randomUUID()}`;
    const tenantSegment =
      tenantId
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 10) || 'tenant';
    const digest = createHash('sha256')
      .update(`${tenantId.trim()}:${normalized}`)
      .digest('hex')
      .slice(0, 24);
    return `RPT-${tenantSegment}-IDEM-${digest}`;
  }
  private async decodeUploadedPdf(payload: PdfUploadPayload, fallbackFilename: string) {
    const filename = payload.filename ?? fallbackFilename;
    const normalizedBase64 = payload.pdfBase64.replace(/\s+/g, '');

    try {
      const validated = validateUploadDataUrl(
        `data:application/pdf;base64,${normalizedBase64}`,
        filename,
        { allowedTypes: ['application/pdf'] },
      );
      await scanBufferWithClamAv(validated.buffer, filename, clamAvConfigFromEnv(process.env));
      return { buffer: validated.buffer, filename };
    } catch (error) {
      const message = (error as Error).message;
      if (/Malware detected/i.test(message)) {
        throw new ForbiddenException('Uploaded report was rejected by malware scanning');
      }
      if (
        /Invalid upload data URL|Unsupported upload content type|Upload content type mismatch|Upload filename extension mismatch|Upload payload is empty/i.test(
          message,
        )
      ) {
        throw new BadRequestException('Uploaded report must be a valid PDF document');
      }
      throw error;
    }
  }

  async reportSettingsGet(payload: ReportSettingsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.reportSettings.getSettings(tenantId);
  }

  async reportSettingsSet(payload: ReportSettingsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const settings = this.requireSettingsInput(payload);
    if (settings.delivery?.email?.recipientSites !== undefined) {
      const emails = normalizeReportRecipientEmails(settings.delivery.email.recipients ?? settings.emails);
      const assignments = normalizeReportRecipientSites(settings.delivery.email.recipientSites, emails, true);
      await this.reports.validateReportRecipientSites(tenantId, assignments);
      settings.delivery.email.recipientSites = assignments;
    }
    return this.reportSettings.setSettings(tenantId, settings);
  }

  async summary(payload: ReportsTemplateMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const generationScope = reportGenerationScopeSchema.parse(payload.generationScope);
    if (generationScope.tenantId !== tenantId ||
        (!generationScope.allowedCameraIds.length && !generationScope.tenantWideAuthority))
      throw new ForbiddenException('Report camera authority is unavailable');
    const windowMs =
      payload.windowMs ?? Number(process.env.REPORT_WINDOW_MS ?? 24 * 60 * 60 * 1000);
    const site = payload.site ?? 'all';
    const context = this.buildExecutionContext({ ...payload, tenantId, windowMs, site });
    const i18n = createReportI18n(context);
    const cameraAuthority = generationScope.tenantWideAuthority
      ? await this.reports.resolveSummaryCameraAuthority(site, tenantId, generationScope)
      : undefined;
    if (cameraAuthority && !cameraAuthority.keys.size) {
      if (cameraAuthority.siteStatus === 'archived')
        throw new ForbiddenException('Archived sites cannot create new reports');
      return {
        window: { from: Date.parse(context.from!), to: Date.parse(context.to!) },
        site: context.site,
        display: {
          locale: i18n.locale,
          direction: i18n.direction,
          status: i18n.strings.summary.emptyStatus,
          text: i18n.strings.summary.emptyText,
        },
      };
    }
    const templateData = await this.reports.buildTemplateData(
      windowMs,
      site,
      tenantId,
      payload,
      context, cameraAuthority, undefined, generationScope,
    );
    const frozenContext = templateData.meta.runContext ?? context;

    return {
      window: { from: Date.parse(frozenContext.from!), to: Date.parse(frozenContext.to!) },
      site: context.site,
      display: {
        locale: i18n.locale,
        direction: i18n.direction,
        status: templateData.summary.status,
        text: templateData.summary.text,
      },
    };
  }

  async templateData(payload: ReportsTemplateMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const generationScope = reportGenerationScopeSchema.parse(payload.generationScope);
    if (generationScope.tenantId !== tenantId || !generationScope.allowedCameraIds.length)
      throw new ForbiddenException('Report camera authority is unavailable');
    if (payload.generationRequest) {
      if (payload.browserSummary) throw new BadRequestException('Generation requests cannot include a browser summary');
      return this.generationRequest(payload, tenantId, generationScope);
    }
    const windowMs =
      payload.windowMs ?? Number(process.env.REPORT_WINDOW_MS ?? 24 * 60 * 60 * 1000);
    const site = payload.site ?? 'all';
    const context = this.buildExecutionContext({ ...payload, tenantId, windowMs, site });
    if (payload.browserSummary) {
      const browserSummary = reportBrowserSummaryRequestSchema.parse(payload.browserSummary);
      if (!payload.idempotencyKey?.trim() || payload.idempotencyKey.trim().length < 8 ||
        payload.idempotencyKey.trim().length > 200) throw new BadRequestException('Browser summary requires a report retry key');
      return this.reports.buildBrowserSummaryTemplateData(windowMs, site, tenantId, payload, context, browserSummary, generationScope);
    }
    const data = await this.reports.buildTemplateData(windowMs, site, tenantId, payload, context,
      undefined, undefined, generationScope, undefined, !payload.idempotencyKey?.trim());
    return { data, html: this.reports.renderTemplateHtml(data) };
  }

  private async generationRequest(payload: ReportsTemplateMessage, tenantId: string, authority: ReportGenerationScope) {
    if (process.env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED !== 'true' || !this.generationRequests || !this.generationWorker) {
      throw new ServiceUnavailableException('Fixed-watermark reports are unavailable');
    }
    const query = reportGenerationQuerySchema.parse(payload.generationRequest);
    if (query.operation === 'queue') {
      const input = query.input;
      const inventory = await this.reports.resolveGenerationCameras(input.site, tenantId, authority);
      if (!inventory.cameraIds.length) throw new ForbiddenException('Report camera authority is unavailable');
      const now = Date.now();
      const request = { tenantId, actorId: authority.principalId,
        reportRunId: this.resolveReportRunId(tenantId, input.idempotencyKey, now),
        scope: { siteId: input.site, cameraIds: inventory.cameraIds, cameraAliases: inventory.cameraAliases,
          tenantWideAuthority: authority.tenantWideAuthority, from: Date.parse(input.from), to: Date.parse(input.to), timezone: input.timezone },
        targetRevision: input.targetRevision, locale: createReportI18n(payload).locale,
        generatedAt: new Date(now).toISOString(), deadlineAt: new Date(now + 5 * 60_000).toISOString() };
      const { row } = await this.generationRequests.enqueueInteractive(request);
      return { reportRunId: row.reportRunId, state: row.state };
    }
    let row = await this.generationRequests.read(tenantId, query.reportRunId, authority.principalId);
    const request = reportGenerationRequestSchema.parse(row.request);
    if (request.tenantId !== tenantId || request.actorId !== authority.principalId ||
        (request.scope.tenantWideAuthority && !authority.tenantWideAuthority)) throw new ForbiddenException('Report authority has changed');
    const inventory = await this.reports.resolveGenerationCameras(request.scope.siteId, tenantId, authority, true);
    const current = new Map(inventory.cameraAliases.map(item => [item.registryId, JSON.stringify([...item.aliases].sort())]));
    if (!request.scope.cameraIds.length || request.scope.cameraIds.some(id => !inventory.cameraIds.includes(id)) ||
        request.scope.cameraAliases.some(item => current.get(item.registryId) !== JSON.stringify([...item.aliases].sort()))) {
      throw new ForbiddenException('Report cameras are no longer authorized');
    }
    if (row.state === 'waiting' && row.deadlineAt.getTime() <= Date.now()) {
      row = await this.generationRequests.expireForActor(tenantId, row.reportRunId, authority.principalId) ??
        await this.generationRequests.read(tenantId, row.reportRunId, authority.principalId);
    }
    if (row.state === 'captured') {
      const claim = await this.generationRequests.claimCapturedForActor(tenantId, row.reportRunId, authority.principalId);
      if (claim) {
        await this.generationWorker.processClaim(claim);
        row = await this.generationRequests.read(tenantId, row.reportRunId, authority.principalId);
      }
    }
    if (row.state !== 'completed') return { reportRunId: row.reportRunId, state: row.state };
    const cut = reportFixedCutSchema.parse(row.incidentCut);
    const scope = { ...authority, allowedCameraIds: request.scope.cameraIds, tenantWideAuthority: request.scope.tenantWideAuthority };
    const context = { tenantId, reportRunId: row.reportRunId, site: request.scope.siteId,
      from: new Date(request.scope.from).toISOString(), to: new Date(request.scope.to).toISOString(),
      timezone: request.scope.timezone, locale: request.locale, generatedAt: request.generatedAt };
    const data = await this.reports.buildTemplateData(request.scope.to - request.scope.from, request.scope.siteId, tenantId,
      { locale: request.locale }, context, undefined, undefined, scope,
      { requestHash: row.requestHash, targetRevision: request.targetRevision, cut });
    return { reportRunId: row.reportRunId, state: row.state, data, html: this.reports.renderTemplateHtml(data) };
  }

  async templateHtml(payload: ReportsTemplateMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const generationScope = reportGenerationScopeSchema.parse(payload.generationScope);
    if (generationScope.tenantId !== tenantId || !generationScope.allowedCameraIds.length)
      throw new ForbiddenException('Report camera authority is unavailable');
    const windowMs =
      payload.windowMs ?? Number(process.env.REPORT_WINDOW_MS ?? 24 * 60 * 60 * 1000);
    const site = payload.site ?? 'all';
    const context = this.buildExecutionContext({ ...payload, tenantId, windowMs, site });
    const html = await this.reports.buildTemplateHtml(windowMs, site, tenantId, payload, context, generationScope,
      !payload.idempotencyKey?.trim());
    return { html };
  }

  async run(payload: ReportsRunMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const generationScope = reportGenerationScopeSchema.parse(payload.generationScope);
    if (generationScope.tenantId !== tenantId || !generationScope.allowedCameraIds.length)
      throw new ForbiddenException('Report camera authority is unavailable');
    const windowMs =
      payload.windowMs ?? Number(process.env.REPORT_WINDOW_MS ?? 24 * 60 * 60 * 1000);
    const site = payload.site ?? 'all';
    const sendEmail = this.resolveEmailEnabled(payload);
    const recipients = sendEmail ? await this.resolveRecipients(tenantId, payload) : undefined;
    this.requireDeliveryRecipients(sendEmail, recipients);
    const context = this.buildExecutionContext({ ...payload, tenantId, windowMs, site });
    return this.reports.run(
      windowMs,
      site,
      sendEmail,
      tenantId,
      recipients,
      payload,
      context,
      createReportsNatsTenantContextFromAuthenticatedTenant(tenantId),
      (normalizeReportRecipientEmails(payload.delivery?.email?.recipients).length ||
        normalizeReportRecipientEmails(payload.recipients).length)
        ? 'explicit' : 'configured',
      generationScope,
    );
  }

  async claimNotificationFacts(
    payload: InternalMessage & { consumer?: string; limit?: number; subscriberToken?: string },
  ) {
    requireInternalServiceToken(payload);
    requireMobileNotificationSubscriber(payload);
    if (payload.consumer !== 'mobile-experience') {
      throw new ForbiddenException('report notification consumer is not authorized');
    }
    return this.deliveryOutbox.claimLifecycleFacts(
      Number.isFinite(Number(payload.limit)) ? Number(payload.limit) : 25,
    );
  }

  async acknowledgeNotificationFact(
    payload: InternalMessage & {
      consumer?: string;
      claimId?: string;
      claimToken?: string;
      subscriberToken?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    requireMobileNotificationSubscriber(payload);
    if (payload.consumer !== 'mobile-experience') {
      throw new ForbiddenException('report notification consumer is not authorized');
    }
    const result = await this.deliveryOutbox.acknowledgeLifecycleFact({
      tenantId: this.requireTenant(payload),
      claimId: this.requireText(payload.claimId, 'claimId'),
      claimToken: this.requireText(payload.claimToken, 'claimToken'),
    });
    return {
      acknowledged: Number((result as { modifiedCount?: number }).modifiedCount ?? 0) === 1,
    };
  }

  async failNotificationFact(
    payload: InternalMessage & {
      consumer?: string;
      claimId?: string;
      claimToken?: string;
      reason?: string;
      subscriberToken?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    requireMobileNotificationSubscriber(payload);
    if (payload.consumer !== 'mobile-experience') {
      throw new ForbiddenException('report notification consumer is not authorized');
    }
    return this.deliveryOutbox.failLifecycleFact({
      tenantId: this.requireTenant(payload),
      claimId: this.requireText(payload.claimId, 'claimId'),
      claimToken: this.requireText(payload.claimToken, 'claimToken'),
      reason: this.requireText(payload.reason, 'reason'),
    });
  }

  async upload(payload: ReportUploadMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.pdfBase64 || typeof payload.pdfBase64 !== 'string') {
      throw new BadRequestException('pdfBase64 is required');
    }
    const filename =
      payload.filename ?? `report-${new Date().toISOString().slice(0, 10)}-${Date.now()}.pdf`;
    const { buffer } = await this.decodeUploadedPdf(payload, filename);
    const sendEmail = this.resolveEmailEnabled(payload);
    const link = await this.reports.storePdf(buffer, filename, tenantId);
    if (sendEmail) {
      const recipients = await this.resolveRecipients(tenantId, payload);
      this.requireDeliveryRecipients(sendEmail, recipients);
      await this.reports.sendAttachmentOnlyEmail(
        filename,
        buffer,
        payload.site,
        recipients,
        payload,
        { tenantId, reportRunId: filename },
      );
    }
    return { ok: true, filename, link };
  }

  async storePdf(payload: ReportStoreMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.pdfBase64 || typeof payload.pdfBase64 !== 'string') {
      throw new BadRequestException('pdfBase64 is required');
    }
    if (!payload.filename || typeof payload.filename !== 'string' || !payload.filename.trim()) {
      throw new BadRequestException('filename is required');
    }
    const { buffer } = await this.decodeUploadedPdf(payload, payload.filename);
    const link = await this.reports.storePdf(buffer, payload.filename, tenantId);
    return { ok: true, filename: payload.filename, link };
  }

  async sendAttachment(payload: ReportUploadMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.pdfBase64 || typeof payload.pdfBase64 !== 'string') {
      throw new BadRequestException('pdfBase64 is required');
    }
    const filename =
      payload.filename ?? `report-${new Date().toISOString().slice(0, 10)}-${Date.now()}.pdf`;
    const { buffer } = await this.decodeUploadedPdf(payload, filename);
    const sendEmail = this.resolveEmailEnabled(payload);
    if (!sendEmail) {
      return { ok: false, skipped: true };
    }
    const recipients = await this.resolveRecipients(tenantId, payload);
    this.requireDeliveryRecipients(sendEmail, recipients);
    await this.reports.sendAttachmentOnlyEmail(filename, buffer, payload.site, recipients, payload,
      { tenantId, reportRunId: filename });
    return { ok: true, filename };
  }

  async listNotificationDeliveries(
    payload: InternalMessage & {
      sourceDomain?: 'alerts' | 'reports';
      sourceId?: string;
      deliveryJobId?: string;
      channel?: 'email' | 'whatsapp';
      provider?: 'smtp' | 'twilio' | 'aisensy';
      status?: 'queued' | 'sending' | 'sent' | 'failed' | 'retry_scheduled' | 'retry_dead';
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return {
      data: await this.deliveryOutbox.listForTenant({
        tenantId,
        sourceDomain: payload.sourceDomain ?? 'reports',
        sourceId: payload.sourceId,
        deliveryJobId: payload.deliveryJobId,
        channel: payload.channel,
        provider: payload.provider,
        status: payload.status,
      }),
    };
  }

  async retryNotificationDeliveries(
    payload: InternalMessage & {
      sourceDomain?: 'alerts' | 'reports';
      sourceId?: string;
      deliveryJobId?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.deliveryOutbox.retryForTenant({
      tenantId,
      sourceDomain: payload.sourceDomain ?? 'reports',
      sourceId: payload.sourceId,
      deliveryJobId: payload.deliveryJobId,
      retryAfter: new Date(),
    });
  }

  async resendNotificationDeliveries(
    payload: InternalMessage & {
      sourceDomain?: 'alerts' | 'reports';
      sourceId?: string;
      deliveryJobId?: string;
    },
  ) {
    return this.retryNotificationDeliveries(payload);
  }

  async recordNotificationDeliveryCallback(
    payload: InternalMessage & {
      providerMessageId?: string;
      state?: 'delivered' | 'read';
      occurredAt?: string;
      callbackKeyId?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const state = payload.state;
    if (state !== 'delivered' && state !== 'read') {
      throw new BadRequestException('state must be delivered or read');
    }
    return this.deliveryOutbox.recordAuthenticatedProviderCallback({
      tenantId,
      providerMessageId: this.requireText(payload.providerMessageId, 'providerMessageId'),
      state,
      occurredAt: new Date(this.requireText(payload.occurredAt, 'occurredAt')),
      callbackKeyId: this.requireText(payload.callbackKeyId, 'callbackKeyId'),
    });
  }

  async ingestNotificationDeliveryCallbackV1(
    payload: InternalMessage & {
      rawBody?: string;
      signature?: string;
      timestamp?: string;
    },
  ) {
    requireInternalServiceToken(payload);
    const callback = verifyProviderDeliveryCallbackV1(payload, 'REPORTS');
    return this.deliveryOutbox.recordAuthenticatedProviderCallback(callback);
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }

  private requireText(value: unknown, field: string) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > 512) throw new BadRequestException(field + ' is required');
    return text;
  }

  private async resolveRecipients(
    tenantId: string,
    payload:
      | Pick<ReportsRunMessage, 'recipients' | 'delivery'>
      | Pick<ReportUploadMessage, 'recipients' | 'delivery'>,
  ) {
    const deliveryRecipients = normalizeReportRecipientEmails(payload.delivery?.email?.recipients);
    const explicitRecipients = deliveryRecipients.length
      ? deliveryRecipients
      : normalizeReportRecipientEmails(payload.recipients);
    if (explicitRecipients.length > 0) {
      const configuredRecipients = normalizeReportRecipientEmails(
        await this.reportSettings.getEmails(tenantId),
      );
      const configuredRecipientSet = new Set(configuredRecipients);
      const unauthorizedRecipients = explicitRecipients.filter(
        (recipient) => !configuredRecipientSet.has(recipient),
      );
      if (unauthorizedRecipients.length > 0) {
        throw new ForbiddenException(
          'Ad hoc report recipients must already be configured for this tenant',
        );
      }
      return explicitRecipients;
    }

    if (payload.delivery?.email?.useConfiguredRecipients === false) {
      return null;
    }

    const configuredRecipients = await this.reportSettings.getEmails(tenantId);
    return configuredRecipients.length > 0 ? configuredRecipients : [];
  }

  // Per-request delivery flag wins, then the legacy `email` field, then the deployment default.
  private resolveEmailEnabled(payload: {
    delivery?: { email?: { enabled?: boolean } };
    email?: boolean;
  }) {
    return (
      payload.delivery?.email?.enabled ??
      payload.email ??
      /^true/i.test(process.env.REPORT_EMAIL_ENABLED ?? 'false')
    );
  }

  private requireDeliveryRecipients(sendEmail: boolean, recipients: string[] | null | undefined) {
    if (sendEmail && (!recipients || recipients.length === 0)) {
      throw new BadRequestException(
        'Report email delivery requires at least one configured recipient',
      );
    }
  }

  private requireSettingsInput(payload: ReportSettingsMessage): ReportSettingsInput {
    const hasEmails = payload.emails !== undefined;
    const hasDelivery = payload.delivery !== undefined;
    const hasLocale = payload.locale !== undefined;
    const hasTimezone = payload.timezone !== undefined;
    const hasSchedule = payload.schedule !== undefined;
    const hasTemplateMetadata = payload.templateMetadata !== undefined;
    if (!hasEmails && !hasDelivery) {
      return { emails: [] };
    }

    if (
      hasEmails &&
      (!Array.isArray(payload.emails) ||
        !payload.emails.every((value) => typeof value === 'string'))
    ) {
      throw new BadRequestException('emails must be an array of strings');
    }

    const deliveryRecipients = payload.delivery?.email?.recipients;
    if (
      deliveryRecipients !== undefined &&
      (!Array.isArray(deliveryRecipients) ||
        !deliveryRecipients.every((value) => typeof value === 'string'))
    ) {
      throw new BadRequestException('delivery.email.recipients must be an array of strings');
    }

    const deliveryEnabled = payload.delivery?.email?.enabled;
    if (deliveryEnabled !== undefined && typeof deliveryEnabled !== 'boolean') {
      throw new BadRequestException('delivery.email.enabled must be a boolean');
    }

    const useConfiguredRecipients = payload.delivery?.email?.useConfiguredRecipients;
    if (useConfiguredRecipients !== undefined && typeof useConfiguredRecipients !== 'boolean') {
      throw new BadRequestException('delivery.email.useConfiguredRecipients must be a boolean');
    }

    if (hasLocale && typeof payload.locale !== 'string') {
      throw new BadRequestException('locale must be a string');
    }

    if (hasTimezone && typeof payload.timezone !== 'string') {
      throw new BadRequestException('timezone must be a string');
    }

    if (hasSchedule) {
      if (
        !payload.schedule ||
        typeof payload.schedule !== 'object' ||
        Array.isArray(payload.schedule)
      ) {
        throw new BadRequestException('schedule must be an object');
      }
      if (payload.schedule.enabled !== undefined && typeof payload.schedule.enabled !== 'boolean') {
        throw new BadRequestException('schedule.enabled must be a boolean');
      }
      if (payload.schedule.cron !== undefined && typeof payload.schedule.cron !== 'string') {
        throw new BadRequestException('schedule.cron must be a string');
      }
      if (
        payload.schedule.timezone !== undefined &&
        typeof payload.schedule.timezone !== 'string'
      ) {
        throw new BadRequestException('schedule.timezone must be a string');
      }
    }

    if (
      hasTemplateMetadata &&
      (!payload.templateMetadata ||
        typeof payload.templateMetadata !== 'object' ||
        Array.isArray(payload.templateMetadata))
    ) {
      throw new BadRequestException('templateMetadata must be an object');
    }

    return {
      emails: payload.emails,
      locale: payload.locale,
      timezone: payload.timezone,
      schedule: payload.schedule,
      templateMetadata: payload.templateMetadata,
      delivery: payload.delivery,
    };
  }
}
