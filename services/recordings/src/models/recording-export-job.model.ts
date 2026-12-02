import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { StoredRecordingObject } from '../storage/object-storage';

export const RECORDING_EXPORT_STATUSES = [
  'queued',
  'running',
  'completed',
  'failed',
  'expired',
] as const;

export type RecordingExportStatus = (typeof RECORDING_EXPORT_STATUSES)[number];

export type RecordingExportAuditEvent = {
  event:
    | 'requested'
    | 'claimed'
    | 'lease_renewed'
    | 'retry_queued'
    | 'completed'
    | 'failed'
    | 'expired';
  at: Date;
  actorType: 'principal' | 'worker' | 'system';
  actorHash?: string;
  reasonCode?: string;
};

export type RecordingExportOutput = {
  bucket: string;
  objectKey: string;
  contentType: 'video/mp4';
  sizeBytes: number;
  checksumSha256?: string;
  createdAt: Date;
  reference?: StoredRecordingObject;
  actualFrameBounds?: { from: number; to: number };
  durationMs?: number;
};

@Schema({
  collection: 'recording_export_jobs',
  versionKey: false,
  timestamps: true,
})
export class RecordingExportJobEntity {
  @Prop({ enum: [1] })
  identityVersion?: number;

  @Prop({ required: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  principalBindingHash!: string;

  @Prop({ required: true, index: true })
  recordingId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true })
  idempotencyKeyHash!: string;

  @Prop({ required: true })
  requestFingerprint!: string;

  @Prop()
  sourceBucket!: string;

  @Prop({ required: true })
  sourceObjectKey!: string;

  @Prop({ type: Object })
  sourceReference?: StoredRecordingObject;

  @Prop()
  sourceSizeBytes?: number;

  @Prop({ type: Object })
  sourceCapture?: { from: number; to: number };

  @Prop({ type: Object })
  selectedInterval?: { from: number; to: number };

  @Prop({ type: Object })
  outputReference?: StoredRecordingObject;

  @Prop({ type: Object })
  outputCleanup?: { state: 'pending' | 'blocked' | 'completed'; reference?: StoredRecordingObject; reasonCode?: string; nextAttemptAt?: Date; completedAt?: Date };

  @Prop()
  purgeId?: string;

  @Prop({ enum: ['not_started', 'confirmed', 'unknown'] })
  nativeWriteState?: 'not_started' | 'confirmed' | 'unknown';

  @Prop()
  writerDrainedAt?: Date;

  @Prop()
  outputBucket!: string;

  @Prop({ required: true })
  outputObjectKey!: string;

  @Prop({
    required: true,
    enum: RECORDING_EXPORT_STATUSES,
    default: 'queued',
    index: true,
  })
  status!: RecordingExportStatus;

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, default: 5 })
  maxAttempts!: number;

  @Prop({ required: true, index: true })
  availableAt!: Date;

  @Prop()
  leaseTokenHash?: string;

  @Prop()
  leaseOwnerHash?: string;

  @Prop({ index: true })
  leaseExpiresAt?: Date;

  @Prop()
  failureCode?: string;

  @Prop()
  failureMessage?: string;

  @Prop({ type: Object })
  completionReceipt?: { version: 1; digest: string };

  @Prop({ type: Object })
  output?: RecordingExportOutput;

  @Prop({ type: [Object], default: [] })
  auditTrail!: RecordingExportAuditEvent[];

  @Prop()
  completedAt?: Date;

  @Prop()
  failedAt?: Date;

  @Prop()
  expiredAt?: Date;

  @Prop({ required: true, index: true })
  expiresAt!: Date;

  @Prop({ required: true })
  purgeAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}


export const RecordingExportJobSchema = SchemaFactory.createForClass(RecordingExportJobEntity);

RecordingExportJobSchema.index(
  { tenantId: 1, id: 1 },
  { name: 'recording_export_tenant_id_unique', unique: true },
);
RecordingExportJobSchema.index(
  { tenantId: 1, principalBindingHash: 1, idempotencyKeyHash: 1 },
  { name: 'recording_export_tenant_principal_idempotency_unique', unique: true },
);
RecordingExportJobSchema.index(
  { tenantId: 1, recordingId: 1, principalBindingHash: 1, createdAt: -1 },
  { name: 'recording_export_tenant_recording_principal' },
);
RecordingExportJobSchema.index(
  { tenantId: 1, status: 1, availableAt: 1, leaseExpiresAt: 1, createdAt: 1 },
  { name: 'recording_export_due_claim' },
);
RecordingExportJobSchema.index(
  { tenantId: 1, status: 1, expiresAt: 1 },
  { name: 'recording_export_due_expiry' },
);
// Recovery bindings outlive ticket/metadata expiry until their owner confirms byte disposition.
// Existing deployments must explicitly drop the exact old recording_export_purge_ttl index.
// Matches the exact sort of nextWorkerTenant(), so its every-2s findOne walks in index order
// and stops at the first match instead of collection-scanning and blocking-sorting. The $expr
// branches of that query remain residual filters by construction.
RecordingExportJobSchema.index(
  { expiresAt: 1, availableAt: 1, createdAt: 1 },
  { name: 'recording_export_worker_scan' },
);
