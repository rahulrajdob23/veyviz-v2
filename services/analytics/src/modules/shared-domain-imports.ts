import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { MongooseModule } from '@nestjs/mongoose';
import { MongoModule } from '../config/mongo.module';
import { AlertEntity, AlertSchema } from '../models/alert.model';
import { AgentEntity, AgentSchema } from '../models/agent.model';
import { CameraEntity, CameraSchema } from '../models/camera.model';
import { LnprEventEntity, LnprEventSchema } from '../models/lnpr-event.model';
import { LprPurposeEntity, LprPurposeSchema } from '../models/lpr-purpose.model';
import { LprVehiclePolicyEntity, LprVehiclePolicySchema } from '../models/lpr-vehicle-policy.model';
import { LprVisitSessionEntity, LprVisitSessionSchema } from '../models/lpr-visit-session.model';
import { ZoneEntity, ZoneSchema } from '../models/zone.model';
import { PerimeterEntity, PerimeterSchema } from '../models/perimeter.model';
import { PerimeterEventEntity, PerimeterEventSchema } from '../models/perimeter-event.model';
import {
  OperationsAreaCameraMappingEntity,
  OperationsAreaCameraMappingSchema,
} from '../models/operations-area-camera-mapping.model';
import { OperationsAreaEntity, OperationsAreaSchema } from '../models/operations-area.model';
import {
  OperationsAuditLogEntity,
  OperationsAuditLogSchema,
} from '../models/operations-audit-log.model';
import {
  OperationsCalibrationSyncEntity,
  OperationsCalibrationSyncSchema,
} from '../models/operations-calibration-sync.model';
import {
  OperationsCameraCapabilityEntity,
  OperationsCameraCapabilitySchema,
} from '../models/operations-camera-capability.model';
import {
  OperationsContextEntity,
  OperationsContextSchema,
} from '../models/operations-context.model';
import {
  OperationsDeadLetterEntity,
  OperationsDeadLetterSchema,
} from '../models/operations-dead-letter.model';
import {
  OperationsEscalationEntity,
  OperationsEscalationSchema,
} from '../models/operations-escalation.model';
import {
  OperationsEvidenceHealthSnapshotEntity,
  OperationsEvidenceHealthSnapshotSchema,
} from '../models/operations-evidence-health-snapshot.model';
import {
  OperationsFinancialBasisEntity,
  OperationsFinancialBasisSchema,
} from '../models/operations-financial-basis.model';
import {
  OperationsIdentityEnableRequestEntity,
  OperationsIdentityEnableRequestSchema,
} from '../models/operations-identity-enable-request.model';
import {
  OperationsIngestionCheckpointEntity,
  OperationsIngestionCheckpointSchema,
} from '../models/operations-ingestion-checkpoint.model';
import {
  OperationsLedgerEventEntity,
  OperationsLedgerEventSchema,
} from '../models/operations-ledger-event.model';
import {
  OperationsLedgerOutboxEventEntity,
  OperationsLedgerOutboxEventSchema,
} from '../models/operations-ledger-outbox-event.model';
import {
  OperationsLedgerSettingsEntity,
  OperationsLedgerSettingsSchema,
} from '../models/operations-ledger-settings.model';
import {
  OperationsNotificationAttemptEntity,
  OperationsNotificationAttemptSchema,
} from '../models/operations-notification-attempt.model';
import {
  OperationsObservationEntity,
  OperationsObservationSchema,
} from '../models/operations-observation.model';
import {
  OperationsRetentionPolicyEntity,
  OperationsRetentionPolicySchema,
} from '../models/operations-retention-policy.model';
import { OperationsReportEntity, OperationsReportSchema } from '../models/operations-report.model';
import { OperationsRuleEntity, OperationsRuleSchema } from '../models/operations-rule.model';
import {
  DASHBOARD_PROJECTION_MODEL,
  DashboardReadModelProjectionSchema,
} from '../services/dashboard-projection.store';

const MODEL_DEFINITIONS = [
  { name: AlertEntity.name, schema: AlertSchema },
  { name: CameraEntity.name, schema: CameraSchema },
  { name: ZoneEntity.name, schema: ZoneSchema },
  { name: AgentEntity.name, schema: AgentSchema },
  { name: PerimeterEntity.name, schema: PerimeterSchema },
  { name: PerimeterEventEntity.name, schema: PerimeterEventSchema },
  { name: LnprEventEntity.name, schema: LnprEventSchema },
  { name: LprVisitSessionEntity.name, schema: LprVisitSessionSchema },
  { name: LprVehiclePolicyEntity.name, schema: LprVehiclePolicySchema },
  { name: LprPurposeEntity.name, schema: LprPurposeSchema },
  { name: OperationsLedgerSettingsEntity.name, schema: OperationsLedgerSettingsSchema },
  { name: OperationsIngestionCheckpointEntity.name, schema: OperationsIngestionCheckpointSchema },
  { name: OperationsDeadLetterEntity.name, schema: OperationsDeadLetterSchema },
  { name: OperationsCalibrationSyncEntity.name, schema: OperationsCalibrationSyncSchema },
  { name: OperationsObservationEntity.name, schema: OperationsObservationSchema },
  { name: OperationsAreaEntity.name, schema: OperationsAreaSchema },
  { name: OperationsAreaCameraMappingEntity.name, schema: OperationsAreaCameraMappingSchema },
  { name: OperationsRuleEntity.name, schema: OperationsRuleSchema },
  { name: OperationsFinancialBasisEntity.name, schema: OperationsFinancialBasisSchema },
  { name: OperationsContextEntity.name, schema: OperationsContextSchema },
  { name: OperationsCameraCapabilityEntity.name, schema: OperationsCameraCapabilitySchema },
  {
    name: OperationsEvidenceHealthSnapshotEntity.name,
    schema: OperationsEvidenceHealthSnapshotSchema,
  },
  { name: OperationsLedgerEventEntity.name, schema: OperationsLedgerEventSchema },
  { name: OperationsLedgerOutboxEventEntity.name, schema: OperationsLedgerOutboxEventSchema },
  { name: OperationsEscalationEntity.name, schema: OperationsEscalationSchema },
  { name: OperationsNotificationAttemptEntity.name, schema: OperationsNotificationAttemptSchema },
  { name: OperationsRetentionPolicyEntity.name, schema: OperationsRetentionPolicySchema },
  { name: OperationsReportEntity.name, schema: OperationsReportSchema },
  {
    name: OperationsIdentityEnableRequestEntity.name,
    schema: OperationsIdentityEnableRequestSchema,
  },
  { name: OperationsAuditLogEntity.name, schema: OperationsAuditLogSchema },
  { name: DASHBOARD_PROJECTION_MODEL, schema: DashboardReadModelProjectionSchema },
];

export const DOMAIN_BASE_IMPORTS = [
  ConfigModule.forRoot({ isGlobal: true }),
  ScheduleModule.forRoot(),
  MongoModule,
  MongooseModule.forFeature(MODEL_DEFINITIONS),
];
