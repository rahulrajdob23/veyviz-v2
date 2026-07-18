import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'operations_evidence_health_snapshots',
  versionKey: false,
  timestamps: true,
})
export class OperationsEvidenceHealthSnapshotEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  eventId!: string;

  @Prop({ required: true, index: true })
  status!: string;

  @Prop({ type: [String], default: [] })
  reasons!: string[];

  @Prop({ required: true })
  message!: string;

  @Prop({ required: true, default: false, index: true })
  eventIncidentLocked!: boolean;
}

export type OperationsEvidenceHealthSnapshotDocument =
  HydratedDocument<OperationsEvidenceHealthSnapshotEntity>;
export const OperationsEvidenceHealthSnapshotSchema = SchemaFactory.createForClass(
  OperationsEvidenceHealthSnapshotEntity,
);
OperationsEvidenceHealthSnapshotSchema.index({ tenantId: 1, eventId: 1 });
