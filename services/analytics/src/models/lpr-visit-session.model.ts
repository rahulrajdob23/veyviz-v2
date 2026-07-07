import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

class LprVisitSnapshot {
  @Prop({ required: true, enum: ['entry', 'exit', 'pass'] })
  tag!: string;

  @Prop({ required: true })
  ts!: number;

  @Prop({ required: true })
  imageUrl!: string;
}

class LprRecordingRef {
  @Prop({ required: true, enum: ['ai-service'] })
  source!: string;

  @Prop({ required: true })
  url!: string;

  @Prop({ default: true })
  playable!: boolean;

  @Prop({ default: true })
  downloadable!: boolean;

  @Prop()
  mimeType?: string;

  @Prop()
  durationSeconds?: number;
}

class LprVisitorLogEntry {
  @Prop({ required: true })
  id!: string;

  @Prop()
  purpose?: string;

  @Prop()
  destination?: string;

  @Prop()
  passengerCount?: number;

  @Prop()
  expectedDuration?: string;

  @Prop()
  contactName?: string;

  @Prop()
  contactPhone?: string;

  @Prop()
  badgeRef?: string;

  @Prop()
  notes?: string;

  @Prop({
    enum: [
      'denied_entry',
      'authorized_once',
      'authorized_by_manager',
      'false_read',
      'escalated',
      'resolved',
    ],
  })
  decision?: string;

  @Prop()
  approvedByName?: string;

  @Prop()
  approvedByRole?: string;

  @Prop()
  approvalNote?: string;

  @Prop()
  approvalExpiresAt?: number;

  @Prop({ required: true })
  createdAt!: number;

  @Prop()
  createdBy?: string;

  @Prop()
  createdBySubject?: string;
}

class LprOperatorActionEntry {
  @Prop({ required: true })
  id!: string;

  @Prop({ required: true })
  action!: string;

  @Prop()
  reason?: string;

  @Prop()
  notes?: string;

  @Prop({
    enum: [
      'denied_entry',
      'authorized_once',
      'authorized_by_manager',
      'false_read',
      'escalated',
      'resolved',
    ],
  })
  decision?: string;

  @Prop()
  approvedByName?: string;

  @Prop()
  approvedByRole?: string;

  @Prop()
  approvalNote?: string;

  @Prop()
  approvalExpiresAt?: number;

  @Prop({ required: true })
  createdAt!: number;

  @Prop()
  createdBy?: string;

  @Prop()
  createdBySubject?: string;
}

@Schema({ collection: 'lpr_visit_sessions', versionKey: false, timestamps: true })
export class LprVisitSessionEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ index: true })
  siteId?: string;

  @Prop({ required: true })
  plateText!: string;

  @Prop({ required: true, index: true })
  normalizedPlateText!: string;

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
  entryAt!: number;

  @Prop()
  exitAt?: number;

  @Prop()
  durationSeconds?: number;

  @Prop({ required: true, enum: ['inside', 'exited', 'open'] })
  status!: string;

  @Prop({
    required: true,
    enum: ['unconfigured', 'log_only', 'monitor', 'restrict', 'auto_allow'],
    default: 'unconfigured',
  })
  policyStatus!: string;

  @Prop()
  policyId?: string;

  @Prop({ default: false })
  alertOnDetection!: boolean;

  @Prop({ default: false })
  automateGateAccess!: boolean;

  @Prop({ default: false })
  restrictEntry!: boolean;

  @Prop()
  alertTypeKey?: string;

  @Prop({ enum: ['low', 'medium', 'high', 'critical'] })
  severity?: string;

  @Prop()
  policyNotes?: string;

  @Prop()
  policyExpiresAt?: number;

  @Prop({ required: true })
  confidence!: number;

  @Prop({ required: true, enum: ['inbound', 'outbound', 'unknown'] })
  direction!: string;

  @Prop({ required: true, enum: ['whitelisted', 'blacklisted', 'unknown'] })
  watchlistStatus!: string;

  @Prop()
  watchlistLabel?: string;

  @Prop()
  vehicleClass?: string;

  @Prop()
  aiRuleId?: string;

  @Prop()
  aiRuleGeometryId?: string;

  @Prop()
  aiRuleLineId?: string;

  @Prop()
  criteriaHash?: string;

  @Prop()
  criteriaRevisionId?: string;

  @Prop()
  sourceEventId?: string;

  @Prop()
  calibrationVersion?: number;

  @Prop()
  topologyCursor?: string;

  @Prop({ type: [LprVisitSnapshot], default: [] })
  snapshots!: LprVisitSnapshot[];

  @Prop({ type: LprVisitSnapshot })
  entrySnapshot?: LprVisitSnapshot;

  @Prop({ type: LprVisitSnapshot })
  exitSnapshot?: LprVisitSnapshot;

  @Prop({ type: LprRecordingRef })
  recording?: LprRecordingRef;

  @Prop({ type: [LprVisitorLogEntry], default: [] })
  visitorLog!: LprVisitorLogEntry[];

  @Prop({ type: [LprOperatorActionEntry], default: [] })
  operatorActions!: LprOperatorActionEntry[];

  @Prop({ index: true })
  firstDetectionAt?: number;

  @Prop({ index: true })
  latestDetectionAt?: number;

  @Prop({ default: 1 })
  detectionCount!: number;

  @Prop()
  lastSeenCameraId?: string;

  @Prop()
  pairingReason?: string;
}

export type LprVisitSessionDocument = HydratedDocument<LprVisitSessionEntity>;

export const LprVisitSessionSchema = SchemaFactory.createForClass(LprVisitSessionEntity);

LprVisitSessionSchema.index({ tenantId: 1, entryAt: -1 });
LprVisitSessionSchema.index({ tenantId: 1, normalizedPlateText: 1, entryAt: -1 });
LprVisitSessionSchema.index({ tenantId: 1, cameraId: 1, entryAt: -1 });
LprVisitSessionSchema.index({ tenantId: 1, siteId: 1, normalizedPlateText: 1, entryAt: -1 });
LprVisitSessionSchema.index({ tenantId: 1, status: 1, entryAt: -1 });
LprVisitSessionSchema.index({ tenantId: 1, siteId: 1, status: 1, latestDetectionAt: -1 });
LprVisitSessionSchema.index({ tenantId: 1, cameraId: 1, status: 1, latestDetectionAt: -1 });
