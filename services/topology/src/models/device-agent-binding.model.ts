import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'device_agent_bindings',
  versionKey: false,
  timestamps: true,
})
export class DeviceAgentBindingEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  deviceId!: string;

  @Prop({ required: true, index: true })
  agentId!: string;
}

export type DeviceAgentBindingDocument = HydratedDocument<DeviceAgentBindingEntity>;
export const DeviceAgentBindingSchema = SchemaFactory.createForClass(
  DeviceAgentBindingEntity,
);

DeviceAgentBindingSchema.index(
  { tenantId: 1, deviceId: 1, agentId: 1 },
  { unique: true },
);
DeviceAgentBindingSchema.index({ tenantId: 1, agentId: 1 });
