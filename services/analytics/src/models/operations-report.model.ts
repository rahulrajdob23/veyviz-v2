import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_reports', versionKey: false, timestamps: true })
export class OperationsReportEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, default: 'operations_ledger' })
  module!: string;

  @Prop({ required: true })
  from!: Date;

  @Prop({ required: true })
  to!: Date;

  @Prop({ type: [String], default: [] })
  areaIds!: string[];

  @Prop({ type: [String], default: [] })
  sections!: string[];

  @Prop({ type: Object, default: {} })
  delivery!: Record<string, unknown>;

  @Prop({ type: Object, required: true })
  preview!: Record<string, unknown>;

  @Prop({ type: [String] })
  scopedCameraIds?: string[];

  @Prop({ required: true, default: 'preview_ready', index: true })
  status!: string;

  @Prop({ required: true })
  createdBy!: string;

  @Prop({ required: true })
  createdAt!: Date;
}

export type OperationsReportDocument = HydratedDocument<OperationsReportEntity>;
export const OperationsReportSchema = SchemaFactory.createForClass(OperationsReportEntity);
OperationsReportSchema.index({ tenantId: 1, id: 1 }, { unique: true });
OperationsReportSchema.index({ tenantId: 1, siteId: 1, createdAt: -1 });
