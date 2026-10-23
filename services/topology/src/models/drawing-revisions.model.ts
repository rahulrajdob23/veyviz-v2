import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  DrawingMeasurementBindingV1,
  DrawingRuleRevisionV2,
  MeasurementConfigProjectionV2,
} from '@veyviz/shared';
import type { CameraCalibrationPoint } from '@veyviz/shared';

/**
 * Pack-14 Phase B. FOUR collections, because there are four concerns and `ai_rule_criteria` is one
 * document holding three of them.
 *
 *   drawing_geometry_revisions            what was drawn — points, nothing else
 *   measurement_binding_revisions         what is measured on that shape, and where it is stored
 *   drawing_rule_revisions                when that measurement becomes an incident
 *   measurement_config_projection_outbox  the durable Topology -> Analytics handover
 *
 * A geometry revision is shared: several bindings and several rules point at one, so moving a
 * polygon is one edit rather than one edit per rule. `ai_rule_criteria` cannot express that — its
 * unique index is keyed on `ruleId`, so geometry is duplicated per rule and an edit to one rule's
 * copy silently disagrees with the other's.
 *
 * THE OUTBOX IS NOT `measurement_config_projections`. That physical name belongs to ANALYTICS
 * (`MEASUREMENT_V2_ANALYTICS_COLLECTIONS`, created in Phase C) and its logical name is registered
 * under the analytics authority there. Declaring the same logical name under two owners is exactly
 * what `tools/contracts/tenancy-contract-set.test.mjs` now refuses. This is topology's outbox of
 * what to hand over; the analytics collection is the handed-over copy.
 */

@Schema({ collection: 'drawing_geometry_revisions', versionKey: false })
export class DrawingGeometryRevisionEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  registryId!: string;

  @Prop({ required: true })
  cameraId!: string;

  @Prop({ required: true, index: true })
  calibrationVersion!: number;

  @Prop({ required: true, index: true })
  geometryId!: string;

  @Prop({ required: true, index: true })
  geometryRevisionId!: string;

  @Prop({ required: true, index: true })
  geometryHash!: string;

  @Prop({ required: true, type: String, enum: ['line', 'polygon'] })
  geometryType!: 'line' | 'polygon';

  @Prop({ type: [Object], required: true })
  points!: CameraCalibrationPoint[];

  @Prop({ required: true })
  createdAt!: Date;

  @Prop({ required: true })
  createdBy!: string;
}

export const DrawingGeometryRevisionSchema = SchemaFactory.createForClass(
  DrawingGeometryRevisionEntity,
);

DrawingGeometryRevisionSchema.index({ tenantId: 1, geometryRevisionId: 1 }, { unique: true });
// Identity is content, so re-saving unchanged points reuses the revision instead of growing one
// per keystroke — and two rules that draw the same shape converge on the same snapshot.
DrawingGeometryRevisionSchema.index(
  { tenantId: 1, registryId: 1, calibrationVersion: 1, geometryId: 1, geometryHash: 1 },
  { unique: true },
);

@Schema({ collection: 'measurement_binding_revisions', versionKey: false })
export class MeasurementBindingRevisionEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  registryId!: string;

  @Prop({ required: true, index: true })
  calibrationVersion!: number;

  @Prop({ required: true, index: true })
  measurementBindingId!: string;

  @Prop({ required: true, index: true })
  bindingRevisionId!: string;

  /** The immutable geometry snapshot this binding measures on. Not a Phase A wire field — see the
   * Phase B header in `libs/shared/src/domain/measurement-v2.ts`. */
  @Prop({ required: true, index: true })
  geometryRevisionId!: string;

  @Prop({ required: true, index: true })
  active!: boolean;

  @Prop({ required: true })
  withdrawn!: boolean;

  @Prop({ type: Object, required: true })
  binding!: DrawingMeasurementBindingV1;

  @Prop({ required: true })
  createdAt!: Date;

  @Prop({ required: true })
  createdBy!: string;
}

export const MeasurementBindingRevisionSchema = SchemaFactory.createForClass(
  MeasurementBindingRevisionEntity,
);

MeasurementBindingRevisionSchema.index({ tenantId: 1, bindingRevisionId: 1 }, { unique: true });
MeasurementBindingRevisionSchema.index(
  { tenantId: 1, registryId: 1, measurementBindingId: 1, active: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);

@Schema({ collection: 'drawing_rule_revisions', versionKey: false })
export class DrawingRuleRevisionEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  registryId!: string;

  @Prop({ required: true, index: true })
  calibrationVersion!: number;

  @Prop({ required: true, index: true })
  ruleId!: string;

  @Prop({ required: true, index: true })
  ruleRevisionId!: string;

  @Prop({ required: true, index: true })
  geometryRevisionId!: string;

  @Prop({ required: true, index: true })
  active!: boolean;

  /**
   * `withdrawn` is what DELETE writes. Revisions are immutable audit records and ADR-009 decision 8
   * keeps V2 records after a rollback rather than deleting them, so a deleted rule is tombstoned
   * and dropped from every list and every projection — gone from the product, still answerable to
   * "what was this camera measuring on the 4th".
   */
  @Prop({ required: true })
  withdrawn!: boolean;

  @Prop({ type: Object, required: true })
  rule!: DrawingRuleRevisionV2;

  @Prop({ required: true })
  createdAt!: Date;

  @Prop({ required: true })
  createdBy!: string;
}

export const DrawingRuleRevisionSchema = SchemaFactory.createForClass(DrawingRuleRevisionEntity);

DrawingRuleRevisionSchema.index({ tenantId: 1, ruleRevisionId: 1 }, { unique: true });
DrawingRuleRevisionSchema.index(
  { tenantId: 1, registryId: 1, ruleId: 1, active: 1 },
  { unique: true, partialFilterExpression: { active: true } },
);
DrawingRuleRevisionSchema.index({ tenantId: 1, geometryRevisionId: 1, active: 1 });

@Schema({ collection: 'measurement_config_projection_outbox', versionKey: false, minimize: false })
export class MeasurementConfigProjectionOutboxEntity {
  @Prop()
  deliveredAt?: Date;

  @Prop()
  nextAttemptAt?: Date;

  @Prop()
  deliveryStatus?: string;

  @Prop({ default: 0 })
  deliveryAttempts?: number;
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  registryId!: string;

  /**
   * A COLUMN, not only a field inside `projection`. One row is one camera at ONE calibration
   * version, so "the newest handover for this camera" is a well-formed question only once the
   * version is part of the key: a camera with active rules on two versions has two newest rows,
   * and a reader that took the plain newest would silently drop one of them.
   */
  @Prop({ required: true, index: true })
  calibrationVersion!: number;

  @Prop({ required: true, index: true })
  projectionSeq!: number;

  @Prop({ type: Object, required: true })
  projection!: MeasurementConfigProjectionV2;

  @Prop({ required: true })
  createdAt!: Date;
}

export const MeasurementConfigProjectionOutboxSchema = SchemaFactory.createForClass(
  MeasurementConfigProjectionOutboxEntity,
);

MeasurementConfigProjectionOutboxSchema.index({ tenantId: 1, projectionSeq: 1 }, { unique: true });
MeasurementConfigProjectionOutboxSchema.index({
  deliveredAt: 1,
  nextAttemptAt: 1,
  projectionSeq: 1,
});
MeasurementConfigProjectionOutboxSchema.index({ tenantId: 1, registryId: 1, projectionSeq: -1 });
MeasurementConfigProjectionOutboxSchema.index({
  tenantId: 1,
  registryId: 1,
  calibrationVersion: 1,
  projectionSeq: -1,
});
