import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  CameraCalibrationCrop,
  CameraCalibrationFrameStatus,
  CameraCalibrationLetterbox,
} from '@veyviz/shared';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'camera_calibration_frames', versionKey: false })
export class CameraCalibrationFrameEntity {
  @Prop({ required: true, index: true })
  frameId!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  agentId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true, index: true })
  registryId!: string;

  @Prop({ required: true, enum: ['sd', 'hd', 'hd_ai', 'viewer_hd'] })
  streamVariant!: 'sd' | 'hd' | 'hd_ai' | 'viewer_hd';

  @Prop({ required: true })
  width!: number;

  @Prop({ required: true })
  height!: number;

  @Prop({ required: true, enum: [0, 90, 180, 270], default: 0 })
  rotationDegrees!: 0 | 90 | 180 | 270;

  @Prop({ required: true, default: false })
  mirrored!: boolean;

  @Prop({ type: Object, default: undefined })
  crop?: CameraCalibrationCrop;

  @Prop({ type: Object, default: undefined })
  letterbox?: CameraCalibrationLetterbox;

  @Prop({ required: true })
  capturedAt!: Date;

  @Prop({ required: true, index: true })
  frameHash!: string;

  @Prop({ required: true, enum: ['image/png', 'image/jpeg', 'image/webp'] })
  mimeType!: 'image/png' | 'image/jpeg' | 'image/webp';

  @Prop({ required: true })
  sizeBytes!: number;

  @Prop({ required: true })
  imageBase64!: string;

  @Prop({ required: true })
  createdAt!: Date;

  @Prop()
  createdBy?: string;

  @Prop({ required: true, default: 'hub-ui' })
  source!: 'hub-ui';

  @Prop({
    required: true,
    enum: ['active', 'superseded', 'deleted'],
    default: 'active',
    index: true,
  })
  status!: CameraCalibrationFrameStatus;
}

export type CameraCalibrationFrameDocument = HydratedDocument<CameraCalibrationFrameEntity>;

export const CameraCalibrationFrameSchema = SchemaFactory.createForClass(
  CameraCalibrationFrameEntity,
);

CameraCalibrationFrameSchema.index({ tenantId: 1, frameId: 1 }, { unique: true });
CameraCalibrationFrameSchema.index({ tenantId: 1, registryId: 1, status: 1, capturedAt: -1 });
