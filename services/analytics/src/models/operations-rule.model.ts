import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_rules', versionKey: false, timestamps: true })
export class OperationsRuleEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  areaId!: string;

  @Prop({ required: true, index: true })
  rulePackId!: string;

  @Prop({ required: true })
  name!: string;

  @Prop({ required: true, default: true, index: true })
  enabled!: boolean;

  @Prop({ required: true, index: true })
  deployabilityStatus!: string;

  @Prop({ required: true })
  financialBasisStatus!: string;

  @Prop({ type: Object, default: {} })
  parameters!: Record<string, unknown>;
}

export type OperationsRuleDocument = HydratedDocument<OperationsRuleEntity>;
export const OperationsRuleSchema = SchemaFactory.createForClass(OperationsRuleEntity);
OperationsRuleSchema.index({ tenantId: 1, id: 1 }, { unique: true });
OperationsRuleSchema.index({ tenantId: 1, siteId: 1, areaId: 1, enabled: 1 });
