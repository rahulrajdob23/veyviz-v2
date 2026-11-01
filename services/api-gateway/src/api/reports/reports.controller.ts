import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import {
  ReportsService,
  type ReportUploadPayload,
  type ReportWindowPayload,
} from '../../services/reports.service';
import {
  DeliveryQuerySchema,
  type DeliveryQueryInput,
} from '../../dto/delivery-query.dto';
import { ZodValidationPipe } from '../../common/zod.pipe';
import {
  ReportSettingsService,
  type ReportSettingsUpdatePayload,
} from '../../services/report-settings.service';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import { Tenant } from '../../auth/tenant.decorator';
import type { RequestUser } from '../../auth/types';
import { readProviderCallbackEnvelope } from '../../common/provider-callback-transport';
import { reportArtifactIdSchema, reportArtifactHistoryQuerySchema } from '@veyviz/contracts/dist/report-artifact-access';
import { reportBrowserSummaryRequestSchema } from '@veyviz/contracts/dist/report-browser-summary';
import { reportGenerationQueueSchema } from '@veyviz/contracts/dist/report-generation-scope';

const MAX_REPORT_WINDOW_MS = 366 * 24 * 60 * 60 * 1000;
const MAX_TEMPLATE_METADATA_KEYS = 20;
const MAX_TEMPLATE_METADATA_BYTES = 4096;

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() || undefined : value),
    z.string().max(max).optional(),
  );

const ReportEmailSchema = z
  .string()
  .trim()
  .email()
  .max(320)
  .transform((value) => value.toLowerCase());

const ReportEmailListSchema = z
  .array(ReportEmailSchema)
  .max(100)
  .transform((values) => Array.from(new Set(values)));

const sameStringSet = (left?: string[], right?: string[]) =>
  [...(left ?? [])].sort().join('|') === [...(right ?? [])].sort().join('|');

const ReportWindowSchema = z
  .object({
    windowMs: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_REPORT_WINDOW_MS)
      .optional(),
    site: optionalTrimmedString(120),
  })
  .strict();

type ReportWindowInput = z.infer<typeof ReportWindowSchema>;

const reportTimezoneSchema = z.string().trim().min(1).max(120).refine(value => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; }
  catch { return false; }
}, 'A valid IANA timezone is required').optional();

export const ReportPreviewSchema = ReportWindowSchema.extend({
  timezone: reportTimezoneSchema,
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
}).strict();
type ReportPreviewInput = z.infer<typeof ReportPreviewSchema>;
export const ReportTemplateDataSchema = ReportPreviewSchema.extend({
  browserSummary: reportBrowserSummaryRequestSchema.optional(),
}).refine(input => !input.browserSummary || Boolean(input.idempotencyKey), {
  message: 'Browser summary requires a report retry key', path: ['idempotencyKey'],
});
type ReportTemplateDataInput = z.infer<typeof ReportTemplateDataSchema>;

const ReportSettingsScheduleSchema = z
  .object({
    enabled: z.boolean().optional(),
    cron: optionalTrimmedString(120),
    timezone: optionalTrimmedString(120),
  })
  .strict()
  .optional();

const ReportTemplateMetadataSchema = z
  .record(z.unknown())
  .superRefine((value, ctx) => {
    const keys = Object.keys(value);
    if (keys.length > MAX_TEMPLATE_METADATA_KEYS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `templateMetadata cannot contain more than ${MAX_TEMPLATE_METADATA_KEYS} keys`,
      });
    }

    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_TEMPLATE_METADATA_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `templateMetadata cannot exceed ${MAX_TEMPLATE_METADATA_BYTES} bytes`,
      });
    }
  })
  .optional();

