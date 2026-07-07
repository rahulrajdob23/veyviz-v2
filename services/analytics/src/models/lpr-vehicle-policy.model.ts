import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'lpr_vehicle_policies', versionKey: false, timestamps: true })
export class LprVehiclePolicyEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  plateText!: string;

  @Prop({ required: true, index: true })
  normalizedPlateText!: string;

  @Prop({ required: true, enum: ['log_only', 'monitor', 'restrict', 'auto_allow'] })
  mode!: string;

  @Prop({ default: true })
  enabled!: boolean;

  @Prop({ default: false })
  alertOnDetection!: boolean;

  @Prop({ default: false })
  automateGateAccess!: boolean;

  @Prop({ default: false })
  restrictEntry!: boolean;

  @Prop()
  alertTypeKey?: string;

  @Prop({ enum: ['low', 'medium', 'high', 'critical'] })
  severity?: string;

  @Prop()
  notes?: string;

  @Prop()
  expiresAt?: number;

  @Prop()
  createdBy?: string;

  @Prop()
  updatedBy?: string;
}

export type LprVehiclePolicyDocument = HydratedDocument<LprVehiclePolicyEntity>;

export const LprVehiclePolicySchema =
  SchemaFactory.createForClass(LprVehiclePolicyEntity);

LprVehiclePolicySchema.index({ tenantId: 1, normalizedPlateText: 1 }, { unique: true });
LprVehiclePolicySchema.index({ tenantId: 1, enabled: 1, mode: 1 });
