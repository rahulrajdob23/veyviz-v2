import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_retention_policies', versionKey: false, timestamps: true })
export class OperationsRetentionPolicyEntity {
  @Prop({ required: true, unique: true, index: true })
  tenantId!: string;

  @Prop({ required: true, default: 30 })
  observationRetentionDays!: number;

  @Prop({ required: true, default: 180 })
  resolvedEventRetentionDays!: number;

  @Prop({ required: true, default: 90 })
  evidenceMetadataRetentionDays!: number;

  @Prop({ required: true, default: 365 })
  auditLogRetentionDays!: number;

  @Prop({ required: true, default: true })
  incidentLockRetainsEvidence!: boolean;
}

export type OperationsRetentionPolicyDocument = HydratedDocument<OperationsRetentionPolicyEntity>;
export const OperationsRetentionPolicySchema = SchemaFactory.createForClass(
  OperationsRetentionPolicyEntity,
);
