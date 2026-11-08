import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { StoredRecordingObject } from '../storage/object-storage';
import type { RecordingNativeUploadAbort, RecordingNativeUploadCompletion, RecordingNativeUploadSession } from '@veyviz/contracts/dist/recording-upload-grant';

@Schema({ collection: 'recording_upload_grants', versionKey: false })
export class RecordingUploadGrantEntity {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) cameraId!: string;
  @Prop({ required: true }) siteId!: string;
  @Prop({ required: true }) recordingId!: string;
  @Prop({ required: true, enum: ['recording-capture'] }) purpose!: 'recording-capture';
  @Prop({ required: true, type: Object }) object!: StoredRecordingObject;
  @Prop({ required: true }) createOnly!: boolean;
  @Prop() sizeBytes?: number;
  @Prop({ required: true }) contentType!: string;
  @Prop() md5Base64?: string;
  @Prop({ required: true, enum: ['verified', 'legacy-gcs'] }) mode!: 'verified' | 'legacy-gcs';
  @Prop({ required: true }) createdAt!: Date;
  @Prop({ required: true }) expiresAt!: Date;
  @Prop({ required: true, enum: ['reserved', 'consumed', 'cleanup_pending'] }) status!: 'reserved' | 'consumed' | 'cleanup_pending';
  @Prop() captureFingerprint?: string;
  @Prop() objectVersion?: string;
  @Prop() consumedAt?: Date;
  @Prop({ type: Object }) nativeSession?: { state: 'initializing' | 'issued' | 'finalizing' | 'completion_unknown' | 'aborting' | 'abort_unknown' | 'settled' | 'aborted';
    protocol: RecordingNativeUploadSession['protocol']; bindingHash: string; descriptor?: RecordingNativeUploadSession };
  @Prop({ type: Object }) nativeCompletion?: RecordingNativeUploadCompletion;
  @Prop() nativeWriteSettledAt?: Date;
  @Prop({ type: Object }) nativeAbort?: RecordingNativeUploadAbort;
}
export const RecordingUploadGrantSchema = SchemaFactory.createForClass(RecordingUploadGrantEntity);
RecordingUploadGrantSchema.index({ tenantId: 1, id: 1 }, { unique: true, name: 'recording_upload_grant_identity' });
RecordingUploadGrantSchema.index({ tenantId: 1, status: 1, expiresAt: 1 }, { name: 'recording_upload_grant_cleanup' });
// Never TTL a signed upload or its last object identity before physical disposition.
RecordingUploadGrantSchema.index({ tenantId: 1, 'object.objectKey': 1 }, { name: 'recording_upload_source_reference' });
