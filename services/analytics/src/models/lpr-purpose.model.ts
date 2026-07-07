import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'lpr_purpose_catalog', versionKey: false, timestamps: true })
export class LprPurposeEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  label!: string;

  @Prop({ default: true })
  enabled!: boolean;

  @Prop({ default: 0 })
  sortOrder!: number;
}

export type LprPurposeDocument = HydratedDocument<LprPurposeEntity>;

export const LprPurposeSchema = SchemaFactory.createForClass(LprPurposeEntity);

LprPurposeSchema.index({ tenantId: 1, label: 1 }, { unique: true });
LprPurposeSchema.index({ tenantId: 1, enabled: 1, sortOrder: 1, label: 1 });
