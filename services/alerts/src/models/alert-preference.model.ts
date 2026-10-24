import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { AlertWorkspacePreferences } from '@veyviz/contracts/dist/alerts-workspace';

@Schema({ collection: 'alert_preferences', versionKey: false })
export class AlertPreferenceEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) principalId!: string;
  @Prop({ required: true, default: 0 }) revision!: number;
  @Prop({ type: [Object], default: [] }) savedViews!: AlertWorkspacePreferences['savedViews'];
  @Prop({ type: [String], default: [] }) typePins!: string[];
  @Prop({ type: [Object], default: [] }) topologyPins!: AlertWorkspacePreferences['topologyPins'];
  @Prop({ type: [String], default: [] }) removedDefaultViewIds!: string[];
}

export const AlertPreferenceSchema = SchemaFactory.createForClass(AlertPreferenceEntity);
AlertPreferenceSchema.index({ tenantId: 1, principalId: 1 }, {
  unique: true, name: 'alert_preference_authority_unique',
});

@Schema({ collection: 'alert_preference_receipts', versionKey: false })
export class AlertPreferenceReceiptEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) principalId!: string;
  @Prop({ required: true }) idempotencyKey!: string;
  @Prop({ required: true }) commandHash!: string;
  @Prop({ type: Object, required: true }) preferences!: AlertWorkspacePreferences;
}

export const AlertPreferenceReceiptSchema = SchemaFactory.createForClass(AlertPreferenceReceiptEntity);
AlertPreferenceReceiptSchema.index({ tenantId: 1, principalId: 1, idempotencyKey: 1 }, {
  unique: true, name: 'alert_preference_receipt_key_unique',
});
