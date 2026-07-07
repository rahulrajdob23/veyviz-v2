import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'iam_roles', versionKey: false, timestamps: true })
export class IamRoleEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  name!: string;

  @Prop()
  description?: string;

  @Prop({ default: false })
  builtIn?: boolean;

  @Prop({ default: 'active' })
  status?: string;
}

export type IamRoleDocument = HydratedDocument<IamRoleEntity>;

export const IamRoleSchema = SchemaFactory.createForClass(IamRoleEntity);

IamRoleSchema.index({ tenantId: 1, id: 1 }, { unique: true });
IamRoleSchema.index({ tenantId: 1, name: 1 }, { unique: true });
