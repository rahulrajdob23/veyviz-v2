import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'ai_sync_reports', versionKey: false })
export class AiSyncReportEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  serviceClientId!: string;

  @Prop({ required: true })
  associationVersion!: number;

  @Prop({ required: true, enum: ['applied', 'readiness'] })
  reportType!: 'applied' | 'readiness';

  @Prop({ required: true })
  reportKey!: string;

  @Prop({ required: true, index: true })
  orderingValue!: number;

  @Prop()
  appliedRevision?: string;

  @Prop({ type: Object, required: true })
  report!: Record<string, unknown>;

  @Prop({ required: true })
  receivedAt!: Date;
}

export const AiSyncReportSchema = SchemaFactory.createForClass(AiSyncReportEntity);
AiSyncReportSchema.index(
  { tenantId: 1, serviceClientId: 1, associationVersion: 1, reportType: 1, reportKey: 1 },
  { unique: true },
);
