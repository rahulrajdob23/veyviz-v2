import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_calibration_sync', versionKey: false, timestamps: true })
export class OperationsCalibrationSyncEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  registryId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true })
  publishedCalibrationVersion!: number;

  @Prop()
  aiWorkerLoadedCalibrationVersion?: number;

  @Prop()
  lastWorkerAckAt?: Date;

  @Prop({ required: true, index: true })
  calibrationSyncStatus!: string;
}

export type OperationsCalibrationSyncDocument = HydratedDocument<OperationsCalibrationSyncEntity>;
export const OperationsCalibrationSyncSchema = SchemaFactory.createForClass(
  OperationsCalibrationSyncEntity,
);
OperationsCalibrationSyncSchema.index({ tenantId: 1, registryId: 1, cameraId: 1 });
