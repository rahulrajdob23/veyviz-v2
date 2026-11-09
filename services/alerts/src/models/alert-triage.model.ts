import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { AlertTriageReceipt } from '@veyviz/contracts/dist/alerts-workspace';

@Schema({ collection: 'alert_triage_receipts', versionKey: false })
export class AlertTriageReceiptEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) incidentId!: string;
  @Prop({ required: true }) idempotencyKey!: string;
  @Prop({ required: true }) commandHash!: string;
  @Prop({ required: true }) transitionId!: string;
  @Prop({ required: true }) triageVersion!: number;
  @Prop({ type: Object, required: true }) receipt!: AlertTriageReceipt;
  @Prop({ type: Object, required: true }) event!: Record<string, unknown>;
}

export const AlertTriageReceiptSchema = SchemaFactory.createForClass(AlertTriageReceiptEntity);
AlertTriageReceiptSchema.index({ tenantId: 1, idempotencyKey: 1 }, {
  unique: true, name: 'alert_triage_receipt_key_unique',
});
AlertTriageReceiptSchema.index({ tenantId: 1, incidentId: 1, triageVersion: 1 }, {
  unique: true, name: 'alert_triage_incident_version_unique',
});

// Retained cache epoch and deletion fence; tenant purge never deletes this minimal row.
@Schema({ collection: 'alert_triage_generations', versionKey: false })
export class AlertTriageGenerationEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true, default: 0 }) generation!: number;
  @Prop({ required: true, default: 0 }) concurrencyVersion!: number;
  @Prop() i4EverAdmitted?: boolean;
  @Prop() purgeStartedAt?: Date;
  @Prop() purgedAt?: Date;
}

export const AlertTriageGenerationSchema = SchemaFactory.createForClass(AlertTriageGenerationEntity);
AlertTriageGenerationSchema.index({ tenantId: 1 }, {
  unique: true, name: 'alert_triage_generation_tenant_unique',
});
