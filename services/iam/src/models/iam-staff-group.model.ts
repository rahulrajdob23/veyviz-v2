import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { StaffGroupRecord } from '@veyviz/contracts';
import { Schema as MongoSchema } from 'mongoose';

type GroupDetails = Omit<StaffGroupRecord, 'tenantId' | 'groupId' | 'rev' | 'archived' | 'siteIds'>;

@Schema({ collection: 'iam_staff_groups', versionKey: false })
export class IamStaffGroupEntity {
  @Prop({ required: true })
  tenantId!: string;

  @Prop({ required: true })
  groupId!: string;

  @Prop({ required: true })
  rev!: number;

  @Prop({ required: true })
  archived!: boolean;

  @Prop({ type: [String], required: true })
  siteIds!: string[];

  @Prop({ type: MongoSchema.Types.Mixed, required: true })
  details!: GroupDetails;
}

export const IamStaffGroupSchema = SchemaFactory.createForClass(IamStaffGroupEntity);
IamStaffGroupSchema.index({ tenantId: 1, groupId: 1 }, { unique: true });
IamStaffGroupSchema.index({ tenantId: 1, archived: 1, groupId: 1 });
IamStaffGroupSchema.index({ tenantId: 1, archived: 1, siteIds: 1, groupId: 1 });

@Schema({ collection: 'iam_staff_group_commands', versionKey: false })
export class IamStaffGroupCommandEntity {
  @Prop({ required: true })
  tenantId!: string;

  @Prop({ required: true })
  commandId!: string;

  @Prop({ required: true })
  fingerprint!: string;

  @Prop({ type: MongoSchema.Types.Mixed, required: true })
  result!: StaffGroupRecord;
}

export const IamStaffGroupCommandSchema = SchemaFactory.createForClass(IamStaffGroupCommandEntity);
IamStaffGroupCommandSchema.index({ tenantId: 1, commandId: 1 }, { unique: true });

@Schema({ collection: 'iam_staff_group_fences', versionKey: false })
export class IamStaffGroupFenceEntity {
  @Prop({ required: true, unique: true })
  tenantId!: string;

  @Prop({ required: true })
  blocked!: boolean;

  @Prop({ required: true })
  writeGeneration!: number;
}

export const IamStaffGroupFenceSchema = SchemaFactory.createForClass(IamStaffGroupFenceEntity);
