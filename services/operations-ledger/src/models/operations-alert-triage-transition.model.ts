import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { AlertTriageEvent } from '@veyviz/contracts';

// Separate from operational exceptions: triage does not invent an area or a rule.
@Schema({ collection: 'operations_alert_triage_transitions', versionKey: false })
export class OperationsAlertTriageTransitionEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) transitionId!: string;
  @Prop({ required: true }) incidentId!: string;
  @Prop({ required: true }) cameraId!: string;
  @Prop({ required: true }) triageVersion!: number;
  @Prop({ required: true }) occurredAt!: number;
  @Prop() siteId?: string;
  @Prop({ required: true }) payloadDigest!: string;
  @Prop({ type: Object, required: true }) event!: AlertTriageEvent;
}

export const OperationsAlertTriageTransitionSchema = SchemaFactory.createForClass(
  OperationsAlertTriageTransitionEntity,
);
OperationsAlertTriageTransitionSchema.index(
  { tenantId: 1, transitionId: 1 },
  { unique: true, name: 'operations_alert_triage_transition_unique' },
);
OperationsAlertTriageTransitionSchema.index(
  { tenantId: 1, incidentId: 1, triageVersion: -1 },
  { unique: true, name: 'operations_alert_triage_version_unique' },
);
OperationsAlertTriageTransitionSchema.index(
  { tenantId: 1, cameraId: 1, occurredAt: -1 },
  { name: 'operations_alert_triage_camera_time' },
);
OperationsAlertTriageTransitionSchema.index(
  { tenantId: 1, occurredAt: -1, transitionId: -1 },
  { name: 'operations_alert_triage_report_cursor' },
);
