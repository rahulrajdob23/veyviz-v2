import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'iam_role_permissions', versionKey: false, timestamps: true })
export class IamRolePermissionEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  roleId!: string;

  @Prop({ required: true, index: true })
  permissionId!: string;
}

export type IamRolePermissionDocument = HydratedDocument<IamRolePermissionEntity>;

export const IamRolePermissionSchema = SchemaFactory.createForClass(IamRolePermissionEntity);

IamRolePermissionSchema.index({ tenantId: 1, roleId: 1, permissionId: 1 }, { unique: true });
