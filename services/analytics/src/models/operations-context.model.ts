import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_contexts', versionKey: false, timestamps: true })
export class OperationsContextEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ type: [String], default: [] })
  areaIds!: string[];

  @Prop({ required: true, index: true })
  type!: string;

  @Prop({ required: true })
  label!: string;

  @Prop({ required: true, index: true })
  startsAt!: Date;

  @Prop({ required: true, index: true })
  endsAt!: Date;

  @Prop({ required: true })
  timezone!: string;

  @Prop({ type: Object, default: { type: 'none', daysOfWeek: [] } })
  recurrence!: Record<string, unknown>;

  @Prop({ required: true, default: 1 })
  version!: number;

  @Prop({ required: true, default: 'shift', index: true })
  precedence!: string;

  @Prop()
  expectedPeopleMin?: number;

  @Prop()
  expectedPeopleMax?: number;

  @Prop()
  allowedOccupancy?: number;

  @Prop()
  vendorName?: string;

  @Prop()
  escalationContact?: string;

  @Prop()
  approvedBy?: string;

  @Prop()
  notes?: string;

  @Prop({ required: true, default: true, index: true })
  enabled!: boolean;
}

export type OperationsContextDocument = HydratedDocument<OperationsContextEntity>;
export const OperationsContextSchema = SchemaFactory.createForClass(OperationsContextEntity);
OperationsContextSchema.index({ tenantId: 1, id: 1 }, { unique: true });
OperationsContextSchema.index({ tenantId: 1, siteId: 1, type: 1, startsAt: 1, endsAt: 1 });
