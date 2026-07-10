import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'mobile_recording_export_jobs',
  versionKey: false,
  timestamps: true,
})
export class MobileRecordingExportJobEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalSub!: string;

  @Prop({ required: true, index: true })
  jobId!: string;

  @Prop({ required: true, index: true })
  recordingId!: string;

  @Prop({ index: true })
  cameraId?: string;

  @Prop({ required: true })
  idempotencyKey!: string;

  @Prop({ required: true, index: true })
  status!: 'queued' | 'running' | 'completed' | 'failed' | 'expired';

  @Prop({ required: true })
  format!: 'mp4';

  @Prop({ required: true })
  includeWatermark!: boolean;

  @Prop({ required: true, index: true })
  requestedAt!: Date;

  @Prop()
  completedAt?: Date;

  @Prop()
  failedReason?: string;

  @Prop()
  exportObjectRef?: string;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, default: 3 })
  maxAttempts!: number;

  @Prop({ index: true })
  retryAfter?: Date;

  @Prop({ index: true })
  leaseUntil?: Date;

  @Prop()
  workerId?: string;

  @Prop()
  startedAt?: Date;

  @Prop()
  failedAt?: Date;

  @Prop()
  expiresAt?: Date;
}

export type MobileRecordingExportJobDocument =
  HydratedDocument<MobileRecordingExportJobEntity>;
export const MobileRecordingExportJobSchema = SchemaFactory.createForClass(
  MobileRecordingExportJobEntity,
);

MobileRecordingExportJobSchema.index({ tenantId: 1, jobId: 1 }, { unique: true });
MobileRecordingExportJobSchema.index(
  { tenantId: 1, principalSub: 1, recordingId: 1, idempotencyKey: 1 },
  { unique: true },
);
MobileRecordingExportJobSchema.index({
  tenantId: 1,
  principalSub: 1,
  status: 1,
  requestedAt: -1,
});
MobileRecordingExportJobSchema.index({
  status: 1,
  retryAfter: 1,
  leaseUntil: 1,
  requestedAt: 1,
});
MobileRecordingExportJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
