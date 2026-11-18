import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import type { StoredRecordingObject } from '../storage/object-storage';

@Schema({ collection: 'recordings', versionKey: false })
export class RecordingEntity {
  @Prop({ enum: [1] })
  identityVersion?: number;

  @Prop({ required: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ index: true })
  siteId?: string;

  @Prop()
  siteName?: string;

  @Prop()
  cameraName?: string;

  @Prop({ required: true, index: true })
  tStart!: number;

  @Prop({ required: true, index: true })
  tEnd!: number;

  @Prop({ enum: ['continuous'] })
  captureKind?: 'continuous';

  @Prop({ required: true })
  vaultKey!: string;

  @Prop()
  signedUrlExp?: number;

  @Prop({ type: Map, of: Object })
  meta?: Record<string, unknown>;

  @Prop()
  floorId?: string;

  @Prop()
  floorName?: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop()
  storageBucket?: string;

  @Prop({ enum: ['gcs', 's3', 'b2', 'nas', 'ssd'] }) storageProvider?: 'gcs' | 's3' | 'b2' | 'nas' | 'ssd';
  @Prop() storageBindingId?: string;
  @Prop() storageBindingRevision?: string;
  @Prop() storageObjectVersion?: string;
  @Prop() thumbnailObjectVersion?: string;
  @Prop({ type: Object }) thumbnailReference?: StoredRecordingObject;
  @Prop() thumbnailJobId?: string;
  @Prop({ enum: ['not_started', 'active', 'settled'] }) thumbnailWriteFence?: 'not_started' | 'active' | 'settled';
  @Prop() retentionPolicyRevision?: number;
  @Prop() retentionBoundAt?: Date;
  @Prop({ index: true }) retainUntil?: Date;
  @Prop({ default: false }) retentionHold?: boolean;
  @Prop() thumbnailRetentionHold?: boolean;
  @Prop() cleanupOperationId?: string;

  @Prop()
  publicUrl?: string;

  @Prop()
  thumbnailBucket?: string;

  @Prop()
  thumbnailKey?: string;

  @Prop()
  thumbnailGeneratedAt?: number;

  @Prop()
  durationSeconds?: number;

  @Prop()
  sizeBytes?: number;
}

export type RecordingDocument = HydratedDocument<RecordingEntity>;

export const RecordingSchema = SchemaFactory.createForClass(RecordingEntity);

RecordingSchema.index({ tenantId: 1, id: 1 }, { unique: true });
RecordingSchema.index({ cameraId: 1, tStart: -1 });
RecordingSchema.index({ tenantId: 1, cameraId: 1, tStart: -1 });
RecordingSchema.index({ tenantId: 1, siteId: 1, tStart: -1 });
RecordingSchema.index({ tEnd: -1 });
