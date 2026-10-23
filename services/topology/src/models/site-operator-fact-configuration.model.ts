import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ _id: false, versionKey: false })
export class DirectAreaAssignment {
  @Prop({ required: true, immutable: true })
  cameraId!: string;

  @Prop({ required: true, immutable: true })
  areaId!: string;

  @Prop({ required: true, immutable: true })
  label!: string;
}

const DirectAreaAssignmentSchema = SchemaFactory.createForClass(DirectAreaAssignment);

@Schema({ _id: false, versionKey: false })
export class ExteriorBoundaryAssignment {
  @Prop({ required: true, immutable: true })
  cameraId!: string;

  @Prop({ required: true, immutable: true })
  boundaryId!: string;
}

const ExteriorBoundaryAssignmentSchema = SchemaFactory.createForClass(ExteriorBoundaryAssignment);

@Schema({ _id: false, versionKey: false })
export class OpeningBaseline {
  @Prop({ required: true, immutable: true, min: 0, max: Number.MAX_SAFE_INTEGER })
  value!: number;

  @Prop({ required: true, immutable: true, type: Date })
  asOf!: Date;
}

const OpeningBaselineSchema = SchemaFactory.createForClass(OpeningBaseline);

@Schema({ _id: false, versionKey: false })
export class ExteriorBoundarySet {
  @Prop({ required: true, immutable: true })
  id!: string;

  @Prop({ required: true, immutable: true })
  label!: string;

  @Prop({ type: [ExteriorBoundaryAssignmentSchema], required: true, immutable: true })
  assignments!: ExteriorBoundaryAssignment[];

  @Prop({
    required: true,
    immutable: true,
    validate: (value: unknown) => value === true,
  })
  completeExteriorCoverage!: true;

  @Prop({
    required: true,
    immutable: true,
    validate: (value: unknown) => value === true,
  })
  nonOverlapping!: true;

  @Prop({ type: OpeningBaselineSchema, required: true, immutable: true })
  openingBaseline!: OpeningBaseline;
}

const ExteriorBoundarySetSchema = SchemaFactory.createForClass(ExteriorBoundarySet);

/**
 * Immutable administrator approvals for the meanings behind customer-facing people counts.
 *
 * Each save inserts a new revision. Keeping prior revisions makes it possible to show exactly who
 * approved a direct area, exterior boundary set and opening baseline at any point in time.
 */
@Schema({ collection: 'site_operator_fact_configurations', versionKey: false })
export class SiteOperatorFactConfigurationEntity {
  @Prop({ required: true, index: true, immutable: true })
  tenantId!: string;

  @Prop({ required: true, index: true, immutable: true })
  siteId!: string;

  @Prop({ required: true, immutable: true, min: 1, max: Number.MAX_SAFE_INTEGER })
  configurationRevision!: number;

  @Prop({
    type: Number,
    default: null,
    immutable: true,
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  })
  supersedesRevision!: number | null;

  @Prop({ required: true, immutable: true, min: 1, max: Number.MAX_SAFE_INTEGER })
  timePolicyVersion!: number;

  @Prop({ required: true, immutable: true, match: /^[a-f0-9]{64}$/ })
  sourceConfigurationVersion!: string;

  @Prop({ type: [DirectAreaAssignmentSchema], required: true, default: [], immutable: true })
  directAreas!: DirectAreaAssignment[];

  @Prop({ type: [ExteriorBoundarySetSchema], required: true, immutable: true })
  boundarySets!: ExteriorBoundarySet[];

  @Prop({ required: true, immutable: true })
  approvedBy!: string;

  @Prop({ required: true, immutable: true, type: Date })
  approvedAt!: Date;

  @Prop({ immutable: true })
  approvalRequestId?: string;
}

export const SiteOperatorFactConfigurationSchema = SchemaFactory.createForClass(
  SiteOperatorFactConfigurationEntity,
);

SiteOperatorFactConfigurationSchema.index(
  { tenantId: 1, siteId: 1, configurationRevision: 1 },
  { unique: true },
);
SiteOperatorFactConfigurationSchema.index({ tenantId: 1, siteId: 1, approvedAt: -1 });
