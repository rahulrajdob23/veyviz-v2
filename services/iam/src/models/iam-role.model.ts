import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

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

  /**
   * The entitlement revision whose snapshot last decided this role's permissions, set only by
   * `iam.tenant.bootstrap-roles`. Absent on every hand-authored and built-in role, which is what
   * leaves those paths unguarded and unchanged.
   *
   * It exists so the guard can be MONOTONIC rather than last-write-wins: see the filter in
   * `IamService.upsertRole`.
   */
  @Prop()
  entitlementRevision?: number;
}

export const IamRoleSchema = SchemaFactory.createForClass(IamRoleEntity);

IamRoleSchema.index({ tenantId: 1, id: 1 }, { unique: true });
IamRoleSchema.index({ tenantId: 1, name: 1 }, { unique: true });
