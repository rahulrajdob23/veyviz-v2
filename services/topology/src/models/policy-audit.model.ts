import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'policy_audit', versionKey: false, timestamps: true })
export class PolicyAuditEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  actorId!: string;

  @Prop({ required: true })
  action!: string;

  @Prop({ required: true })
  decision!: 'allow' | 'deny';

  @Prop()
  reason?: string;

  @Prop({ type: Object })
  context?: Record<string, unknown>;

  @Prop({ required: true, index: true })
  entryHash!: string;

  @Prop()
  prevHash?: string;

  @Prop({ default: 'api-gateway' })
  writeSource?: string;

  @Prop()
  requestId?: string;

  @Prop()
  sourceIp?: string;

  @Prop()
  userAgent?: string;

  @Prop({ required: true })
  expiresAt!: Date;
}

export type PolicyAuditDocument = HydratedDocument<PolicyAuditEntity>;
export const PolicyAuditSchema = SchemaFactory.createForClass(PolicyAuditEntity);

PolicyAuditSchema.index({ tenantId: 1, createdAt: -1, _id: -1 });
PolicyAuditSchema.index({ tenantId: 1, entryHash: 1 }, { unique: true });
PolicyAuditSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