const ReportRunDeliverySchema = z
  .object({
    email: z
      .object({
        enabled: z.boolean().optional(),
        recipients: ReportEmailListSchema.optional(),
        useConfiguredRecipients: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const ReportRunContextSchema = z
  .object({
    source: optionalTrimmedString(64),
    trigger: optionalTrimmedString(64),
    reason: optionalTrimmedString(240),
    requestedBy: optionalTrimmedString(120),
  })
  .strict();

export const RunReportSchema = ReportWindowSchema.extend({
  timezone: reportTimezoneSchema,
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
  email: z.boolean().optional(),
  recipients: ReportEmailListSchema.optional(),
  delivery: ReportRunDeliverySchema.optional(),
  context: ReportRunContextSchema.optional(),
})
  .strict()
  .superRefine((value, ctx) => {
    const nestedEnabled = value.delivery?.email?.enabled;
    if (
      value.email !== undefined &&
      nestedEnabled !== undefined &&
      value.email !== nestedEnabled
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'email and delivery.email.enabled must match when both are provided',
        path: ['delivery', 'email', 'enabled'],
      });
    }

    const nestedRecipients = value.delivery?.email?.recipients;
    if (
      value.recipients !== undefined &&
      nestedRecipients !== undefined &&
      !sameStringSet(value.recipients, nestedRecipients)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'recipients and delivery.email.recipients must match when both are provided',
        path: ['delivery', 'email', 'recipients'],
      });
    }
  });

type RunReportInput = z.infer<typeof RunReportSchema>;

const UploadSchema = z
  .object({
    pdfBase64: z.string().min(10),
    filename: optionalTrimmedString(255),
    site: optionalTrimmedString(120),
    email: z.boolean().optional(),
    recipients: ReportEmailListSchema.optional(),
    delivery: ReportRunDeliverySchema.optional(),
    context: ReportRunContextSchema.optional(),
  })
  .strict();

type UploadInput = z.infer<typeof UploadSchema>;

