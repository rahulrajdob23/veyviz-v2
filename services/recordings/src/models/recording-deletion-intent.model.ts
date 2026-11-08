import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { StoredRecordingObject } from '../storage/object-storage';

export type RecordingDeletionObject = {
  role: 'recording' | 'thumbnail';
  reference: StoredRecordingObject;
  requireHeadAbsence: boolean;
  /** Observed conflicting version is recovery evidence, never a new delete target. */
  replacementReference?: StoredRecordingObject;
  disposition: 'pending' | 'deleted' | 'missing';
};
export type RecordingDeletionMode = 'manual' | 'retention' | 'tenant_purge';

@Schema({ collection: 'recording_deletion_intents', versionKey: false, timestamps: true })
export class RecordingDeletionIntentEntity {
  @Prop({ required: true }) id!: string;
  @Prop({ required: true, index: true }) tenantId!: string;
  @Prop({ required: true }) recordingId!: string;
  @Prop({ required: true }) cameraId!: string;
  @Prop({ required: true }) recordFingerprint!: string;
  @Prop({ required: true, enum: ['manual', 'retention', 'tenant_purge'] }) mode!: RecordingDeletionMode;
  @Prop() principalId?: string;
  @Prop() purgeId?: string;
  @Prop() policyRevision?: number;
  @Prop({ type: [Object], required: true }) objects!: RecordingDeletionObject[];
  @Prop({ required: true, enum: ['pending', 'blocked', 'completed'], default: 'pending' }) status!: 'pending' | 'blocked' | 'completed';
  @Prop() reasonCode?: string;
  @Prop({ required: true, default: 0 }) attempts!: number;
  @Prop() leaseToken?: string;
  @Prop() leaseExpiresAt?: Date;
  @Prop() completedAt?: Date;
}

export const RecordingDeletionIntentSchema = SchemaFactory.createForClass(RecordingDeletionIntentEntity);
RecordingDeletionIntentSchema.index({ tenantId: 1, id: 1 }, { unique: true });
RecordingDeletionIntentSchema.index({ tenantId: 1, status: 1, recordingId: 1 });
// No TTL: an unresolved intent is the last exact object/version recovery binding.
