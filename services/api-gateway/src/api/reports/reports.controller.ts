import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import {
  ReportsService,
  type ReportUploadPayload,
  type ReportWindowPayload,
} from '../../services/reports.service';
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

const RunReportSchema = ReportWindowSchema.extend({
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
          enabled,
          recipients: emails,
          useConfiguredRecipients,
        },
      },
    };
  });

type ReportRecipientsInput = z.infer<typeof ReportRecipientsSchema>;

const DeliveryQuerySchema = z
  .object({
    channel: z.enum(['email', 'whatsapp']).optional(),
    provider: z.enum(['smtp', 'twilio', 'aisensy']).optional(),
    status: z
      .enum([
        'queued',
        'sending',
        'sent',
        'failed',
        'retry_scheduled',
        'retry_dead',
      ])
      .optional(),
  })
  .strict();

type DeliveryQueryInput = z.infer<typeof DeliveryQuerySchema>;

@ApiTags('reports')
@Controller('api/reports')
@Roles('admin', 'viewer')
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly reportSettings: ReportSettingsService,
  ) {}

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
    });
  }

  @Post('/summary')
  @RequirePermission('report.summary.read')
  async summary(
    @Body(new ZodValidationPipe(ReportWindowSchema)) body: ReportWindowInput,
    @Tenant() tenantId: string,
  ) {
    return this.reports.summary(tenantId, body satisfies ReportWindowPayload);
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
    @Body(new ZodValidationPipe(ReportWindowSchema)) body: ReportWindowInput,
    @Tenant() tenantId: string,
  ) {
    return this.reports.templateData(body.windowMs, body.site, tenantId);
  }

  @Get('/template-data')
  @RequirePermission('report.template_data.read')
  async templateDataPreview(
    @Query(new ZodValidationPipe(ReportWindowSchema)) query: ReportWindowInput,
    @Tenant() tenantId: string,
  ) {
    return this.reports.templateData(query.windowMs, query.site, tenantId);
  }

  @Post('/template-html')
  @RequirePermission('report.template_data.read')
  async templateHtml(
    @Body(new ZodValidationPipe(ReportWindowSchema)) body: ReportWindowInput,
    @Tenant() tenantId: string,
  ) {
    return this.reports.templateHtml(body.windowMs, body.site, tenantId);
  }

  @Get('/template-html')
  @RequirePermission('report.template_data.read')
  async templateHtmlPreview(
    @Query(new ZodValidationPipe(ReportWindowSchema)) query: ReportWindowInput,
    @Tenant() tenantId: string,
  ) {
    return this.reports.templateHtml(query.windowMs, query.site, tenantId);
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
