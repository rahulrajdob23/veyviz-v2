import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'devices', versionKey: false, timestamps: true })
export class DeviceEntity {
  @Prop({ required: true, index: true })
  deviceId!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, default: 'active', index: true })
  status!: string;

  @Prop()
  fingerprint?: string;

  @Prop()
  siteId?: string;

  @Prop()
  cameraId?: string;

  @Prop()
  lastSeen?: Date;

  @Prop({ default: false })
  mqttIdentityEnabled?: boolean;

  @Prop()
  mqttUsername?: string;

  @Prop({ default: 0 })
  mqttCredentialVersion?: number;
}

export type DeviceDocument = HydratedDocument<DeviceEntity>;
export const DeviceSchema = SchemaFactory.createForClass(DeviceEntity);

DeviceSchema.index({ tenantId: 1, deviceId: 1 }, { unique: true });
