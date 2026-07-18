import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { ReportsDomainController } from '../domains/reports/reports.controller';
import { ReportsDomainService } from '../domains/reports/reports.service';
import { ReportSummaryLlmService } from '../services/report-summary-llm.service';
import { ReportsService } from '../services/reports.service';
import { ReportSettingsService } from '../services/report-settings.service';
import { StorageService } from '../services/storage.service';
import { ReportsHealthController } from '../health/reports-health.controller';
import { ReportsNatsPublisher } from '../events/reports-nats-publisher';
import { TenantIndexMaintenanceService } from '../services/tenant-index-maintenance.service';
import { DeliveryOutboxService } from '../services/delivery-outbox.service';
import { ReportsDeliveryMetricsController } from '../observability/delivery-metrics.controller';

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [ReportsDomainController, ReportsHealthController, ReportsDeliveryMetricsController],
  providers: [
    StorageService,
    ReportSettingsService,
    ReportSummaryLlmService,
    ReportsNatsPublisher,
    ReportsService,
    ReportsDomainService,
    TenantIndexMaintenanceService,
    DeliveryOutboxService,
  ],
})
export class ReportsModule {}
