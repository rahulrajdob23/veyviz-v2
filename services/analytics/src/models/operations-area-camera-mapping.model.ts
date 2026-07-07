import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_area_camera_mappings', versionKey: false, timestamps: true })
export class OperationsAreaCameraMappingEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  areaId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ type: Object, required: true })
  drawingRef!: Record<string, unknown>;

  @Prop({ required: true, index: true })
  role!: string;

  @Prop({ required: true, default: true })
  enabled!: boolean;
}

export type OperationsAreaCameraMappingDocument =
  HydratedDocument<OperationsAreaCameraMappingEntity>;
export const OperationsAreaCameraMappingSchema = SchemaFactory.createForClass(
  OperationsAreaCameraMappingEntity,
);
OperationsAreaCameraMappingSchema.index({ tenantId: 1, id: 1 }, { unique: true });
OperationsAreaCameraMappingSchema.index({ tenantId: 1, siteId: 1, areaId: 1 });
