import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'mobile_devices', versionKey: false, timestamps: true })
export class MobileDeviceEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalSub!: string;

  @Prop({ required: true, index: true })
  deviceId!: string;

  @Prop({ required: true })
  platform!: 'ios' | 'android' | 'web';

  @Prop({ required: true })
  appVersion!: string;

  @Prop()
  osVersion?: string;

  @Prop()
  pushTokenHash?: string;

  @Prop()
  encryptedPushToken?: string;

  @Prop()
  lastSeenAt?: Date;

  @Prop({ index: true })
  disabledAt?: Date;
}

export type MobileDeviceDocument = HydratedDocument<MobileDeviceEntity>;
export const MobileDeviceSchema = SchemaFactory.createForClass(MobileDeviceEntity);

MobileDeviceSchema.index({ tenantId: 1, deviceId: 1 }, { unique: true });
MobileDeviceSchema.index({ tenantId: 1, principalSub: 1, disabledAt: 1 });
