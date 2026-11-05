import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'alerts_incident_journal',
  versionKey: false,
  timestamps: true,
})
export class AlertsIncidentJournalEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  revision!: number;

  @Prop({ required: true })
  sourceEventId!: string;

  @Prop({ required: true })
  incidentId!: string;

  @Prop({ required: true, index: true })
  occurredAt!: number;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop() ledgerCameraId?: string;

  @Prop()
  siteId?: string;

  @Prop()
  floorId?: string;

  @Prop()
  floorName?: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop({ required: true })
  type!: string;

  @Prop()
  category?: string;

  @Prop({ required: true })
  severity!: string;

  @Prop()
  testReplay?: boolean;

  @Prop() actorId?: string;
  @Prop() action?: string;
  @Prop() ledgerFactDigest?: string;
  @Prop({ type: Object }) evidenceRefs?: Record<string, string>;
}

export type AlertsIncidentJournalDocument =
  HydratedDocument<AlertsIncidentJournalEntity>;

export const AlertsIncidentJournalSchema = SchemaFactory.createForClass(
  AlertsIncidentJournalEntity,
);

AlertsIncidentJournalSchema.index(
  { tenantId: 1, revision: 1 },
  { unique: true, name: 'alerts_incident_journal_tenant_revision' },
);
AlertsIncidentJournalSchema.index(
  { tenantId: 1, sourceEventId: 1 },
  { unique: true, name: 'alerts_incident_journal_source_event' },
);
AlertsIncidentJournalSchema.index({ tenantId: 1, revision: 1, occurredAt: 1 });

@Schema({ collection: 'alerts_incident_journal_cursors', versionKey: false })
export class AlertsIncidentJournalCursorEntity {
  @Prop({ required: true, unique: true })
  tenantId!: string;

  @Prop({ required: true, default: 0 })
  revision!: number;
}

export type AlertsIncidentJournalCursorDocument =
  HydratedDocument<AlertsIncidentJournalCursorEntity>;

export const AlertsIncidentJournalCursorSchema = SchemaFactory.createForClass(
  AlertsIncidentJournalCursorEntity,
);
