import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

import type { AlertThresholds } from '@veyviz/shared';

export type AlertTypeScope = {
  siteIds?: string[];
  agentIds?: string[];
  floorIds?: string[];
  zoneIds?: string[];
  cameraIds?: string[];
};

export type AlertTypeSchedule = {
  timezone?: string;
  windows?: Array<{
    days?: number[];
    start: string;
    end: string;
  }>;
};

@Schema({ collection: 'alert_types', versionKey: false, timestamps: true })
export class AlertTypeEntity {
  @Prop({ index: true })
  tenantId?: string;

  @Prop({ index: true })
  id?: string;

  @Prop({ required: true, index: true })
  key!: string;

  @Prop()
  alertTypeKey?: string;

  @Prop({ required: true, index: true })
  label!: string;

  @Prop({ trim: true, minlength: 1, maxlength: 32 })
  shortName?: string;

  @Prop({ match: /^[a-z][a-z0-9-]{0,47}$/ })
  iconKey?: string;

  @Prop({ required: true, enum: ['operational', 'suspicious'] })
  category!: 'operational' | 'suspicious';

  @Prop()
  description?: string;

  @Prop({ type: Object })
  thresholds?: AlertThresholds;

  @Prop({ default: 'medium' })
  defaultSeverity?: string;

  @Prop({ default: false })
  isDefault?: boolean;

  @Prop({ type: Object })
  scope?: AlertTypeScope;

  @Prop({ type: Object })
  schedule?: AlertTypeSchedule;

  @Prop({ type: [String], default: undefined })
  alertTags?: string[];

  @Prop({ default: true })
  enabled?: boolean;

  @Prop({ type: Object })
  notifications?: {
    whatsapp?: string[];
    email?: string[];
    notifyOnSeverities?: Array<'low' | 'medium' | 'high' | 'critical'>;
  };

  @Prop({ index: true })
  policyOwner?: string;

  @Prop()
  policyRevision?: number;

  @Prop()
  policyIdempotencyKey?: string;

  @Prop({type:Number,select:false})
  i3SourceApprovalFence?: number;

  @Prop({type:Number,select:false})
  i3TypeDefaultsFence?: number;
}

export type AlertTypeDocument = HydratedDocument<AlertTypeEntity>;

export const AlertTypeSchema = SchemaFactory.createForClass(AlertTypeEntity);

AlertTypeSchema.index({ tenantId: 1, key: 1 });
