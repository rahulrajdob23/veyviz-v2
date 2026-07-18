import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'lpr_analytics_summary_facts', versionKey: false })
export class LprAnalyticsSummaryFactEntity {
  @Prop({ required: true }) factId!: string;
  @Prop({ required: true }) factType!: string;
  @Prop({ required: true }) schemaVersion!: number;
  @Prop({ required: true, index: true }) tenantId!: string;
  @Prop({ required: true }) sourceService!: string;
  @Prop({ required: true }) consumerService!: string;
  @Prop({ required: true }) occurredAt!: string;
  @Prop({ required: true }) causationEventId!: string;
  @Prop({ required: true }) idempotencyKey!: string;
  @Prop({ type: Object, required: true }) aggregate!: Record<string, unknown>;
  @Prop({ type: Object, required: true }) summary!: Record<string, unknown>;
  @Prop({ required: true, default: Date.now }) receivedAt!: Date;
}

export type LprAnalyticsSummaryFactDocument = HydratedDocument<LprAnalyticsSummaryFactEntity>;
export const LprAnalyticsSummaryFactSchema = SchemaFactory.createForClass(
  LprAnalyticsSummaryFactEntity,
);
LprAnalyticsSummaryFactSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, name: 'lpr_analytics_summary_tenant_idempotency_unique' },
);
LprAnalyticsSummaryFactSchema.index({ tenantId: 1, occurredAt: -1 });
