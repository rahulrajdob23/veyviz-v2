import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'device_camera_bindings',
  versionKey: false,
  timestamps: true,
})
export class DeviceCameraBindingEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  deviceId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ index: true })
  agentId?: string;

  @Prop({ index: true })
  siteId?: string;
}

export type DeviceCameraBindingDocument = HydratedDocument<DeviceCameraBindingEntity>;
export const DeviceCameraBindingSchema = SchemaFactory.createForClass(
  DeviceCameraBindingEntity,
);

DeviceCameraBindingSchema.index(
  { tenantId: 1, deviceId: 1, cameraId: 1 },
  { unique: true },
);
DeviceCameraBindingSchema.index({ tenantId: 1, cameraId: 1 });
