import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  SiteBusinessTimePolicySchema,
  type SiteBusinessTimePolicy,
} from '@veyviz/contracts/dist/operator-facts';

@Schema({ collection: 'sites', versionKey: false })
export class SiteEntity {
  @Prop({ type: String, enum: ['active', 'archived'] })
  status?: 'active' | 'archived';

  @Prop()
  archivedAt?: string;

  @Prop()
  archivedBy?: string;

  @Prop({ default: 0 })
  activityVersion?: number;

  // Physical floor identities are owned by the site, independently of connector agents.
  @Prop({ type: Number, default: 0 })
  floorIdentityRevision?: number;

  @Prop({ type: [Object], default: [] })
  floorIdentities?: Array<{
    id: string; name: string; commandId: string; createdBy: string;
    expectedRevision: number; createdRevision: number;
  }>;

  @Prop({ type: Object })
  archiveRuntime?: {
    state: 'pending' | 'applied';
    generation?: number;
    runtimeApplied?: boolean;
    recordings?: { state: 'pending' | 'applied'; uploadsExpireAt: number };
  };

  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  name!: string;

  @Prop({ index: true })
  groupId?: string;

  @Prop({
    type: Object,
    validate: (value: unknown) =>
      value === undefined || SiteBusinessTimePolicySchema.safeParse(value).success,
  })
  reportingTimePolicy?: SiteBusinessTimePolicy;
}

export const SiteSchema = SchemaFactory.createForClass(SiteEntity);

SiteSchema.index({ tenantId: 1, groupId: 1 });
SiteSchema.index({ tenantId: 1, name: 'text' });
SiteSchema.index({ tenantId: 1, id: 1 }, { unique: true });
