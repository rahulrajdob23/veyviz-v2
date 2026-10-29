import { BadRequestException, Injectable, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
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
import { requireTenant, getPrincipalIds, resolvePrincipalCameraScope } from '../common/request-principal';
import { PermissionsResolverService } from '../auth/permissions-resolver.service';
import type { RequestUser } from '../auth/types';
import { REPORT_ARTIFACT_COMMANDS, reportArtifactReadRequestSchema, reportArtifactHistoryRequestSchema,
  reportArtifactReadResponseSchema, reportArtifactHistoryResponseSchema, MAX_REPORT_ARTIFACT_BYTES } from '@veyviz/contracts/dist/report-artifact-access';
import type { ProviderCallbackEnvelope } from '../common/provider-callback-transport';
import type { ReportBrowserSummaryRequest } from '@veyviz/contracts/dist/report-browser-summary';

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
  timezone?: string;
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
type ReportPreviewPayload = ReportWindowPayload & { idempotencyKey?: string; timezone?: string; browserSummary?: ReportBrowserSummaryRequest };

type ReportsRunMessage = InternalMessage & {
  timezone?: string;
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
  browserSummary?: ReportBrowserSummaryRequest;
  timezone?: string;
  idempotencyKey?: string;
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

  constructor(private readonly appI18n: AppI18nService,
    @Optional() private readonly permissionsResolver?: PermissionsResolverService) {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['REPORTS_SERVICE_HOST', 'REPORTS_HOST'],
      portEnvKeys: ['REPORTS_SERVICE_PORT', 'REPORTS_PORT'],
    });
  }

  private async artifactCameraScope(tenantId: string, user?: RequestUser, sourceIp?: string) {
    requireTenant(tenantId);
    if (!user?.sub || !getPrincipalIds(user).length || !this.permissionsResolver)
      throw new UnauthorizedException('Report access authority is unavailable');
    const cameras = await resolvePrincipalCameraScope(this.permissionsResolver, tenantId, 'report.summary.read', user, sourceIp);
    if (!cameras) throw new UnauthorizedException('Report access authority is unavailable');
    return [...new Set(cameras)];
  }

  async artifactHistory(tenantId: string, user?: RequestUser, sourceIp?: string, site?: string) {
    const allowedCameraIds = await this.artifactCameraScope(tenantId, user, sourceIp);
    const payload = reportArtifactHistoryRequestSchema.parse(withInternalToken({tenantId, allowedCameraIds,
      ...(site !== undefined ? {site} : {})}));
    return reportArtifactHistoryResponseSchema.parse(await firstValueFrom(
      this.alertsClient.send({cmd: REPORT_ARTIFACT_COMMANDS.history}, payload)));
  }

  async artifactRead(tenantId: string, reportRunId: string, includeBytes: boolean, user?: RequestUser, sourceIp?: string) {
    const allowedCameraIds = await this.artifactCameraScope(tenantId, user, sourceIp);
    const payload = reportArtifactReadRequestSchema.parse(withInternalToken({tenantId, reportRunId, includeBytes, allowedCameraIds}));
    try {
      const value = reportArtifactReadResponseSchema.parse(await firstValueFrom(
        this.alertsClient.send({cmd: REPORT_ARTIFACT_COMMANDS.read}, payload)));
      if (value.reportId !== reportRunId) throw new Error();
      if (!includeBytes) {
        if (value.bytesBase64 !== undefined) throw new Error();
        return value;
      }
      const bytes = Buffer.from(value.bytesBase64 ?? '', 'base64');
      if (bytes.length !== value.sizeBytes || bytes.length > MAX_REPORT_ARTIFACT_BYTES ||
        bytes.toString('base64') !== value.bytesBase64 || bytes.subarray(0, 5).toString() !== '%PDF-' ||
        createHash('sha256').update(bytes).digest('hex') !== value.version) throw new Error();
      return {...value, bytes};
    } catch { throw new NotFoundException('Report artifact is unavailable'); }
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
        timezone: input.timezone,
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

  buildTemplateData(tenantId: string, input: ReportPreviewPayload) {
    const payload: ReportTemplateMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      windowMs: input.windowMs,
      site: input.site,
      idempotencyKey: input.idempotencyKey,
      timezone: input.timezone,
      ...(input.browserSummary ? { browserSummary: input.browserSummary } : {}),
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
    idempotencyKey?: string,
    timezone?: string,
    browserSummary?: ReportBrowserSummaryRequest,
  ) {
    return this.buildTemplateData(tenantId, { windowMs, site, idempotencyKey, timezone, browserSummary });
  }

  buildTemplateHtml(tenantId: string, input: ReportPreviewPayload) {
    const payload: ReportTemplateMessage = withInternalToken({
      tenantId: requireTenant(tenantId),
      windowMs: input.windowMs,
      site: input.site,
      idempotencyKey: input.idempotencyKey,
      timezone: input.timezone,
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
    idempotencyKey?: string,
    timezone?: string,
  ) {
    return this.buildTemplateHtml(tenantId, { windowMs, site, idempotencyKey, timezone });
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
