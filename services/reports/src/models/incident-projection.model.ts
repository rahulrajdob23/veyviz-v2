import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'report_incident_projection_cursors_v2', versionKey: false })
export class ReportIncidentProjectionCursorEntity {
  @Prop()
  generationId?: string;

  @Prop({ default: 0 })
  bucketPublicationVersion?: number;
  @Prop({ required: true, unique: true })
  tenantId!: string;

  @Prop({ required: true, default: 0 })
  ownerRevision!: number;

  @Prop({ required: true, default: 0 })
  baselineRevision!: number;

  @Prop({ required: true, default: false })
  baselineComplete!: boolean;

  @Prop({ required: true, default: false })
  resetRequired!: boolean;

  @Prop()
  snapshotCapturedAt?: string;

  @Prop({ default: false })
  refreshRequested?: boolean;

  @Prop({ default: 0 })
  refreshVersion?: number;

  @Prop({ type: Object })
  snapshotStage?: {
    generationId: string; throughRevision: number; capturedAt: string; totalAlerts: number;
    linkedAlerts: number; nextCursor: string; processed: number; pages: number;
  };

  @Prop()
  refreshRequestedAt?: Date;

  @Prop()
  refreshLeaseToken?: string;

  @Prop()
  refreshLeaseUntil?: Date;

  @Prop({ enum: ['pending', 'caught_up', 'snapshot_required'], default: 'pending' })
  refreshState?: 'pending' | 'caught_up' | 'snapshot_required';

  // Missing on legacy rows; their revision basis must be established by an owner snapshot.
  @Prop()
  sourceContractVersion?: string;
}

export const ReportIncidentProjectionCursorSchema = SchemaFactory.createForClass(
  ReportIncidentProjectionCursorEntity,
);
ReportIncidentProjectionCursorSchema.index({refreshRequested:1,refreshRequestedAt:1,tenantId:1,refreshLeaseUntil:1},
  {name:'report_incident_refresh_schedule'});

@Schema({ collection: 'report_incident_detections_v2', versionKey: false, timestamps: true })
export class ReportIncidentDetectionEntity {
  @Prop({ required: true })
  generationId!: string;
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  sourceEventId!: string;

  @Prop({ required: true, index: true })
  incidentId!: string;

  @Prop({ required: true, index: true })
  occurredAt!: number;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop()
  siteId?: string;

  @Prop()
  floorId?: string;

  @Prop()
  floorName?: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop({ required: true })
  type!: string;

  @Prop()
  category?: string;

  @Prop({ required: true })
  severity!: string;

  @Prop()
  testReplay?: boolean;
}

export type ReportIncidentDetectionDocument = HydratedDocument<ReportIncidentDetectionEntity>;
export const ReportIncidentDetectionSchema = SchemaFactory.createForClass(
  ReportIncidentDetectionEntity,
);
ReportIncidentDetectionSchema.index(
  { tenantId: 1, generationId: 1, sourceEventId: 1 },
  { unique: true, name: 'report_incident_detections_tenant_source' },
);
ReportIncidentDetectionSchema.index({ tenantId: 1, generationId: 1, occurredAt: 1, cameraId: 1 });

@Schema({ collection: 'report_incident_mutations_v2', versionKey: false })
export class ReportIncidentMutationEntity {
  @Prop({ required: true })
  generationId!: string;
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  eventId!: string;

  @Prop({ required: true })
  revision!: number;
}

export const ReportIncidentMutationSchema = SchemaFactory.createForClass(
  ReportIncidentMutationEntity,
);
ReportIncidentMutationSchema.index(
  { tenantId: 1, generationId: 1, eventId: 1 },
  { unique: true, name: 'report_incident_mutations_tenant_event' },
);
ReportIncidentMutationSchema.index(
  { tenantId: 1, generationId: 1, revision: 1 },
  { unique: true, name: 'report_incident_mutations_tenant_revision' },
);

@Schema({ collection: 'report_incident_time_buckets_v2', versionKey: false, timestamps: true })
export class ReportIncidentTimeBucketEntity {
  @Prop({ required: true })
  generationId!: string;

  @Prop({ required: true })
  bucketGenerationId!: string;
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  siteId!: string;

  @Prop({ required: true })
  cameraId!: string;

  @Prop({ required: true, type: Object })
  dimensions!: Record<string, string>;

  @Prop({ required: true })
  dimensionsKey!: string;

  @Prop({ required: true })
  timezone!: string;

  @Prop({ required: true })
  period!: 'hour' | 'day';

  @Prop({ required: true })
  from!: number;

  @Prop({ required: true })
  to!: number;

  @Prop({ required: true })
  metric!: 'grouped_incidents';

  @Prop({ required: true })
  incidentId!: string;

  @Prop({ required: true })
  sourceContractVersion!: string;

  @Prop({ required: true, min: 1 })
  detectionCount!: number;
}

export const ReportIncidentTimeBucketSchema = SchemaFactory.createForClass(
  ReportIncidentTimeBucketEntity,
);
ReportIncidentTimeBucketSchema.index(
  {
    tenantId: 1,
    generationId: 1,
    bucketGenerationId: 1,
    siteId: 1,
    cameraId: 1,
    timezone: 1,
    period: 1,
    from: 1,
    metric: 1,
    dimensionsKey: 1,
    incidentId: 1,
    sourceContractVersion: 1,
  },
  { unique: true, name: 'report_incident_time_buckets_owner_dimension_period' },
);

@Schema({ collection: 'report_incident_time_bucket_cursors_v2', versionKey: false })
export class ReportIncidentTimeBucketCursorEntity {
  @Prop({ required: true })
  generationId!: string;

  @Prop({ required: true })
  bucketGenerationId!: string;
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  timezone!: string;

  @Prop({ required: true, default: -1 })
  sourceRevision!: number;

  @Prop()
  sourceContractVersion?: string;
}

export const ReportIncidentTimeBucketCursorSchema = SchemaFactory.createForClass(
  ReportIncidentTimeBucketCursorEntity,
);
ReportIncidentTimeBucketCursorSchema.index(
  { tenantId: 1, generationId: 1, timezone: 1 },
  { unique: true, name: 'report_incident_time_bucket_cursors_tenant_timezone' },
);
