import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  CameraCalibrationDetectionGate,
  CameraCalibrationEntranceLine,
  CameraCalibrationFrame,
  CameraCalibrationIgnoreRegion,
  CameraCalibrationPerimeterPolygon,
  CameraCalibrationStatus,
  CameraCalibrationValidationError,
} from '@veyviz/shared';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'camera_calibrations', versionKey: false })
export class CameraCalibrationEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  registryId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true, index: true })
  agentId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ index: true })
  zoneId?: string;

  @Prop({
    required: true,
    enum: ['draft', 'published', 'disabled', 'deleted', 'invalidated'],
    default: 'draft',
    index: true,
  })
  status!: CameraCalibrationStatus;

  @Prop()
  calibrationVersion?: number;

  @Prop({ required: true, default: '1' })
  schemaVersion!: '1';

  @Prop({ type: Object, required: true })
  frame!: CameraCalibrationFrame;

  @Prop({ type: [Object], default: [] })
  entranceLines!: CameraCalibrationEntranceLine[];

  @Prop({ type: [Object], default: [] })
  perimeterPolygons!: CameraCalibrationPerimeterPolygon[];

  @Prop({ type: [Object], default: [] })
  ignoreRegions!: CameraCalibrationIgnoreRegion[];

  @Prop({ type: Object, default: undefined })
  detectionGate?: CameraCalibrationDetectionGate;

  @Prop({ type: [Object], default: [] })
  validationErrors!: CameraCalibrationValidationError[];

  @Prop({ required: true })
  createdAt!: Date;

  @Prop()
  createdBy?: string;

  @Prop({ required: true })
  updatedAt!: Date;

  @Prop()
  updatedBy?: string;

  @Prop()
  publishedAt?: Date;

  @Prop()
  publishedBy?: string;

  @Prop()
  disabledAt?: Date;

  @Prop()
  disabledBy?: string;

  @Prop()
  deletedAt?: Date;

  @Prop()
  deletedBy?: string;

  @Prop()
  invalidatedAt?: Date;

  @Prop()
  invalidatedBy?: string;

  @Prop()
  invalidatedReason?: string;
}

export type CameraCalibrationDocument = HydratedDocument<CameraCalibrationEntity>;

export const CameraCalibrationSchema = SchemaFactory.createForClass(CameraCalibrationEntity);

CameraCalibrationSchema.index({ tenantId: 1, id: 1 }, { unique: true });
CameraCalibrationSchema.index({ tenantId: 1, registryId: 1, status: 1 });
CameraCalibrationSchema.index({ tenantId: 1, registryId: 1, calibrationVersion: -1 });
