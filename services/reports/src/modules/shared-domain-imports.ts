import {ReportGenerationRequestEntity, ReportGenerationRequestSchema} from '../models/report-generation-request.model';
import { ConfigModule } from '@nestjs/config';
import { ReportRunEntity, ReportRunSchema } from '../models/report-run.model';
import { ScheduleModule } from '@nestjs/schedule';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { ReportsObservabilityModule } from '../config/observability.module';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { RecordingEntity, RecordingSchema } from '../models/recording.model';
import { OccupancyEventEntity, OccupancyEventSchema } from '../models/occupancy-event.model';
import { LiveStateEntity, LiveStateSchema } from '../models/livestate.model';
import { PerimeterEntity, PerimeterSchema } from '../models/perimeter.model';
import { PerimeterEventEntity, PerimeterEventSchema } from '../models/perimeter-event.model';
import { ReportSettingsEntity, ReportSettingsSchema } from '../models/report-settings.model';
import { DeliveryAttemptEntity, DeliveryAttemptSchema } from '../models/delivery-attempt.model';
import { DeliveryJobEntity, DeliveryJobSchema } from '../models/delivery-job.model';
import {
  ScheduledReportTickEntity,
  ScheduledReportTickSchema,
} from '../models/scheduled-report-tick.model';
import {
  ReportDeliveryEventEntity,
  ReportDeliveryEventSchema,
} from '../models/report-delivery-event.model';
import {
  TenantCatalogStateEntity,
  TenantCatalogStateSchema,
} from '../models/tenant-catalog-state.model';
import {
  ReportIncidentTimeBucketEntity,
  ReportIncidentTimeBucketSchema,
  ReportIncidentTimeBucketCursorEntity,
  ReportIncidentTimeBucketCursorSchema,
  ReportIncidentDetectionEntity,
  ReportIncidentDetectionSchema,
  ReportIncidentMutationEntity,
  ReportIncidentMutationSchema,
  ReportIncidentProjectionCursorEntity,
  ReportIncidentProjectionCursorSchema,
} from '../models/incident-projection.model';

const MODEL_DEFINITIONS = [
  { name: ReportGenerationRequestEntity.name, schema: ReportGenerationRequestSchema },
  { name: ReportRunEntity.name, schema: ReportRunSchema },
  { name: CameraEntity.name, schema: CameraSchema },
  { name: AlertEntity.name, schema: AlertSchema },
  { name: AgentEntity.name, schema: AgentSchema },
  { name: RecordingEntity.name, schema: RecordingSchema },
  { name: OccupancyEventEntity.name, schema: OccupancyEventSchema },
  { name: LiveStateEntity.name, schema: LiveStateSchema },
  { name: PerimeterEntity.name, schema: PerimeterSchema },
  { name: PerimeterEventEntity.name, schema: PerimeterEventSchema },
  { name: ReportSettingsEntity.name, schema: ReportSettingsSchema },
  { name: DeliveryJobEntity.name, schema: DeliveryJobSchema },
  { name: DeliveryAttemptEntity.name, schema: DeliveryAttemptSchema },
  { name: ReportDeliveryEventEntity.name, schema: ReportDeliveryEventSchema },
  { name: ScheduledReportTickEntity.name, schema: ScheduledReportTickSchema },
  { name: TenantCatalogStateEntity.name, schema: TenantCatalogStateSchema },
  { name: ReportIncidentProjectionCursorEntity.name, schema: ReportIncidentProjectionCursorSchema },
  { name: ReportIncidentDetectionEntity.name, schema: ReportIncidentDetectionSchema },
  { name: ReportIncidentMutationEntity.name, schema: ReportIncidentMutationSchema },
  { name: ReportIncidentTimeBucketEntity.name, schema: ReportIncidentTimeBucketSchema },
  { name: ReportIncidentTimeBucketCursorEntity.name, schema: ReportIncidentTimeBucketCursorSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  ScheduleModule.forRoot(),
  ReportsObservabilityModule,
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
