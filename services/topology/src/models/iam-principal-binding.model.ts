import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export const IAM_BINDING_NO_CONSTRAINTS_HASH =
  '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b';
export const IAM_BINDING_NATURAL_UNIQUE_INDEX = 'iam_principal_binding_natural_unique_v2';

@Schema({ collection: 'iam_principal_bindings', versionKey: false, timestamps: true })
export class IamPrincipalBindingEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, enum: ['user', 'client', 'device'] })
  principalType!: 'user' | 'client' | 'device';

  @Prop({ required: true, index: true })
  principalId!: string;

  @Prop({ required: true, enum: ['global', 'site', 'camera', 'zone'], default: 'global' })
  scope!: 'global' | 'site' | 'camera' | 'zone';

  @Prop()
  scopeId?: string;

  @Prop({ type: Object })
  constraints?: Record<string, unknown>;

  @Prop({ required: true, default: IAM_BINDING_NO_CONSTRAINTS_HASH })
  constraintsHash!: string;

  @Prop({ required: true, index: true })
  roleId!: string;
}

export type IamPrincipalBindingDocument = HydratedDocument<IamPrincipalBindingEntity>;

export const IamPrincipalBindingSchema = SchemaFactory.createForClass(IamPrincipalBindingEntity);

IamPrincipalBindingSchema.index({ tenantId: 1, id: 1 }, { unique: true });
