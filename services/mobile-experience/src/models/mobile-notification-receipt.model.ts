import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'mobile_notification_receipts', versionKey: false, timestamps: true })
export class MobileNotificationReceiptEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalId!: string;

  @Prop({ required: true, index: true })
  notificationId!: string;

  @Prop({ required: true })
  readAt!: Date;

  @Prop({ required: true, index: true })
  expiresAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type MobileNotificationReceiptDocument =
  HydratedDocument<MobileNotificationReceiptEntity>;
export const MobileNotificationReceiptSchema = SchemaFactory.createForClass(
  MobileNotificationReceiptEntity,
);

MobileNotificationReceiptSchema.index(
  { tenantId: 1, principalId: 1, notificationId: 1 },
  { name: 'mobile_notification_receipt_principal_unique', unique: true },
);
MobileNotificationReceiptSchema.index(
  { tenantId: 1, principalId: 1, readAt: -1 },
  { name: 'mobile_notification_receipt_read_state' },
);
MobileNotificationReceiptSchema.index(
  { expiresAt: 1 },
  { name: 'mobile_notification_receipt_expiry_ttl', expireAfterSeconds: 0 },
);
