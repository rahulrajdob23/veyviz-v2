import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_ledger_settings', versionKey: false, timestamps: true })
export class OperationsLedgerSettingsEntity {
  @Prop({ required: true, unique: true, index: true })
  tenantId!: string;

  @Prop({ required: true, default: false, index: true })
  enabled!: boolean;

  @Prop({ type: [String], default: [] })
  enabledSiteIds!: string[];

  @Prop({ type: [String], default: [] })
  rulePacks!: string[];

  @Prop({ required: true, default: false })
  identityEnabled!: boolean;

  @Prop({ required: true, default: true })
  reportsEnabled!: boolean;

  @Prop({ required: true })
  updatedBy!: string;
}

export type OperationsLedgerSettingsDocument = HydratedDocument<OperationsLedgerSettingsEntity>;
export const OperationsLedgerSettingsSchema = SchemaFactory.createForClass(
  OperationsLedgerSettingsEntity,
);
