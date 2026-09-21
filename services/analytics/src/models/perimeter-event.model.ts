import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'perimeter_events', versionKey: false })
export class PerimeterEventEntity {
  @Prop()
  siteId?: string;
  @Prop()
  objectClass?: string;
  @Prop()
  aiRuleIntent?: string;
  @Prop()
  observationDigest?: string;
  @Prop()
  observationConflict?: boolean;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  perimeterId!: string;

  @Prop({ required: true })
  slug!: string;

  @Prop({ required: true, index: true, enum: ['perimeter', 'footfall'] })
  type!: string;

  @Prop({ required: true })
  agentId!: string;

  @Prop({ required: true })
  cameraId!: string;

  // ─── Common ──────────────────────────────────────────────
  /** For perimeter: the occupancy count. For footfall: the tally. */
  @Prop({ required: true })
  count!: number;

  // ─── Footfall-specific ───────────────────────────────────
  /** Delta in from this particular update */
  @Prop()
  countIn?: number;

  /** Delta out from this particular update */
  @Prop()
  countOut?: number;

  /** Running cumulative in at time of event */
  @Prop()
  totalIn?: number;

  /** Running cumulative out at time of event */
  @Prop()
  totalOut?: number;

  @Prop()
  registryId?: string;

  @Prop()
  calibrationVersion?: number;

  @Prop()
  topologyCursor?: string;

  @Prop()
  lineId?: string;

  @Prop()
  lineCalibrationId?: string;

  @Prop()
  polygonId?: string;

  @Prop()
  polygonCalibrationId?: string;

  @Prop({ type: [String], default: undefined })
  matchedPolygonCalibrationIds?: string[];

  @Prop()
  primaryPolygonCalibrationId?: string;

  @Prop({ type: [String], default: undefined })
  ignoreRegionIds?: string[];

  @Prop()
  sourceEventId?: string;

  @Prop()
  eventId?: string;

  @Prop({ required: true })
  ts!: number;

  @Prop({ type: Date, required: true })
  tsDate!: Date;
}

export type PerimeterEventDocument = HydratedDocument<PerimeterEventEntity>;
export const PerimeterEventSchema = SchemaFactory.createForClass(PerimeterEventEntity);

// TTL Index: Expire events after 30 days
PerimeterEventSchema.index({ tsDate: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });
PerimeterEventSchema.index({ tenantId: 1, perimeterId: 1, ts: -1 });
PerimeterEventSchema.index(
  { tenantId: 1, perimeterId: 1, sourceEventId: 1 },
  { unique: true, sparse: true },
);
