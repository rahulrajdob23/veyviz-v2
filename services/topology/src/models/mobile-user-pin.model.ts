import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

export type MobileUserPinTargetType = 'camera' | 'site' | 'floor' | 'zone';

@Schema({ collection: 'mobile_user_pins', versionKey: false, timestamps: true })
export class MobileUserPinEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalSub!: string;

  @Prop({ required: true, enum: ['camera', 'site', 'floor', 'zone'], index: true })
  targetType!: MobileUserPinTargetType;

  @Prop({ required: true, index: true })
  targetId!: string;

  @Prop()
  displayOrder?: number;
}

export type MobileUserPinDocument = HydratedDocument<MobileUserPinEntity>;
export const MobileUserPinSchema = SchemaFactory.createForClass(MobileUserPinEntity);

MobileUserPinSchema.index(
  { tenantId: 1, principalSub: 1, targetType: 1, targetId: 1 },
  { unique: true },
);
MobileUserPinSchema.index({ tenantId: 1, principalSub: 1, displayOrder: 1 });
MobileUserPinSchema.index({ tenantId: 1, targetType: 1, targetId: 1 });
