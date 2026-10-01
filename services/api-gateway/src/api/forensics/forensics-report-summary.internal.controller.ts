import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { ForensicsService } from './forensics.service';

export const ForensicsReportSummaryRequestSchema = z
  .object({
    tenantId: z.string().trim().min(1).max(200),
    siteRef: z.string().trim().min(1).max(180),
    // Exact list: an empty list means zero cameras; site-wide callers resolve IDs first.
    cameraRefs: z
      .array(z.string().trim().min(1).max(180))
      .max(100)
      .refine((values) => new Set(values).size === values.length, {
        message: 'cameraRefs must be unique',
      }),
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
  })
  .strict()
  .superRefine((value, context) => {
    const from = Date.parse(value.from);
    const to = Date.parse(value.to);
    if (from >= to || to - from > 366 * 24 * 60 * 60 * 1000) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['to'],
        message:
          'summary interval must be positive and no longer than 366 days',
      });
    }
  });

type ForensicsReportSummaryRequest = z.infer<
  typeof ForensicsReportSummaryRequestSchema
>;

@ApiTags('internal-reports-forensics')
@Controller('/api/internal/reports/forensics')
export class ForensicsReportSummaryInternalController {
  constructor(private readonly forensicsService: ForensicsService) {}

  @Post('site-summary')
  @UseGuards(InternalServiceGuard)
  @ApiOperation({ summary: 'Read an aggregate Forensics report summary' })
  siteSummary(
    @Body(new ZodValidationPipe(ForensicsReportSummaryRequestSchema))
    body: ForensicsReportSummaryRequest,
  ) {
    return this.forensicsService.reportSiteSummary(body);
  }
}
