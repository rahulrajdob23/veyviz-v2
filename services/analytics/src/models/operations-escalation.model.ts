import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_escalations', versionKey: false, timestamps: true })
export class OperationsEscalationEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  eventId!: string;

  @Prop({ required: true })
  channel!: string;

  @Prop({ required: true })
  target!: string;

  @Prop({ required: true, index: true })
  status!: string;

  @Prop()
  reason?: string;

  @Prop({ required: true })
  createdAt!: Date;
}

export type OperationsEscalationDocument = HydratedDocument<OperationsEscalationEntity>;
export const OperationsEscalationSchema = SchemaFactory.createForClass(OperationsEscalationEntity);
OperationsEscalationSchema.index({ tenantId: 1, eventId: 1, createdAt: -1 });
