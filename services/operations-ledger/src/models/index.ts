import { OperationsTaskWorkflowEntity, OperationsTaskWorkflowSchema } from './operations-task-workflow.model';
import {
  OperationsAreaCameraMappingEntity,
  OperationsAreaCameraMappingSchema,
} from './operations-area-camera-mapping.model';
import { OperationsAreaEntity, OperationsAreaSchema } from './operations-area.model';
import { OperationsAuditLogEntity, OperationsAuditLogSchema } from './operations-audit-log.model';
import {
  OperationsCalibrationSyncEntity,
  OperationsCalibrationSyncSchema,
} from './operations-calibration-sync.model';
import {
  OperationsCameraCapabilityEntity,
  OperationsCameraCapabilitySchema,
} from './operations-camera-capability.model';
import { OperationsContextEntity, OperationsContextSchema } from './operations-context.model';
import { OperationsVisitEntity, OperationsVisitSchema } from './operations-visit.model';
import { OperationsGuestIdentityEntity, OperationsGuestIdentitySchema } from './operations-guest-identity.model';
import { OperationsGuestIdentityPolicyEntity, OperationsGuestIdentityPolicySchema } from './operations-guest-identity-policy.model';
import {
  OperationsDeadLetterEntity,
  OperationsDeadLetterSchema,
} from './operations-dead-letter.model';
import {
  OperationsEscalationEntity,
  OperationsEscalationSchema,
} from './operations-escalation.model';
import {
  OperationsEvidenceHealthSnapshotEntity,
  OperationsEvidenceHealthSnapshotSchema,
} from './operations-evidence-health-snapshot.model';
import {
  OperationsFinancialBasisEntity,
  OperationsFinancialBasisSchema,
} from './operations-financial-basis.model';
import {
  OperationsIdentityEnableRequestEntity,
  OperationsIdentityEnableRequestSchema,
} from './operations-identity-enable-request.model';
import {
  OperationsIngestionCheckpointEntity,
  OperationsIngestionCheckpointSchema,
} from './operations-ingestion-checkpoint.model';
import {
  OperationsLedgerEventEntity,
  OperationsLedgerEventSchema,
} from './operations-ledger-event.model';
import {
  OperationsLedgerOutboxEventEntity,
  OperationsLedgerOutboxEventSchema,
} from './operations-ledger-outbox-event.model';
import {
  OperationsLedgerSettingsEntity,
  OperationsLedgerSettingsSchema,
} from './operations-ledger-settings.model';
import {
  OperationsObservationEntity,
  OperationsObservationSchema,
} from './operations-observation.model';
import {
  OperationsRetentionPolicyEntity,
  OperationsRetentionPolicySchema,
} from './operations-retention-policy.model';
import { OperationsReportEntity, OperationsReportSchema } from './operations-report.model';
import { OperationsRuleEntity, OperationsRuleSchema } from './operations-rule.model';
import { OperationsAlertTriageTransitionEntity, OperationsAlertTriageTransitionSchema } from './operations-alert-triage-transition.model';
import { OperationsAlertTriageTenantFenceEntity, OperationsAlertTriageTenantFenceSchema } from './operations-alert-triage-tenant-fence.model';

export const OPERATIONS_LEDGER_MODEL_DEFINITIONS = [
  { name: OperationsTaskWorkflowEntity.name, schema: OperationsTaskWorkflowSchema },
  { name: OperationsAlertTriageTransitionEntity.name, schema: OperationsAlertTriageTransitionSchema },
  { name: OperationsAlertTriageTenantFenceEntity.name, schema: OperationsAlertTriageTenantFenceSchema },
  { name: OperationsLedgerSettingsEntity.name, schema: OperationsLedgerSettingsSchema },
  { name: OperationsIngestionCheckpointEntity.name, schema: OperationsIngestionCheckpointSchema },
  { name: OperationsDeadLetterEntity.name, schema: OperationsDeadLetterSchema },
  { name: OperationsLedgerOutboxEventEntity.name, schema: OperationsLedgerOutboxEventSchema },
  { name: OperationsCalibrationSyncEntity.name, schema: OperationsCalibrationSyncSchema },
  { name: OperationsObservationEntity.name, schema: OperationsObservationSchema },
  { name: OperationsAreaEntity.name, schema: OperationsAreaSchema },
  { name: OperationsAreaCameraMappingEntity.name, schema: OperationsAreaCameraMappingSchema },
  { name: OperationsRuleEntity.name, schema: OperationsRuleSchema },
  { name: OperationsFinancialBasisEntity.name, schema: OperationsFinancialBasisSchema },
  { name: OperationsContextEntity.name, schema: OperationsContextSchema },
  { name: OperationsVisitEntity.name, schema: OperationsVisitSchema },
  { name: OperationsGuestIdentityEntity.name, schema: OperationsGuestIdentitySchema },
  { name: OperationsGuestIdentityPolicyEntity.name, schema: OperationsGuestIdentityPolicySchema },
  { name: OperationsCameraCapabilityEntity.name, schema: OperationsCameraCapabilitySchema },
  {
    name: OperationsEvidenceHealthSnapshotEntity.name,
    schema: OperationsEvidenceHealthSnapshotSchema,
  },
  { name: OperationsLedgerEventEntity.name, schema: OperationsLedgerEventSchema },
  { name: OperationsEscalationEntity.name, schema: OperationsEscalationSchema },
  { name: OperationsRetentionPolicyEntity.name, schema: OperationsRetentionPolicySchema },
  {
    name: OperationsIdentityEnableRequestEntity.name,
    schema: OperationsIdentityEnableRequestSchema,
  },
  { name: OperationsReportEntity.name, schema: OperationsReportSchema },
  { name: OperationsAuditLogEntity.name, schema: OperationsAuditLogSchema },
] as const;
