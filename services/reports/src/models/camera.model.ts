import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'cameras', versionKey: false })
export class CameraEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  agentId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ index: true })
  zoneId?: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({ type: [String], default: [] })
  labels!: string[];

  @Prop({ default: true })
  permitted!: boolean;

  @Prop()
  floorLabel?: string;

  @Prop()
  zoneLabel?: string;

  @Prop({ required: true })
  rtspUrl!: string;
}

export type CameraDocument = HydratedDocument<CameraEntity>;
export const CameraSchema = SchemaFactory.createForClass(CameraEntity);

CameraSchema.index({ tenantId: 1, agentId: 1 });
CameraSchema.index({ tenantId: 1, id: 1 }, { unique: true });
CameraSchema.index({ tenantId: 1, agentId: 1, cameraId: 1 }, { unique: true });
CameraSchema.index({ tenantId: 1, siteId: 1 });
