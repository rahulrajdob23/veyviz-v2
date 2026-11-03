import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  CameraCalibrationReadinessIssue,
  CameraCalibrationRuleReadiness,
  CameraCalibrationReadinessStatus,
} from '@veyviz/shared';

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

  @Prop()
  reportHash?: string;

  @Prop()
  appliedAt?: Date;

  @Prop()
  processorGeneration?: string;

  @Prop()
  assignmentId?: string;

  @Prop()
  workGeneration?: number;

  @Prop()
  publisherId?: string;

  @Prop({ type: [String], default: undefined })
  measurementBindingIds?: string[];

  @Prop()
  assignmentExpiresAt?: Date;

  @Prop()
  assignmentProjectionSeq?: number;

  @Prop()
  writerFenceAckId?: string;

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

export const CameraCalibrationReadinessSchema = SchemaFactory.createForClass(
  CameraCalibrationReadinessEntity,
);

CameraCalibrationReadinessSchema.index(
  { tenantId: 1, registryId: 1, calibrationVersion: 1, streamVariant: 1, assignmentId: 1, workGeneration: 1 },
  { unique: true, name: 'camera_readiness_assignment_v1' },
);
// createIndexes does not remove the old restrictive index; root retires it only at the fenced cutover.
CameraCalibrationReadinessSchema.index({ tenantId: 1, siteId: 1, registryId: 1, assignmentId: 1, streamVariant: 1,
  workGeneration: -1, checkedAt: -1, appliedAt: -1, calibrationVersion: -1, _id: -1 }, { name: 'camera_readiness_latest_assignment_v1' });
CameraCalibrationReadinessSchema.index({ tenantId: 1, registryId: 1, receivedAt: -1 });


// Type-only fields let the shared reducer inspect managed records without altering the legacy schema.
export interface CameraCalibrationReadinessEntity {
  assignmentId?: string; workGeneration?: number; publisherId?: string; measurementBindingIds?: string[];
  assignmentExpiresAt?: Date; assignmentProjectionSeq?: number; writerFenceAckId?: string;
}

/** Separate collection preserves the installed camera-wide unique index and legacy summaries. */
export class CameraCalibrationAssignmentReadinessEntity extends CameraCalibrationReadinessEntity {
  assignmentId!: string;
  workGeneration!: number;
  publisherId!: string;
  measurementBindingIds!: string[];
  assignmentExpiresAt!: Date;
  assignmentProjectionSeq!: number;
  writerFenceAckId!: string;
}
export const CameraCalibrationAssignmentReadinessSchema = CameraCalibrationReadinessSchema.clone();
CameraCalibrationAssignmentReadinessSchema.set('collection', 'camera_calibration_assignment_readiness');
CameraCalibrationAssignmentReadinessSchema.clearIndexes();
CameraCalibrationAssignmentReadinessSchema.add({assignmentId:{type:String,required:true},workGeneration:{type:Number,required:true},
  publisherId:{type:String,required:true},measurementBindingIds:{type:[String],required:true},assignmentExpiresAt:{type:Date,required:true},
  assignmentProjectionSeq:{type:Number,required:true},writerFenceAckId:{type:String,required:true}});
CameraCalibrationAssignmentReadinessSchema.index({tenantId:1,registryId:1,calibrationVersion:1,streamVariant:1,assignmentId:1,workGeneration:1},
  {unique:true,name:'camera_assignment_readiness_identity_v1'});
CameraCalibrationAssignmentReadinessSchema.index({tenantId:1,siteId:1,registryId:1,assignmentId:1,workGeneration:1,streamVariant:1,calibrationVersion:1,checkedAt:-1,receivedAt:-1,_id:-1},
  {name:'camera_assignment_readiness_current_v1'});
