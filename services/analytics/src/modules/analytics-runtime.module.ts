import {PolicyCoverageDelivery} from '../services/policy-coverage-delivery';
import {PolicyCoverageImmutableController} from '../services/policy-coverage-immutable.controller';
import {PolicyCoverageMonitor} from '../services/policy-coverage-monitor';
import { RECORDED_CROSSING_ACTIVITY_READER } from '../operator-facts/recorded-crossing-activity';
import { buildRecordedCrossingActivityReader } from '../operator-facts/topology-operator-fact-runtime';
import { Module } from '@nestjs/common';
import { getConnectionToken, MongooseModule } from '@nestjs/mongoose';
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
import type { Connection } from 'mongoose';
import { OPERATOR_FACT_SITE_READER } from '../operator-facts/operator-fact.controller';
import { TopologyOperatorFactConfigurationOwner } from '../operator-facts/topology-operator-fact-configuration.owner';
import { buildTopologyBackedOperatorFactReader } from '../operator-facts/topology-operator-fact-runtime';
import { DashboardChangeRelay } from '../dashboard-stream/dashboard-change-relay';
import { DashboardHistoryReader } from '../dashboard-stream/dashboard-history-reader';
import { SITE_ESTIMATE_HISTORY_READER } from '../dashboard-stream/dashboard-stream.controller';
import { buildSiteEstimateHistoryReader } from '../operator-facts/topology-operator-fact-runtime';
import { MeasurementConfigProjectionService } from '../services/measurement-config-projection.service';
import { MeasurementConfigProjectionEntity, MeasurementConfigProjectionSchema, MeasurementConfigHandoffReceiptEntity, MeasurementConfigHandoffReceiptSchema, MEASUREMENT_V2_DURABLE_MODELS } from '../models/measurement-v2.model';
import { MeasurementV2Service } from '../services/measurement-v2.service';
import { CONFIGURED_EVALUATION_AUTHORITY } from '../services/measurement-v2-configured-authority';
import { MeasurementConfiguredEvaluationOwner } from '../services/measurement-v2-configured-owner';
import {MeasurementV2OutboxService} from '../services/measurement-v2-outbox.service';
import { ExactCrossingMachineIntakeService } from '../operator-first/exact-crossing-machine-intake.service';

import { QueueIncidentProjectionService } from '../queue-provenance/queue-projection.service';
import { QueueIncidentDetectionEntity, QueueIncidentDetectionSchema, QueueIncidentCursorEntity, QueueIncidentCursorSchema } from '../queue-provenance/queue-projection.model';

import { MeasurementStreamRuntime,MEASUREMENT_STREAM_AUTHORITY_PORTS } from '../measurement-stream/measurement-stream-runtime';
import {MeasurementStreamAuthorityRuntimeClient} from '../measurement-stream/measurement-stream-authority-runtime-client';

const ANALYTICS_RUNTIME_PROVIDERS = [
  PolicyCoverageMonitor,
  PolicyCoverageDelivery,
  MeasurementStreamAuthorityRuntimeClient,
  MeasurementStreamRuntime,
  QueueIncidentProjectionService,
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
  DashboardChangeRelay,
  DashboardHistoryReader,
  MeasurementConfigProjectionService,
  MeasurementV2Service,
  MeasurementConfiguredEvaluationOwner,
  MeasurementV2OutboxService,
  ExactCrossingMachineIntakeService,
];

const OPERATOR_FACT_READER_PROVIDER = {
  provide: OPERATOR_FACT_SITE_READER,
  inject: [TopologyOperatorFactConfigurationOwner, getConnectionToken()],
  useFactory: (owner: TopologyOperatorFactConfigurationOwner, connection: Connection) =>
    buildTopologyBackedOperatorFactReader(owner, connection),
};

const RECORDED_CROSSING_ACTIVITY_PROVIDER = {
  provide: RECORDED_CROSSING_ACTIVITY_READER,
  inject: [TopologyOperatorFactConfigurationOwner, getConnectionToken()],
  useFactory: (owner: TopologyOperatorFactConfigurationOwner, connection: Connection) => buildRecordedCrossingActivityReader(owner, connection),
};

const SITE_ESTIMATE_HISTORY_READER_PROVIDER = {
  provide: SITE_ESTIMATE_HISTORY_READER,
  inject: [TopologyOperatorFactConfigurationOwner, getConnectionToken()],
  useFactory: (owner: TopologyOperatorFactConfigurationOwner, connection: Connection) =>
    buildSiteEstimateHistoryReader(owner, connection),
};

@Module({
  controllers:[PolicyCoverageImmutableController],
  // The episode collection is registered here rather than in the shared domain
  // list because only this module reads it, matching the LprModule pattern.
  imports: [
    ...DOMAIN_BASE_IMPORTS,
    MongooseModule.forFeature([
      { name: QueueIncidentDetectionEntity.name, schema: QueueIncidentDetectionSchema },
      { name: QueueIncidentCursorEntity.name, schema: QueueIncidentCursorSchema },
      { name: MeasurementConfigProjectionEntity.name, schema: MeasurementConfigProjectionSchema },
      { name: MeasurementConfigHandoffReceiptEntity.name, schema: MeasurementConfigHandoffReceiptSchema },
      ...MEASUREMENT_V2_DURABLE_MODELS,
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
  providers: [
    ...ANALYTICS_RUNTIME_PROVIDERS,
    {provide:MEASUREMENT_STREAM_AUTHORITY_PORTS,useExisting:MeasurementStreamAuthorityRuntimeClient},
    { provide: CONFIGURED_EVALUATION_AUTHORITY, useExisting: MeasurementConfiguredEvaluationOwner },
    TopologyOperatorFactConfigurationOwner,
    OPERATOR_FACT_READER_PROVIDER,
    SITE_ESTIMATE_HISTORY_READER_PROVIDER,
    RECORDED_CROSSING_ACTIVITY_PROVIDER,
  ],
  exports: [
    ...ANALYTICS_RUNTIME_PROVIDERS,
    OPERATOR_FACT_SITE_READER,
    SITE_ESTIMATE_HISTORY_READER,
  ],
})
export class AnalyticsRuntimeModule {}
