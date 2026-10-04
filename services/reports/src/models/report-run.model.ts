import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongoSchema } from 'mongoose';
import type { ReportArtifact } from '../services/report-artifact';

@Schema({ collection: 'reportRuns', versionKey: false })
export class ReportRunEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) reportRunId!: string;
  @Prop({ required: true }) scope!: string;
  @Prop({ required: true }) frozenAt!: Date;
  @Prop({ type: MongoSchema.Types.Mixed, required: true }) snapshot!: Record<string, unknown>;
  @Prop() summary?: string;
  @Prop({ type: MongoSchema.Types.Mixed }) artifact?: ReportArtifact;
}

export const ReportRunSchema = SchemaFactory.createForClass(ReportRunEntity);
ReportRunSchema.index({ tenantId: 1, reportRunId: 1 }, { unique: true });
