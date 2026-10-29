import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { MeasurementConfigProjectionV2, DrawingRuleSetDraft } from '@veyviz/shared/dist/domain/measurement-v2';
import type {
  CameraCalibrationDetectionGate,
  CameraCalibrationEntranceLine,
  CameraCalibrationFrame,
  CameraCalibrationIgnoreRegion,
  CameraCalibrationPerimeterPolygon,
  CameraCalibrationStatus,
  CameraCalibrationValidationError,
  CameraCalibrationModel,
} from '@veyviz/shared';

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

  @Prop({ type: Object })
  reviewedPublication?: {
    publishRequestId: string;
    expectedDraftUpdatedAt: string;
    changeReason?: string;
    legacyMigration?: { expectedCalibrationVersion: number; compatibilityHash: string };
  };

  @Prop({ type: Object })
  publicationResult?: CameraCalibrationModel;

  @Prop()
  lastPublishedRequestId?: string;

  @Prop()
  lastPublishedDraftUpdatedAt?: string;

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

  @Prop({ type: Object })
  drawingRuleSet?: DrawingRuleSetDraft;

  @Prop({ type: [String], default: undefined })
  // Absent on untouched historical rows; a save cannot erase an alert rule's mapping requirement.
  legacyAlertRuleIds?: string[];

  @Prop({ type: Object })
  measurementConfigProjection?: MeasurementConfigProjectionV2;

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

export const CameraCalibrationSchema = SchemaFactory.createForClass(CameraCalibrationEntity);

CameraCalibrationSchema.index({ tenantId: 1, id: 1 }, { unique: true });
CameraCalibrationSchema.index({ tenantId: 1, registryId: 1, status: 1 });
CameraCalibrationSchema.index({ tenantId: 1, registryId: 1, calibrationVersion: -1 });
CameraCalibrationSchema.index(
  { tenantId: 1, registryId: 1, 'reviewedPublication.publishRequestId': 1 },
  {
    unique: true,
    partialFilterExpression: { 'reviewedPublication.publishRequestId': { $exists: true } },
  },
);
