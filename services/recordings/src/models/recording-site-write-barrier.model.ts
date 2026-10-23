import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'recording_site_write_barriers', versionKey: false })
export class RecordingSiteWriteBarrierEntity {
  @Prop({ required: true }) _id!: string;
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) siteId!: string;
  @Prop({ default: false }) archived!: boolean;
  @Prop({ default: 0 }) activityVersion!: number;
  @Prop({ default: 0 }) uploadsExpireAt!: number;
}

export const RecordingSiteWriteBarrierSchema = SchemaFactory.createForClass(RecordingSiteWriteBarrierEntity);
