import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import type { IncidentListEvent } from '../incident-list-projection';

export type AlertIncidentStatus = 'active' | 'closed';

@Schema({ collection: 'alert_incidents', versionKey: false })
export class AlertIncidentEntity {
  @Prop({ type: Object })
  manualOrigin?: { actorId: string; cameraObservedAt: number; cameraObservationHash: string };

  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  activeMatchKey!: string;

  @Prop({ required: true, default: 'active', index: true })
  status!: AlertIncidentStatus;

  @Prop({ enum: ['new', 'acknowledged', 'resolved'] })
  triageStatus?: 'new' | 'acknowledged' | 'resolved';

  @Prop({ min: 0 })
  triageVersion?: number;

  @Prop()
  triageUpdatedAt?: number;

  @Prop()
  triageUpdatedBy?: string;

  @Prop()
  lastTriageTransitionId?: string;

  @Prop({ required: true, index: true })
  severity!: string;

  @Prop({ required: true, default: 0 })
  severityRank!: number;

  @Prop({ required: true, index: true })
  type!: string;

  @Prop()
  category?: string;

  @Prop()
  siteId?: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop()
  cameraName?: string;

  @Prop()
  floorId?: string;

  @Prop()
  floorName?: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop({ required: function(this: AlertIncidentEntity) { return this.lifecycle !== 'manual'; }, index: true })
  ruleId?: string;

  @Prop()
  ruleVersion?: string;

  @Prop()
  ruleName?: string;

  @Prop()
  subjectId?: string;

  @Prop({ required: true, index: true })
  firstSeenAt!: number;

  @Prop({ required: true, index: true })
  lastSeenAt!: number;

  @Prop({ required: true, default: 0 })
  detectionCount!: number;

  @Prop()
  summary?: string;

  @Prop({ type: [String], default: [] })
  alertTags!: string[];

  @Prop()
  latestEventId?: string;

  @Prop()
  latestEventAt?: number;

  @Prop()
  latestImageEventId?: string;

  @Prop()
  latestImageAt?: number;

  @Prop({ type: Object })
  listProjection?: {
    latestEvent: IncidentListEvent;
    latestImage?: IncidentListEvent;
  };

  @Prop({ type: [String], default: [] })
  sourceEventIds!: string[];

  @Prop({ enum: ['canonical_detection_rows_v1'] })
  sourceAssociationMode?: 'canonical_detection_rows_v1';

  @Prop()
  lastNotificationEventId?: string;

  @Prop()
  closedAt?: number;

  @Prop({ enum: ['rule_episode', 'manual'] })
  lifecycle?: 'rule_episode' | 'manual';

  @Prop()
  episodeId?: string;

  @Prop()
  registryId?: string;

  @Prop()
  ruleEpisodeOpenHash?: string;

  @Prop()
  ruleEpisodeCloseHash?: string;

  @Prop()
  ruleEpisodeCloseSourceEventId?: string;

  @Prop({
    enum: ['condition_cleared', 'schedule_ended', 'configuration_changed'],
  })
  closeReason?:
    | 'condition_cleared'
    | 'schedule_ended'
    | 'configuration_changed';
}

export type AlertIncidentDocument = HydratedDocument<AlertIncidentEntity>;
export const AlertIncidentSchema =
  SchemaFactory.createForClass(AlertIncidentEntity);

AlertIncidentSchema.index(
  { tenantId: 1, activeMatchKey: 1 },
  {
    unique: true,
    name: 'tenant_active_incident_match_unique',
    partialFilterExpression: { status: 'active' },
  },
);
AlertIncidentSchema.index({ tenantId: 1, status: 1, lastSeenAt: -1 });
AlertIncidentSchema.index({
  tenantId: 1,
  cameraId: 1,
  status: 1,
  lastSeenAt: -1,
});
AlertIncidentSchema.index({ tenantId: 1, sourceEventIds: 1 });
AlertIncidentSchema.index(
  { tenantId: 1, ruleId: 1, episodeId: 1 },
  {
    unique: true,
    name: 'tenant_rule_episode_unique',
    partialFilterExpression: { lifecycle: 'rule_episode' },
  },
);
AlertIncidentSchema.index({ tenantId: 1, registryId: 1, ruleId: 1, episodeId: 1 },
  { name: 'tenant_camera_rule_episode_v2', partialFilterExpression: { lifecycle: 'rule_episode' } });
AlertIncidentSchema.index(
  { tenantId: 1, lastSeenAt: -1, _id: -1 },
  { name: 'alerts_incident_keyset_v1' },
);
AlertIncidentSchema.index(
  { tenantId: 1, cameraId: 1, lastSeenAt: -1, _id: -1 },
  { name: 'alerts_incident_camera_keyset_v1' },
);
