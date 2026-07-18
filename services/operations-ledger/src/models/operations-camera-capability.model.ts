import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_camera_capabilities', versionKey: false, timestamps: true })
export class OperationsCameraCapabilityEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true, default: true })
  detectionEnabled!: boolean;

  @Prop({ required: true, default: true })
  trackingEnabled!: boolean;

  @Prop({ required: true, default: false })
  faceDetectionEnabled!: boolean;

  @Prop({ required: true, default: false })
  faceRecognitionEnabled!: boolean;

  @Prop({ required: true, default: false, index: true })
  faceEligible!: boolean;

  @Prop({ required: true, default: '' })
  faceEligibilityReason!: string;

  @Prop({ type: Object, required: true })
  evidenceHealth!: Record<string, unknown>;

  @Prop({ type: [String], default: [] })
  usedByRuleIds!: string[];

  @Prop({ required: true })
  updatedAt!: Date;
}

export type OperationsCameraCapabilityDocument = HydratedDocument<OperationsCameraCapabilityEntity>;
export const OperationsCameraCapabilitySchema = SchemaFactory.createForClass(
  OperationsCameraCapabilityEntity,
);
OperationsCameraCapabilitySchema.index({ tenantId: 1, cameraId: 1 }, { unique: true });
