import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type {
  AppLocale,
  DeliveryChannel,
  DeliveryJobStatus,
  DeliveryProvider,
} from '@veyviz/shared';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { AppI18nService } from '../i18n/app-i18n.service';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import { sanitizeDeliveryProofResponse } from '../common/delivery-proof-sanitization';

type InternalMessage = {
  internalToken?: string;
  locale?: AppLocale;
};

type ProviderCallbackEnvelope = {
  rawBody: string;
  signature: string;
  timestamp: string;
};

export type ReportRunDeliveryPayload = {
  email?: {
    enabled?: boolean;
    recipients?: string[];
    useConfiguredRecipients?: boolean;
  };
};

export type ReportRunContextPayload = {
  source?: string;
  trigger?: string;
  reason?: string;
  requestedBy?: string;
};

export type ReportRunPayload = {
  windowMs?: number;
  site?: string;
  email?: boolean;
  recipients?: string[];
  delivery?: ReportRunDeliveryPayload;
  context?: ReportRunContextPayload;
};

export type ReportWindowPayload = {
  windowMs?: number;
  site?: string;
};

type ReportsRunMessage = InternalMessage & {
  tenantId: string;
  windowMs?: number;
  site?: string;
  email?: boolean;
  recipients?: string[];
  delivery?: ReportRunDeliveryPayload;
  context?: ReportRunContextPayload;
};

type ReportsSummaryMessage = InternalMessage & {
  tenantId: string;
  windowMs?: number;
  site?: string;
};

type ReportTemplateMessage = InternalMessage & {
  tenantId: string;
  windowMs?: number;
  site?: string;
};

type ReportUploadMessage = InternalMessage & {
  tenantId: string;
  filename?: string;
  site?: string;
  email?: boolean;
  pdfBase64: string;
  recipients?: string[];
  delivery?: ReportRunDeliveryPayload;
  context?: ReportRunContextPayload;
};

export type ReportUploadPayload = {
  filename?: string;
  site?: string;
  email?: boolean;
  pdfBase64: string;
  recipients?: string[];
  delivery?: ReportRunDeliveryPayload;
  context?: ReportRunContextPayload;
};

@Injectable()
export class ReportsService {
  private readonly alertsClient: ClientProxy;

  constructor(private readonly appI18n: AppI18nService) {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['REPORTS_SERVICE_HOST', 'REPORTS_HOST'],
      portEnvKeys: ['REPORTS_SERVICE_PORT', 'REPORTS_PORT'],
    });
  }

  ingestProviderDeliveryCallback(input: ProviderCallbackEnvelope) {
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: 'reports.notification-deliveries.callback.ingest.v1' },
        this.withInternalToken(input),
      ),
    );
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }

    return {
      ...payload,
      internalToken,
    } as T;
  }

  private withContractPayload<T extends Record<string, unknown>>(
    command: InternalCommandName,
    payload: T,
  ): T {
    return parseApiGatewayCommandPayload(
      command,
      this.withInternalToken(payload),
    ) as T;
  }

  run(tenantId: string, input: ReportRunPayload) {
    const payload: ReportsRunMessage = this.withContractPayload(
      API_GATEWAY_INTERNAL_COMMANDS.reports.run,
      {
        tenantId: this.requireTenant(tenantId),
        windowMs: input.windowMs,
        site: input.site,
        email: input.email,
        recipients: input.recipients,
        delivery: input.delivery,
        context: input.context,
        locale: this.appI18n.currentLocale(),
      } as ReportsRunMessage,
    );
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.run },
        payload,
      ),
    );
  }

  runFromGateway(
    windowMs: number | undefined,
    site: string | undefined,
    tenantId: string,
    sendEmail: boolean | undefined,
    recipients?: string[],
    delivery?: ReportRunDeliveryPayload,
    context?: ReportRunContextPayload,
  ) {
    return this.run(tenantId, {
      windowMs,
      site,
      email: sendEmail,
      recipients,
      delivery,
      context,
    });
  }

  summary(tenantId: string, input: ReportWindowPayload) {
    const payload: ReportsSummaryMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      windowMs: input.windowMs,
      site: input.site,
      locale: this.appI18n.currentLocale(),
    });
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.summary },
        this.withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.reports.summary,
          payload,
        ),
      ),
    );
  }

  summaryData(
    windowMs: number | undefined,
    site: string | undefined,
    tenantId: string,
  ) {
    return this.summary(tenantId, { windowMs, site });
  }

  buildTemplateData(tenantId: string, input: ReportWindowPayload) {
    const payload: ReportTemplateMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      windowMs: input.windowMs,
      site: input.site,
      locale: this.appI18n.currentLocale(),
    });
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.templateData },
        this.withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.reports.templateData,
          payload,
        ),
      ),
    );
  }

  templateData(
    windowMs: number | undefined,
    site: string | undefined,
    tenantId: string,
  ) {
    return this.buildTemplateData(tenantId, { windowMs, site });
  }

  buildTemplateHtml(tenantId: string, input: ReportWindowPayload) {
    const payload: ReportTemplateMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      windowMs: input.windowMs,
      site: input.site,
      locale: this.appI18n.currentLocale(),
    });
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.templateHtml },
        this.withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.reports.templateHtml,
          payload,
        ),
      ),
    );
  }

  templateHtml(
    windowMs: number | undefined,
    site: string | undefined,
    tenantId: string,
  ) {
    return this.buildTemplateHtml(tenantId, { windowMs, site });
  }

  upload(tenantId: string, body: ReportUploadPayload) {
    const payload: ReportUploadMessage = this.withInternalToken({
      tenantId: this.requireTenant(tenantId),
      filename: body.filename,
      site: body.site,
      email: body.email,
      pdfBase64: body.pdfBase64,
      recipients: body.recipients,
      delivery: body.delivery,
      context: body.context,
      locale: this.appI18n.currentLocale(),
    });
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.upload },
        this.withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.reports.upload,
          payload,
        ),
      ),
    );
  }

  async listDeliveries(
    tenantId: string,
    input: {
      sourceId: string;
      channel?: DeliveryChannel;
      provider?: DeliveryProvider;
      status?: DeliveryJobStatus;
    },
  ) {
    const response = await firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list },
        this.withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list,
          {
            tenantId: this.requireTenant(tenantId),
            sourceDomain: 'reports',
            sourceId: input.sourceId,
            channel: input.channel,
            provider: input.provider,
            status: input.status,
            locale: this.appI18n.currentLocale(),
          },
        ),
      ),
    );
    return sanitizeDeliveryProofResponse(response);
  }

  async retryDeliveries(tenantId: string, sourceId: string) {
    const normalizedSourceId = sourceId?.trim();
    if (!normalizedSourceId) {
      throw new BadRequestException('reportId is required');
    }
    return firstValueFrom(
      this.alertsClient.send(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.retry },
        this.withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.retry,
          {
            tenantId: this.requireTenant(tenantId),
            sourceDomain: 'reports',
            sourceId: normalizedSourceId,
            locale: this.appI18n.currentLocale(),
          },
        ),
      ),
    );
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    return resolvedTenantId;
  }
}
