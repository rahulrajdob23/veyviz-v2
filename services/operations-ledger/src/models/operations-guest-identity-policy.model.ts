import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'operations_guest_identity_policies', versionKey: false, autoIndex: false, autoCreate: false })
export class OperationsGuestIdentityPolicyEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) revision!: number;
  @Prop({ required: true }) enabled!: boolean;
  @Prop({ required: true }) purpose!: 'guest_visit';
  @Prop({ type: [String], required: true }) allowedParticulars!: Array<'displayName' | 'phone'>;
  @Prop({ required: true }) retentionDays!: number;
  @Prop({ required: true }) updatedBy!: string;
  @Prop({ required: true }) updatedAt!: Date;
}
export const OperationsGuestIdentityPolicySchema = SchemaFactory.createForClass(OperationsGuestIdentityPolicyEntity);
OperationsGuestIdentityPolicySchema.index({ tenantId: 1 }, { unique: true, name: 'guest_identity_policy_tenant' });
