import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { StoredRecordingObject, NativeUploadSession, NativeUploadCompletion, NativeUploadSessionInput, NativeUploadAbort } from '../storage/object-storage';
@Schema({ collection: 'recording_thumbnail_jobs', versionKey: false })
export class RecordingThumbnailJobEntity {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) cameraId!: string;
  @Prop({ required: true }) siteId!: string;
  @Prop({ required: true }) recordingId!: string;
  @Prop({ required: true, type: Object }) source!: StoredRecordingObject;
  @Prop({ required: true, type: Object }) output!: StoredRecordingObject;
  @Prop({ type: Object }) outputReplacement?: StoredRecordingObject;
  @Prop({ required: true }) sourceSizeBytes!: number;
  @Prop({ required: true }) state!: 'queued' | 'running' | 'completed' | 'cancelled' | 'disposed' | 'pending';
  @Prop({ required: true }) stage!: 'none' | 'initializing' | 'issued' | 'uploading' | 'uploaded' | 'finalizing' | 'completion_unknown' | 'settled' | 'aborting' | 'abort_unknown' | 'aborted';
  @Prop({ type: Object }) nativeInput?: Omit<NativeUploadSessionInput, 'signal'>;
  @Prop({ type: Object }) nativeSession?: NativeUploadSession;
  @Prop({ type: Object }) nativeCompletion?: NativeUploadCompletion;
  @Prop({ type: Object }) nativeAbort?: NativeUploadAbort;
  @Prop() leaseToken?: string;
  @Prop() leaseExpiresAt?: Date;
  @Prop() cancelRequested?: boolean;
  @Prop() nextAttemptAt?: Date;
  @Prop({ default: 0 }) attempts?: number;
  @Prop() reasonCode?: string;
  @Prop({ required: true }) createdAt!: Date;
  @Prop({ required: true }) updatedAt!: Date;
}
export const RecordingThumbnailJobSchema = SchemaFactory.createForClass(RecordingThumbnailJobEntity);
RecordingThumbnailJobSchema.index({ tenantId: 1, id: 1 }, { unique: true });
RecordingThumbnailJobSchema.index({ state: 1, leaseExpiresAt: 1, createdAt: 1 });
RecordingThumbnailJobSchema.index({ tenantId: 1, recordingId: 1 });
// No TTL: an unresolved native writer retains its exact source/output recovery references.
