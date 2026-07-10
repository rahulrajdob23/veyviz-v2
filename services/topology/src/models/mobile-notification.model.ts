import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'mobile_notifications', versionKey: false, timestamps: true })
export class MobileNotificationEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalSub!: string;

  @Prop({ index: true })
  deviceId?: string;

  @Prop({ required: true, index: true })
  notificationId!: string;

  @Prop({ required: true })
  type!: string;

  @Prop({ required: true })
  title!: string;

  @Prop()
  body?: string;

  @Prop({ index: true })
  resourceType?: 'alert' | 'camera' | 'recording' | 'lnpr' | 'site';

  @Prop({ index: true })
  resourceId?: string;

  @Prop({ required: true })
  dedupeKey!: string;

  @Prop({ index: true })
  readAt?: Date;

  @Prop()
  expiresAt?: Date;
}

export type MobileNotificationDocument = HydratedDocument<MobileNotificationEntity>;
export const MobileNotificationSchema = SchemaFactory.createForClass(MobileNotificationEntity);

MobileNotificationSchema.index({ tenantId: 1, notificationId: 1 }, { unique: true });
MobileNotificationSchema.index({
  tenantId: 1,
  principalSub: 1,
  readAt: 1,
  createdAt: -1,
});
MobileNotificationSchema.index({
  tenantId: 1,
  principalSub: 1,
  resourceType: 1,
  resourceId: 1,
});
MobileNotificationSchema.index(
  { tenantId: 1, principalSub: 1, dedupeKey: 1 },
  {
    unique: true,
    partialFilterExpression: { dedupeKey: { $type: 'string' } },
  },
);
MobileNotificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
