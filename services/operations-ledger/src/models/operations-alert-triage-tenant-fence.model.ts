import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

// Retained deletion metadata only; purge never removes this fence or stores event payloads here.
@Schema({ collection: 'operations_alert_triage_tenant_fences', versionKey: false })
export class OperationsAlertTriageTenantFenceEntity {
  @Prop({ type: String, required: true }) _id!: string;
  @Prop({ required: true }) version!: number;
  @Prop() purgedAt?: Date;
}

export const OperationsAlertTriageTenantFenceSchema = SchemaFactory.createForClass(
  OperationsAlertTriageTenantFenceEntity,
);
