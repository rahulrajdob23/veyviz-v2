import { BadRequestException, Injectable } from '@nestjs/common';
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
import { API_GATEWAY_INTERNAL_COMMANDS } from '@veyviz/contracts';
import { sanitizeDeliveryProofResponse } from '../common/delivery-proof-sanitization';
import {
  withInternalToken,
  withContractPayload,
} from '../common/internal-payload';
import { requireTenant } from '../common/request-principal';
import type { ProviderCallbackEnvelope } from '../common/provider-callback-transport';

type InternalMessage = {
  internalToken?: string;
  locale?: AppLocale;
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
  idempotencyKey?: string;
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
  idempotencyKey?: string;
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
      this.alertsClient.send<unknown>(
        { cmd: 'reports.notification-deliveries.callback.ingest.v1' },
        withInternalToken(input),
      ),
    );
  }

  run(tenantId: string, input: ReportRunPayload) {
    const payload: ReportsRunMessage = withContractPayload(
      API_GATEWAY_INTERNAL_COMMANDS.reports.run,
      {
        tenantId: requireTenant(tenantId),
        idempotencyKey: input.idempotencyKey,
        windowMs: input.windowMs,
        site: input.site,
        email: input.email,
        recipients: input.recipients,
        delivery: input.delivery,
        context: input.context,
        locale: this.appI18n.currentLocale(),
      },
    );
    return firstValueFrom(
      this.alertsClient.send<unknown>(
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
    const payload: ReportsSummaryMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      windowMs: input.windowMs,
      site: input.site,
      locale: this.appI18n.currentLocale(),
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.summary },
        withContractPayload(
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
    const payload: ReportTemplateMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      windowMs: input.windowMs,
      site: input.site,
      locale: this.appI18n.currentLocale(),
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.templateData },
        withContractPayload(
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
    const payload: ReportTemplateMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      windowMs: input.windowMs,
      site: input.site,
      locale: this.appI18n.currentLocale(),
    });
    return firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.templateHtml },
        withContractPayload(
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
    const payload: ReportUploadMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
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
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.reports.upload },
        withContractPayload(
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
      provider?: DeliveryProvider | 'meta';
      status?: DeliveryJobStatus;
    },
  ) {
    const response = await firstValueFrom(
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list },
        withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.list,
          {
            tenantId: requireTenant(tenantId),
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
      this.alertsClient.send<unknown>(
        { cmd: API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.retry },
        withContractPayload(
          API_GATEWAY_INTERNAL_COMMANDS.notificationDeliveries.retry,
          {
            tenantId: requireTenant(tenantId),
            sourceDomain: 'reports',
            sourceId: normalizedSourceId,
            locale: this.appI18n.currentLocale(),
          },
        ),
      ),
    );
  }
}
