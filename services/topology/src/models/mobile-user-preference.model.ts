import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'mobile_user_preferences', versionKey: false, timestamps: true })
export class MobileUserPreferenceEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalSub!: string;

  @Prop({ index: true })
  selectedSiteId?: string;

  @Prop({ index: true })
  selectedFloorId?: string;

  @Prop({ type: Object })
  notificationPrefs?: Record<string, unknown>;
}

export type MobileUserPreferenceDocument =
  HydratedDocument<MobileUserPreferenceEntity>;
export const MobileUserPreferenceSchema = SchemaFactory.createForClass(
  MobileUserPreferenceEntity,
);

MobileUserPreferenceSchema.index({ tenantId: 1, principalSub: 1 }, { unique: true });
MobileUserPreferenceSchema.index({ tenantId: 1, selectedSiteId: 1 });
MobileUserPreferenceSchema.index({ tenantId: 1, selectedFloorId: 1 });
