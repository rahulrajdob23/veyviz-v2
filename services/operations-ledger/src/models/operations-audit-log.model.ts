import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'operations_audit_logs', versionKey: false, timestamps: true })
export class OperationsAuditLogEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  entityType!: string;

  @Prop({ required: true, index: true })
  entityId!: string;

  @Prop({ required: true, index: true })
  action!: string;

  @Prop({ required: true })
  actorId!: string;

  @Prop()
  actorRole?: string;

  @Prop()
  note?: string;

  @Prop()
  requestId?: string;

  @Prop()
  commandId?: string;

  @Prop()
  commandDigest?: string;

  @Prop({ enum: [1, 2] })
  assignmentVersion?: number;

  @Prop({ type: Object })
  commandOutcome?: Record<string, unknown>;

  @Prop({ type: Object })
  evidenceRefs?: Record<string, string>;

  @Prop({ required: true, index: true })
  createdAt!: Date;
}

export const OperationsAuditLogSchema = SchemaFactory.createForClass(OperationsAuditLogEntity);
OperationsAuditLogSchema.index({ tenantId: 1, entityType: 1, entityId: 1, createdAt: -1 });
OperationsAuditLogSchema.index({ tenantId: 1, entityType: 1, entityId: 1, action: 1, 'commandOutcome.policy.revision': 1 });
OperationsAuditLogSchema.index({ tenantId: 1, commandId: 1 }, {
  unique: true, partialFilterExpression: { commandId: { $type: 'string' } },
});
