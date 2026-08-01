import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import {
  AiRuleMeasurementEventSchema,
  type AiRuleMeasurementEvent,
} from '@veyviz/shared/dist/domain/ai-rule-measurements';
import { InternalOrServiceClientMediaIngestGuard } from '../../auth/internal-or-service-client-media-ingest.guard';
import { Tenant } from '../../auth/tenant.decorator';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { AiRuleMeasurementsService } from './ai-rule-measurements.service';

@ApiTags('ai-rule-measurements')
@Controller('api/topology')
export class AiRuleMeasurementsController {
  constructor(private readonly measurements: AiRuleMeasurementsService) {}

  @Post('ai-rule-measurements')
  @ApiOperation({
    summary: 'Ingest topology-validated AI rule measurement events',
  })
  @UseGuards(InternalOrServiceClientMediaIngestGuard)
  ingest(
    @Tenant() tenantId: string,
    @Body(new ZodValidationPipe(AiRuleMeasurementEventSchema))
    body: AiRuleMeasurementEvent,
  ) {
    return this.measurements.ingest(tenantId, body);
  }
}
