import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'lnpr_events', versionKey: false })
export class LnprEventEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ index: true })
  siteId?: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop()
  cameraName?: string;

  @Prop({ required: true, index: true })
  agentId!: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop({ required: true, index: true })
  ts!: number;

  @Prop({ required: true })
  plateText!: string;

  @Prop({ required: true })
  confidence!: number;

  @Prop({ required: true, enum: ['inbound', 'outbound', 'unknown'] })
  direction!: string;

  @Prop()
  registryId?: string;

  @Prop()
  calibrationVersion?: number;

  @Prop()
  topologyCursor?: string;

  @Prop()
  ruleId?: string;

  @Prop()
  lineId?: string;

  @Prop()
  lineCalibrationId?: string;

  @Prop()
  criteriaHash?: string;

  @Prop()
  criteriaRevisionId?: string;

  @Prop()
  sourceEventId?: string;

  @Prop({ type: [Number] })
  bbox?: number[];

  @Prop({ required: true, enum: ['whitelisted', 'blacklisted', 'unknown'] })
  watchlistStatus!: string;

  @Prop()
  watchlistLabel?: string;

  @Prop()
  vehicleClass?: string;

  @Prop()
  snapshotUrl?: string;

  @Prop()
  recordingUrl?: string;

  @Prop()
  recordingDurationSeconds?: number;

  @Prop()
  recordingMimeType?: string;
}

export type LnprEventDocument = HydratedDocument<LnprEventEntity>;

export const LnprEventSchema = SchemaFactory.createForClass(LnprEventEntity);

LnprEventSchema.index({ tenantId: 1, cameraId: 1, ts: -1 });
LnprEventSchema.index({ tenantId: 1, ts: -1 });
LnprEventSchema.index({ tenantId: 1, siteId: 1, ts: -1 });
LnprEventSchema.index({ tenantId: 1, sourceEventId: 1 }, { unique: true, sparse: true });
