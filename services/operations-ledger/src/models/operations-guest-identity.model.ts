import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ collection: 'operations_guest_identities', versionKey: false, autoIndex: false, autoCreate: false })
export class OperationsGuestIdentityEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) visitId!: string;
  @Prop({ required: true }) siteId!: string;
  @Prop({ required: true }) areaId!: string;
  @Prop({ required: true }) hostUserId!: string;
  @Prop({ required: true }) displayName!: string;
  @Prop({ type: String }) phone?: string;
  @Prop({ required: true }) purpose!: 'guest_visit';
  @Prop({ required: true }) policyRevision!: number;
  @Prop({ required: true }) createdAt!: Date;
  @Prop({ required: true }) expiresAt!: Date;
}
export const OperationsGuestIdentitySchema = SchemaFactory.createForClass(OperationsGuestIdentityEntity);
OperationsGuestIdentitySchema.index({ tenantId: 1, visitId: 1 }, { unique: true, name: 'guest_identity_tenant_visit' });
OperationsGuestIdentitySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'guest_identity_expiry' });
