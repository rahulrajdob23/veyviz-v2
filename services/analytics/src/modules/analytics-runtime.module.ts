import { Module } from '@nestjs/common';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { AnalyticsDomainService } from '../domains/analytics/analytics.service';
import { AnalyticsQueriesService } from '../services/analytics-queries.service';
import { AnalyticsService } from '../services/analytics.service';
import { DashboardProjectionStore } from '../services/dashboard-projection.store';
import { DashboardReadModelService } from '../services/dashboard-read-model.service';
import { OperationsLedgerService } from '../services/operations-ledger.service';
import { OperationalTelemetryService } from '../services/operational-telemetry.service';
import { TenantIndexMaintenanceService } from '../services/tenant-index-maintenance.service';
import { RealtimeWsService } from '../ws/realtime-ws.service';

const ANALYTICS_RUNTIME_PROVIDERS = [
  RealtimeWsService,
  AnalyticsService,
  AnalyticsQueriesService,
  AnalyticsDomainService,
  DashboardProjectionStore,
  DashboardReadModelService,
  OperationalTelemetryService,
  OperationsLedgerService,
  TenantIndexMaintenanceService,
];

@Module({
  imports: DOMAIN_BASE_IMPORTS,
  providers: ANALYTICS_RUNTIME_PROVIDERS,
  exports: ANALYTICS_RUNTIME_PROVIDERS,
})
export class AnalyticsRuntimeModule {}
