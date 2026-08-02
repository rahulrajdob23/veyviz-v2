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
import {
  PublishTicketWatchService,
  PUBLISH_TICKET_EPISODE_MODEL,
} from '../services/publish-ticket-watch.service';
import { TenantIndexMaintenanceService } from '../services/tenant-index-maintenance.service';
import {
  CameraOfflineEpisodeEntity,
  CameraOfflineEpisodeSchema,
} from '../models/camera-offline-episode.model';
import {
  PublishTicketStateEntity,
  PublishTicketStateSchema,
} from '../models/publish-ticket-state.model';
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
  PublishTicketWatchService,
  TenantIndexMaintenanceService,
];

@Module({
  // The episode collection is registered here rather than in the shared domain
  // list because only this module reads it, matching the LprModule pattern.
  imports: [
    ...DOMAIN_BASE_IMPORTS,
    MongooseModule.forFeature([
      { name: CameraOfflineEpisodeEntity.name, schema: CameraOfflineEpisodeSchema },
      { name: PublishTicketStateEntity.name, schema: PublishTicketStateSchema },
      // Same schema, second collection. The episode shape — when it started,
      // whether an alert has gone out, who is currently sending it — is the same
      // question for both rules, and a second copy of it would be a second place
      // to fix the lease. Separate collections so neither rule's age sweep can
      // re-arm the other's episodes.
      {
        name: PUBLISH_TICKET_EPISODE_MODEL,
        schema: CameraOfflineEpisodeSchema,
        collection: 'publish_ticket_episodes',
      },
    ]),
  ],
  providers: ANALYTICS_RUNTIME_PROVIDERS,
  exports: ANALYTICS_RUNTIME_PROVIDERS,
})
export class AnalyticsRuntimeModule {}
