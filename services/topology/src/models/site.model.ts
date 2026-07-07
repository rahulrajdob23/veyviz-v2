import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'sites', versionKey: false })
export class SiteEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  name!: string;

  @Prop({ index: true })
  groupId?: string;
}

export type SiteDocument = HydratedDocument<SiteEntity>;

export const SiteSchema = SchemaFactory.createForClass(SiteEntity);

SiteSchema.index({ tenantId: 1, groupId: 1 });
SiteSchema.index({ tenantId: 1, name: 'text' });
SiteSchema.index({ tenantId: 1, id: 1 }, { unique: true });
