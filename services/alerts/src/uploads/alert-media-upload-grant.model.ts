import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';

@Schema({ collection: 'alert_media_upload_grants', versionKey: false })
export class AlertMediaUploadGrantEntity {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) cameraId!: string;
  @Prop({ required: true }) siteId!: string;
  @Prop({ required: true }) alertId!: string;
  @Prop({ required: true, enum: ['snapshot', 'alertRecording'] }) kind!: 'snapshot' | 'alertRecording';
  @Prop({ required: true }) purpose!: string;
  @Prop({ required: true, type: Object }) object!: StoredRecordingObject;
  @Prop({ required: true }) createOnly!: boolean;
  @Prop() sizeBytes?: number;
  @Prop({ required: true }) contentType!: string;
  @Prop() md5Base64?: string;
  @Prop({ required: true, enum: ['native', 'verified', 'legacy-gcs'] }) mode!: 'native' | 'verified' | 'legacy-gcs';
  @Prop() nativeBindingHash?: string;
  @Prop({ enum: ['initializing', 'issued', 'completing', 'aborting', 'settled'] }) nativeUploadState?: 'initializing' | 'issued' | 'completing' | 'aborting' | 'settled';
  @Prop({ type: Object }) nativeSession?: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadSession;
  @Prop({ type: Object }) nativeReceipt?: { nativeWriteSettled: true; protocol: string; bindingHash: string; sessionHash: string; version: string; sizeBytes: number; contentType: string; md5Base64: string; timeCreated: string };
  @Prop() nativeWriteSettledAt?: Date;
  @Prop({ type: Object }) nativeAbort?: import('@veyviz/data-authority/dist/storage/object-storage').NativeUploadAbort;
  @Prop() cleanupConfirmedAt?: Date;
  @Prop({ required: true }) createdAt!: Date;
  @Prop({ required: true }) expiresAt!: Date;
  @Prop({ required: true, enum: ['reserved', 'consumed', 'cleanup_pending'] }) status!: 'reserved' | 'consumed' | 'cleanup_pending';
  @Prop() captureFingerprint?: string;
  @Prop() objectVersion?: string;
  @Prop() consumedAt?: Date;
}
export const AlertMediaUploadGrantSchema = SchemaFactory.createForClass(AlertMediaUploadGrantEntity);
AlertMediaUploadGrantSchema.index({ tenantId: 1, id: 1 }, { unique: true, name: 'alert_media_upload_grant_identity' });
AlertMediaUploadGrantSchema.index({ tenantId: 1, status: 1, expiresAt: 1 }, { name: 'alert_media_upload_grant_cleanup' });
// Never TTL the last provider binding of an unconsumed or uncertain native upload.
