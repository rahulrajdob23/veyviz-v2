import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'operations_notification_attempts',
  versionKey: false,
  timestamps: true,
})
export class OperationsNotificationAttemptEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  ledgerEventId!: string;

  @Prop({ required: true, index: true })
  recipientUserId!: string;

  @Prop({ required: true })
  recipientRole!: string;

  @Prop({ required: true })
  channel!: string;

  @Prop()
  sentAt?: Date;

  @Prop({ required: true, index: true })
  deliveryStatus!: string;

  @Prop()
  failureReason?: string;

  @Prop({ required: true, default: 0 })
  retryCount!: number;

  @Prop({ required: true, default: 1 })
  escalationLevel!: number;
}

export type OperationsNotificationAttemptDocument =
  HydratedDocument<OperationsNotificationAttemptEntity>;
export const OperationsNotificationAttemptSchema = SchemaFactory.createForClass(
  OperationsNotificationAttemptEntity,
);
OperationsNotificationAttemptSchema.index({ tenantId: 1, ledgerEventId: 1, deliveryStatus: 1 });
