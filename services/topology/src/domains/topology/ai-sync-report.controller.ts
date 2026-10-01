import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AiSyncReportService } from '../../services/ai-sync-report.service';

@Controller()
export class AiSyncReportController {
  constructor(private readonly reports: AiSyncReportService) {}

  @MessagePattern({ cmd: 'topology.ai-sync.report' })
  record(@Payload() payload: Parameters<AiSyncReportService['record']>[0]) {
    return this.reports.record(payload);
  }
}
