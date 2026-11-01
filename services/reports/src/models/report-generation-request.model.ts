import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongoSchema } from 'mongoose';

@Schema({ collection: 'report_generation_requests', versionKey: false, timestamps: true })
export class ReportGenerationRequestEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) reportRunId!: string;
  @Prop({ required: true }) actorId!: string;
  @Prop({ required: true }) requestHash!: string;
  @Prop({ type: MongoSchema.Types.Mixed, required: true }) request!: Record<string, unknown>;
  @Prop({ required: true, enum: ['waiting', 'captured', 'watermark_unavailable', 'cut_unavailable', 'expired', 'completed'] })
  state!: 'waiting' | 'captured' | 'watermark_unavailable' | 'cut_unavailable' | 'expired' | 'completed';
  @Prop({ required: true }) deadlineAt!: Date;
  @Prop() failureReason?: string;
  @Prop() nextAttemptAt?: Date;
  @Prop() leaseToken?: string;
  @Prop() leaseUntil?: Date;
  @Prop({ type: MongoSchema.Types.Mixed }) incidentCut?: Record<string, unknown>;
}

export const ReportGenerationRequestSchema = SchemaFactory.createForClass(ReportGenerationRequestEntity);
ReportGenerationRequestSchema.index({ tenantId: 1, reportRunId: 1 }, { unique: true, name: 'report_generation_request_tenant_run' });

ReportGenerationRequestSchema.index({ state: 1, nextAttemptAt: 1, deadlineAt: 1, leaseUntil: 1, createdAt: 1 }, { name: 'report_generation_request_due' });
ReportGenerationRequestSchema.index({ tenantId: 1, state: 1 }, { name: 'report_generation_request_tenant_active' });
