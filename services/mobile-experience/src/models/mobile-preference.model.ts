import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'mobile_preferences', versionKey: false, timestamps: true })
export class MobilePreferenceEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalId!: string;

  @Prop()
  selectedSiteId?: string;

  @Prop()
  selectedFloorId?: string;

  @Prop({ required: true, default: true })
  criticalAlerts!: boolean;

  @Prop({ required: true, default: true })
  systemUpdates!: boolean;

  @Prop({ required: true, default: true })
  lnprHits!: boolean;

  @Prop({ required: true, default: false })
  backgroundPush!: boolean;

  @Prop({ required: true, enum: ['sd'], default: 'sd' })
  defaultCameraQuality!: 'sd';

  @Prop({ required: true, default: false })
  autoStartLive!: boolean;

  @Prop({ required: true, min: 0, default: 0 })
  revision!: number;

  @Prop({ type: [String], default: [] })
  recentMutationIds!: string[];

  createdAt?: Date;
  updatedAt?: Date;
}

export type MobilePreferenceDocument = HydratedDocument<MobilePreferenceEntity>;
export const MobilePreferenceSchema = SchemaFactory.createForClass(MobilePreferenceEntity);

MobilePreferenceSchema.index(
  { tenantId: 1, principalId: 1 },
  { name: 'mobile_preference_authority_unique', unique: true },
);
