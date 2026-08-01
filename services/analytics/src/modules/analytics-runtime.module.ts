import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DOMAIN_BASE_IMPORTS } from './shared-domain-imports';
import { AnalyticsDomainService } from '../domains/analytics/analytics.service';
import { AnalyticsQueriesService } from '../services/analytics-queries.service';
import { AnalyticsService } from '../services/analytics.service';
import { CameraOfflineWatchService } from '../services/camera-offline-watch.service';
import { DashboardProjectionStore } from '../services/dashboard-projection.store';
import { DashboardReadModelService } from '../services/dashboard-read-model.service';
import { OperationsLedgerService } from '../services/operations-ledger.service';
import { OperationalTelemetryService } from '../services/operational-telemetry.service';
import { TenantIndexMaintenanceService } from '../services/tenant-index-maintenance.service';
import {
  CameraOfflineEpisodeEntity,
  CameraOfflineEpisodeSchema,
} from '../models/camera-offline-episode.model';
import { RealtimeWsService } from '../ws/realtime-ws.service';

const ANALYTICS_RUNTIME_PROVIDERS = [
  RealtimeWsService,
  AnalyticsService,
  AnalyticsQueriesService,
  AnalyticsDomainService,
  CameraOfflineWatchService,
  DashboardProjectionStore,
  DashboardReadModelService,
  OperationalTelemetryService,
  OperationsLedgerService,
  TenantIndexMaintenanceService,
];

@Module({
  // The episode collection is registered here rather than in the shared domain
  // list because only this module reads it, matching the LprModule pattern.
  imports: [
    ...DOMAIN_BASE_IMPORTS,
    MongooseModule.forFeature([
      { name: CameraOfflineEpisodeEntity.name, schema: CameraOfflineEpisodeSchema },
    ]),
  ],
  providers: ANALYTICS_RUNTIME_PROVIDERS,
  exports: ANALYTICS_RUNTIME_PROVIDERS,
})
export class AnalyticsRuntimeModule {}
