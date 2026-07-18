import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_financial_basis', versionKey: false, timestamps: true })
export class OperationsFinancialBasisEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  ruleId!: string;

  @Prop({ required: true, index: true })
  status!: string;

  @Prop({ required: true })
  basisType!: string;

  @Prop()
  currency?: string;

  @Prop()
  amountPerUnit?: number;

  @Prop()
  unit?: string;

  @Prop()
  formulaLabel?: string;

  @Prop()
  approvedBy?: string;

  @Prop()
  approvedAt?: Date;
}

export type OperationsFinancialBasisDocument = HydratedDocument<OperationsFinancialBasisEntity>;
export const OperationsFinancialBasisSchema = SchemaFactory.createForClass(
  OperationsFinancialBasisEntity,
);
OperationsFinancialBasisSchema.index({ tenantId: 1, ruleId: 1 }, { unique: true });
