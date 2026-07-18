import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { AiRuleCriteria } from '@veyviz/shared';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'ai_rule_criteria', versionKey: false, timestamps: true })
export class AiRuleCriteriaEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  registryId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true, index: true })
  calibrationVersion!: number;

  @Prop({ required: true, index: true })
  geometryId!: string;

  @Prop({ required: true, index: true })
  ruleId!: string;

  @Prop({ required: true, index: true })
  criteriaRevisionId!: string;

  @Prop({ required: true, index: true })
  criteriaHash!: string;

  @Prop({
    required: true,
    index: true,
    type: String,
    enum: ['queue_zone', 'count_zone', 'dwell_zone', 'restricted_zone', 'lpr_gate'],
  })
  intent!: AiRuleCriteria['intent'];

  @Prop({ required: true, default: true, index: true })
  active!: boolean;

  @Prop({ required: true, default: true })
  enabled!: boolean;

  @Prop({ type: Object, required: true })
  criteria!: AiRuleCriteria;

  @Prop({ required: true })
  createdAt!: Date;

  @Prop()
  createdBy?: string;

  @Prop({ required: true })
  updatedAt!: Date;

  @Prop()
  updatedBy?: string;
}

export type AiRuleCriteriaDocument = HydratedDocument<AiRuleCriteriaEntity>;

export const AiRuleCriteriaSchema = SchemaFactory.createForClass(AiRuleCriteriaEntity);

AiRuleCriteriaSchema.index(
  { tenantId: 1, registryId: 1, cameraId: 1, calibrationVersion: 1, ruleId: 1, active: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);
AiRuleCriteriaSchema.index({ tenantId: 1, criteriaRevisionId: 1 }, { unique: true });
AiRuleCriteriaSchema.index({ tenantId: 1, registryId: 1, calibrationVersion: 1, active: 1 });
