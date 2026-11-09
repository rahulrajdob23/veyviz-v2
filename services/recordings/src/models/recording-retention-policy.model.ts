import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'recording_retention_policies', versionKey: false })
export class RecordingRetentionPolicyEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) cameraId!: string;
  @Prop({ required: true }) revision!: number;
  @Prop({ required: true }) enabled!: boolean;
  @Prop() retentionMs?: number;
  @Prop({ required: true }) effectiveFrom!: Date;
  @Prop({ required: true }) configuredBy!: string;
}

export const RecordingRetentionPolicySchema = SchemaFactory.createForClass(RecordingRetentionPolicyEntity);
RecordingRetentionPolicySchema.index({ tenantId: 1, cameraId: 1, revision: 1 }, { unique: true });
RecordingRetentionPolicySchema.index({ tenantId: 1, cameraId: 1, effectiveFrom: -1 });
