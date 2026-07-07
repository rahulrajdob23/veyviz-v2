import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  CameraCalibrationReadinessIssue,
  CameraCalibrationRuleReadiness,
  CameraCalibrationReadinessStatus,
} from '@veyviz/shared';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'camera_calibration_readiness',
  versionKey: false,
  suppressReservedKeysWarning: true,
})
export class CameraCalibrationReadinessEntity {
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

  @Prop({
    required: true,
    enum: ['ready', 'blocked', 'stale', 'error'],
    index: true,
  })
  status!: CameraCalibrationReadinessStatus;

  @Prop({ type: Number, default: null, index: true })
  calibrationVersion!: number | null;

  @Prop({ required: true })
  topologyCursor!: string;

  @Prop({
    required: true,
    enum: ['sd', 'hd', 'hd_ai', 'viewer_hd'],
    default: 'hd_ai',
    index: true,
  })
  streamVariant!: 'sd' | 'hd' | 'hd_ai' | 'viewer_hd';

  @Prop({ required: true })
  checkedAt!: Date;

  @Prop({ required: true, index: true })
  receivedAt!: Date;

  @Prop({ type: [Object], default: [] })
  errors!: CameraCalibrationReadinessIssue[];

  @Prop({ type: [Object], default: [] })
  warnings!: CameraCalibrationReadinessIssue[];

  @Prop({ type: [Object], default: [] })
  ruleReadiness!: CameraCalibrationRuleReadiness[];

  @Prop()
  workerId?: string;

  @Prop()
  sourceSystem?: string;

  @Prop()
  modelVersion?: string;
}

export type CameraCalibrationReadinessDocument = HydratedDocument<CameraCalibrationReadinessEntity>;

export const CameraCalibrationReadinessSchema = SchemaFactory.createForClass(
  CameraCalibrationReadinessEntity,
);

CameraCalibrationReadinessSchema.index(
  { tenantId: 1, registryId: 1, calibrationVersion: 1, streamVariant: 1 },
  { unique: true },
);
CameraCalibrationReadinessSchema.index({ tenantId: 1, registryId: 1, receivedAt: -1 });