export const ReportRecipientsSchema = z
  .object({
    emails: ReportEmailListSchema.optional(),
    locale: optionalTrimmedString(64),
    timezone: optionalTrimmedString(120),
    schedule: ReportSettingsScheduleSchema,
    templateMetadata: ReportTemplateMetadataSchema,
    delivery: z
      .object({
        email: z
          .object({
            enabled: z.boolean().optional(),
            recipients: ReportEmailListSchema.optional(),
            useConfiguredRecipients: z.boolean().optional(),
            recipientSites: z.array(z.object({
              email: ReportEmailSchema,
              siteIds: z.array(z.string().trim().min(1).max(256)
                .regex(/^[^\s/\\\u0000-\u001f\u007f]+$/)
                .refine(id => id !== 'all' && id !== '*'))
                .max(500).transform(ids => [...new Set(ids)].sort()),
            }).strict()).max(100)
              .refine(rows => new Set(rows.map(row => row.email)).size === rows.length)
              .optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const nestedRecipients = value.delivery?.email?.recipients;
    if (
      value.emails !== undefined &&
      nestedRecipients !== undefined &&
      !sameStringSet(value.emails, nestedRecipients)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'emails and delivery.email.recipients must match when both are provided',
        path: ['delivery', 'email', 'recipients'],
      });
    }
  })
  .transform<ReportSettingsUpdatePayload>((value) => {
    const hasAssignments = value.delivery?.email?.recipientSites !== undefined;
    const emails = value.delivery?.email?.recipients ?? value.emails ?? [];
    const enabled = value.delivery?.email?.enabled ?? emails.length > 0;
    const useConfiguredRecipients =
      value.delivery?.email?.useConfiguredRecipients ?? true;
    return {
      emails,
      ...(value.locale ? { locale: value.locale } : {}),
      ...(value.timezone ? { timezone: value.timezone } : {}),
      ...(value.schedule ? { schedule: value.schedule } : {}),
      ...(value.templateMetadata
        ? { templateMetadata: value.templateMetadata }
        : {}),
      delivery: {
        email: {
          ...(!hasAssignments || value.delivery?.email?.enabled !== undefined ? { enabled } : {}),
          recipients: emails,
          ...(!hasAssignments || value.delivery?.email?.useConfiguredRecipients !== undefined ? { useConfiguredRecipients } : {}),
          ...(value.delivery?.email?.recipientSites !== undefined
            ? { recipientSites: value.delivery.email.recipientSites } : {}),
        },
      },
    };
  });

type ReportRecipientsInput = z.infer<typeof ReportRecipientsSchema>;

@ApiTags('reports')
@Controller('api/reports')
@Roles('admin', 'viewer')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly reportSettings: ReportSettingsService,
  ) {}

  @Post('/generation-requests')
  @RequirePermission('report.jobs.execute')
  generationQueue(
    @Body(new ZodValidationPipe(reportGenerationQueueSchema)) input: z.infer<typeof reportGenerationQueueSchema>,
    @Tenant() tenantId: string,
    @Req() request: Request & { user?: RequestUser },
  ) {
    return this.reports.generationRequest(tenantId, { operation: 'queue', input }, request.user, request.ip);
  }

  @Get('/generation-requests/:reportRunId')
  @RequirePermission('report.template_data.read')
  generationRead(
    @Param('reportRunId', new ZodValidationPipe(reportArtifactIdSchema.max(200))) reportRunId: string,
    @Tenant() tenantId: string,
    @Req() request: Request & { user?: RequestUser },
  ) {
    return this.reports.generationRequest(tenantId, { operation: 'read', reportRunId }, request.user, request.ip);
  }

  @Get('/history')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('report.summary.read')
  artifactHistory(@Tenant() tenantId: string, @Req() request: Request & {user?: RequestUser},
    @Query(new ZodValidationPipe(reportArtifactHistoryQuerySchema)) query: {site?: string}) {
    return this.reports.artifactHistory(tenantId, request.user, request.ip, query.site);
  }

  @Get('/:reportId/artifact')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @RequirePermission('report.summary.read')
  async artifactDownload(@Param('reportId', new ZodValidationPipe(reportArtifactIdSchema)) reportId: string,
    @Tenant() tenantId: string, @Req() request: Request & {user?: RequestUser},
    @Query(new ZodValidationPipe(z.object({}).strict())) _query: Record<string, never>) {
    const result = await this.reports.artifactRead(tenantId, reportId, true, request.user, request.ip);
    if (!('bytes' in result) || !Buffer.isBuffer(result.bytes)) throw new Error('Report artifact is unavailable');
    return new StreamableFile(result.bytes, {type: 'application/pdf', length: result.sizeBytes,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(result.filename).replace(/['()*]/g,
        value => `%${value.charCodeAt(0).toString(16).toUpperCase()}`)}`});
  }

  @Post('/:reportId/artifact/refresh')
  @Header('Cache-Control', 'private, no-store')
  @RequirePermission('report.summary.read')
  async artifactRefresh(@Param('reportId', new ZodValidationPipe(reportArtifactIdSchema)) reportId: string,
    @Tenant() tenantId: string, @Req() request: Request & {user?: RequestUser},
    @Body(new ZodValidationPipe(z.object({}).strict())) _body: Record<string, never>,
    @Query(new ZodValidationPipe(z.object({}).strict())) _query: Record<string, never>) {
    const result = await this.reports.artifactRead(tenantId, reportId, false, request.user, request.ip);
    return {...result, href: `/web-api/reports/${encodeURIComponent(reportId)}/artifact`};
  }

  @Post('provider-delivery-callbacks/v1')
  providerDeliveryCallback(@Req() req: Request) {
    return this.reports.ingestProviderDeliveryCallback(
      readProviderCallbackEnvelope(req),
    );
  }

  @Post('/run')
  @RequirePermission('report.jobs.execute')
  async runNow(
    @Body(new ZodValidationPipe(RunReportSchema)) body: RunReportInput,
    @Tenant() tenantId: string,
    @Req() request: Request & { user?: RequestUser },
  ) {
    return this.reports.run(tenantId, {
      ...body,
      context: {
        ...body.context,
        requestedBy: request.user?.sub,
      },
    }, request.user, request.ip);
  }

  @Post('/summary')
  @RequirePermission('report.summary.read')
  async summary(
    @Body(new ZodValidationPipe(ReportWindowSchema)) body: ReportWindowInput,
    @Tenant() tenantId: string,
    @Req() request: Request & {user?: RequestUser},
  ) {
    return this.reports.summary(tenantId, body satisfies ReportWindowPayload, request.user, request.ip);
  }

  @Post('/upload')
  @RequirePermission('report.uploads.write')
  async upload(
    @Body(new ZodValidationPipe(UploadSchema))
    body: UploadInput,
    @Tenant() tenantId: string,
  ) {
    return this.reports.upload(tenantId, body satisfies ReportUploadPayload);
  }

  @Post('/template-data')
  @RequirePermission('report.template_data.read')
  async templateData(
    @Body(new ZodValidationPipe(ReportTemplateDataSchema)) body: ReportTemplateDataInput,
    @Tenant() tenantId: string,
    @Req() request: Request & {user?: RequestUser},
  ) {
    return this.reports.templateData(body.windowMs, body.site, tenantId, body.idempotencyKey,
      body.timezone, body.browserSummary, request.user, request.ip);
  }

  @Get('/template-data')
  @RequirePermission('report.template_data.read')
  async templateDataPreview(
    @Query(new ZodValidationPipe(ReportPreviewSchema)) query: ReportPreviewInput,
    @Tenant() tenantId: string,
    @Req() request: Request & {user?: RequestUser},
  ) {
    return this.reports.templateData(query.windowMs, query.site, tenantId, query.idempotencyKey, query.timezone, undefined, request.user, request.ip);
  }

  @Post('/template-html')
  @RequirePermission('report.template_data.read')
  async templateHtml(
    @Body(new ZodValidationPipe(ReportPreviewSchema)) body: ReportPreviewInput,
    @Tenant() tenantId: string,
    @Req() request: Request & {user?: RequestUser},
  ) {
    return this.reports.templateHtml(body.windowMs, body.site, tenantId, body.idempotencyKey, body.timezone, request.user, request.ip);
  }

  @Get('/template-html')
  @RequirePermission('report.template_data.read')
  async templateHtmlPreview(
    @Query(new ZodValidationPipe(ReportPreviewSchema)) query: ReportPreviewInput,
    @Tenant() tenantId: string,
    @Req() request: Request & {user?: RequestUser},
  ) {
    return this.reports.templateHtml(query.windowMs, query.site, tenantId, query.idempotencyKey, query.timezone, request.user, request.ip);
  }

  @Get('/recipients')
  @Roles('admin', 'viewer')
  @RequirePermission('report.recipients.read')
  async getRecipients(@Tenant() tenantId: string) {
    return this.reportSettings.getSettings(tenantId);
  }

  @Get('/:reportId/deliveries')
  @RequirePermission('report.summary.read')
  deliveries(
    @Param('reportId') reportId: string,
    @Query(new ZodValidationPipe(DeliveryQuerySchema))
    query: DeliveryQueryInput,
    @Tenant() tenantId: string,
  ) {
    return this.reports.listDeliveries(tenantId, {
      sourceId: reportId,
      channel: query.channel,
      provider: query.provider,
      status: query.status,
    });
  }

  @Post('/:reportId/deliveries/retry')
  @RequirePermission('report.jobs.execute')
  retryDeliveries(
    @Param('reportId') reportId: string,
    @Tenant() tenantId: string,
  ) {
    return this.reports.retryDeliveries(tenantId, reportId);
  }

  @Put('/recipients')
  @Roles('admin')
  @RequirePermission('report.recipients.configure')
  async setRecipients(
    @Body(new ZodValidationPipe(ReportRecipientsSchema))
    body: ReportRecipientsInput,
    @Tenant() tenantId: string,
  ) {
    return this.reportSettings.setSettings(tenantId, body);
  }
}
