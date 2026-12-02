import { ReportGenerationRequestsService } from '../services/report-generation-requests.service';
import { ReportGenerationWorker, REPORT_GENERATION_AUTHORITY, type ReportGenerationAuthority } from '../services/report-generation.worker';
import { ReportIncidentProjectionWorker, REPORT_INCIDENT_PROJECTION_OWNER } from '../services/report-incident-projection.worker';
import { Module, type Provider } from '@nestjs/common';
import { ReportSnapshotsService } from '../services/report-snapshots.service';
import { getModelToken } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { ReportsDomainController } from '../domains/reports/reports.controller';
import { ReportsDomainService } from '../domains/reports/reports.service';
import { ReportSummaryLlmService } from '../services/report-summary-llm.service';
import { ReportsService } from '../services/reports.service';
import { ReportSettingsService } from '../services/report-settings.service';
import { ReportsTenantPurgeService } from '../domains/reports/tenant-purge.service';
import { StorageService } from '../services/storage.service';
import { ReportsHealthController } from '../health/reports-health.controller';
import { ReportsNatsPublisher } from '../events/reports-nats-publisher';
import { TenantIndexMaintenanceService } from '../services/tenant-index-maintenance.service';
import { DeliveryOutboxService } from '../services/delivery-outbox.service';
import {
  TENANT_REPORT_CATALOG_READER,
  createTenantReportCatalogReader,
  mongoTenantCatalogFloorStore,
} from '../services/tenant-report-catalog.reader';
import { TenantCatalogStateEntity } from '../models/tenant-catalog-state.model';
import { ReportsDeliveryMetricsController } from '../observability/delivery-metrics.controller';
import { ReportIncidentProjectionService } from '../services/report-incident-projection.service';
import { REPORT_FORECAST_HISTORY_READER, type ReportForecastHistoryReader } from '../services/report-forecast-owner-adapter';

export function reportBackgroundProviders(env: NodeJS.ProcessEnv): Provider[] {
  const generation = env.REPORTS_FIXED_WATERMARK_REPORTS_ENABLED === 'true';
  const projection = generation || ['cached', 'cached-preview'].includes(env.REPORTS_INCIDENT_READ_MODE ?? '');
  return [
    ...(projection ? [ReportIncidentProjectionWorker,
      {provide: REPORT_INCIDENT_PROJECTION_OWNER, inject:[ReportsService],
        useFactory:(reports:ReportsService) => reports.incidentProjectionReader()}] : []),
    ...(generation ? [ReportGenerationWorker,
      {provide: REPORT_GENERATION_AUTHORITY, inject:[ReportsService],
        useFactory:(reports:ReportsService):ReportGenerationAuthority => ({authorize:request => reports.authorizeGenerationRequest(request)})}] : []),
  ];
}

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  controllers: [ReportsDomainController, ReportsHealthController, ReportsDeliveryMetricsController],
  providers: [
    ReportGenerationRequestsService,
    ...reportBackgroundProviders(process.env),
    ReportSnapshotsService,
    ReportIncidentProjectionService,
    { provide: REPORT_FORECAST_HISTORY_READER, inject: [ReportIncidentProjectionService],
      useFactory: (projection: ReportIncidentProjectionService): ReportForecastHistoryReader =>
        (scope, owner) => projection.readHistoryFacts(scope, owner) },
    StorageService,
    ReportSettingsService,
    ReportSummaryLlmService,
    ReportsNatsPublisher,
    ReportsService,
    ReportsDomainService,
    ReportsTenantPurgeService,
    TenantIndexMaintenanceService,
    DeliveryOutboxService,
    // Pack 03 WI-4's per-consumer flag: `undefined` unless this cell sets
    // `REPORT_TENANT_CATALOG_SOURCE=catalog`, so every existing deployment keeps reading the
    // deploy-time `REPORT_TENANT_CATALOG_JSON` and nothing about it changes at merge.
    // The floor store is injected rather than built here so that "where the durable memory lives"
    // is one decision in one file. `model` is optional in the signature only so the module test can
    // drive the factory without a Mongo connection; in the running service it is always present.
    {
      provide: TENANT_REPORT_CATALOG_READER,
      inject: [getModelToken(TenantCatalogStateEntity.name)],
      useFactory: (model?: Model<TenantCatalogStateEntity>) =>
        createTenantReportCatalogReader(
          process.env,
          model ? mongoTenantCatalogFloorStore(model) : undefined,
        ),
    },
  ],
})
export class ReportsModule {}
