import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'operations_identity_enable_requests',
  versionKey: false,
  timestamps: true,
})
export class OperationsIdentityEnableRequestEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true })
  requestedBy!: string;

  @Prop({ required: true })
  requestedAt!: Date;

  @Prop()
  approvedBy?: string;

  @Prop()
  approvedAt?: Date;

  @Prop({ required: true, index: true })
  status!: string;

  @Prop({ required: true })
  reason!: string;
}

export type OperationsIdentityEnableRequestDocument =
  HydratedDocument<OperationsIdentityEnableRequestEntity>;
export const OperationsIdentityEnableRequestSchema = SchemaFactory.createForClass(
  OperationsIdentityEnableRequestEntity,
);
OperationsIdentityEnableRequestSchema.index({ tenantId: 1, siteId: 1, cameraId: 1, status: 1 });
