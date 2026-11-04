import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { QueueProvenance } from '../queue-provenance';

export type AlertIncidentDetectionFacts = {
  sourceEventId: string;
  sourceKind?: 'manual';
  incidentId: string;
  occurredAt: number;
  cameraId: string;
  siteId?: string;
  floorId?: string;
  floorName?: string;
  zoneId?: string;
  zoneName?: string;
  type: string;
  category?: string;
  severity: string;
  testReplay?: boolean;
};

export type QueueIncidentDetectionFacts = AlertIncidentDetectionFacts & {
  queueProvenance: QueueProvenance;
  status?: 'active' | 'closed';
  incidentFirstSeenAt?: number;
  receivedAt?: number;
  originalEventType?: string;
  cameraName?: string;
  agentId?: string;
};

export type AlertIncidentChangeOperation =
  | 'create'
  | 'correct'
  | 'reassign'
  | 'delete';

@Schema({
  collection: 'alerts_incident_changes',
  versionKey: false,
  timestamps: true,
})
export class AlertsIncidentChangeEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  /** Mutation identity; unlike sourceEventId, this changes for each correction. */
  @Prop({ required: true })
  eventId!: string;

  @Prop({ required: true })
  revision!: number;

  /** Stable identity of the underlying alert detection. */
  @Prop({ required: true })
  sourceEventId!: string;

  @Prop({ required: true, enum: ['create', 'correct', 'reassign', 'delete'] })
  operation!: AlertIncidentChangeOperation;

  @Prop({ type: Object, default: null })
  before!: AlertIncidentDetectionFacts | null;

  @Prop({ type: Object, default: null })
  after!: AlertIncidentDetectionFacts | null;

  @Prop({ enum: ['alerts.incidents.queue.v1'] })
  queueContractVersion?: 'alerts.incidents.queue.v1';
  @Prop({ enum: ['detection', 'incident_status', 'no_queue_change'] })
  queueOperation?: 'detection' | 'incident_status' | 'no_queue_change';
  @Prop({ type: Object })
  queueBefore?: QueueIncidentDetectionFacts | null;
  @Prop({ type: Object })
  queueAfter?: QueueIncidentDetectionFacts | null;
}

export type AlertsIncidentChangeDocument =
  HydratedDocument<AlertsIncidentChangeEntity>;
export const AlertsIncidentChangeSchema = SchemaFactory.createForClass(
  AlertsIncidentChangeEntity,
);
AlertsIncidentChangeSchema.index(
  { tenantId: 1, revision: 1 },
  { unique: true, name: 'alerts_incident_changes_tenant_revision' },
);
AlertsIncidentChangeSchema.index(
  { tenantId: 1, eventId: 1 },
  { unique: true, name: 'alerts_incident_changes_tenant_event' },
);
AlertsIncidentChangeSchema.index({
  tenantId: 1,
  sourceEventId: 1,
  revision: 1,
});

@Schema({ collection: 'alerts_incident_change_cursors', versionKey: false })
export class AlertsIncidentChangeCursorEntity {
  @Prop({ required: true, unique: true })
  tenantId!: string;

  @Prop({ required: true, default: 0 })
  revision!: number;

  /** A new empty owner epoch; never inferred from its oldest event-time. */
  @Prop({ immutable: true })
  historyCheckpointId?: string;

  @Prop({ type: Date, immutable: true })
  historyVerifiedFrom?: Date;

  @Prop({ type: Date })
  historyRetentionFloor?: Date;

  @Prop()
  historyValid?: boolean;
}

export type AlertsIncidentChangeCursorDocument =
  HydratedDocument<AlertsIncidentChangeCursorEntity>;
export const AlertsIncidentChangeCursorSchema = SchemaFactory.createForClass(
  AlertsIncidentChangeCursorEntity,
);
