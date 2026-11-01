import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { reportGenerationScopeSchema } from '@veyviz/contracts/dist/report-generation-scope';
import { z } from 'zod';
import { InternalServiceGuard } from '../../auth/internal-service.guard';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { ReportsService } from '../../services/reports.service';

export const reportGenerationAuthorityRequestSchema = z.object({
  tenantId: reportGenerationScopeSchema.shape.tenantId,
  principalId: reportGenerationScopeSchema.shape.principalId,
}).strict();

@Controller('/api/internal/reports/generation-authority')
export class ReportGenerationAuthorityInternalController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  @UseGuards(InternalServiceGuard)
  async resolve(@Body(new ZodValidationPipe(reportGenerationAuthorityRequestSchema))
    body: z.infer<typeof reportGenerationAuthorityRequestSchema>) {
    return reportGenerationScopeSchema.parse(await this.reports.generationAuthority(body.tenantId, body.principalId));
  }
}
