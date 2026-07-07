import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import type { AppLocale } from '@veyviz/shared';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { AppI18nService } from '../i18n/app-i18n.service';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';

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
      this.alertsClient.send({ cmd: 'reports.summary' }, payload),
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
      this.alertsClient.send({ cmd: 'reports.template_data' }, payload),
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
      this.alertsClient.send({ cmd: 'reports.template_html' }, payload),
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
      this.alertsClient.send({ cmd: 'reports.upload' }, payload),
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
