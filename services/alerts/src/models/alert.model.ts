import {LEGACY_INVENTORY_INDEX,LEGACY_INVENTORY_KEYS} from '../notification-decisions/source-owner/source-cutover-indexes';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { TicketingNotificationIsolation } from '../response-policy/ticketing-notification-isolation';
import type { QueueProvenance } from '../queue-provenance';
import type { StoredRecordingObject } from '@veyviz/data-authority/dist/storage/object-storage';
import type { CatalogOccurrence } from '@veyviz/contracts/dist/recording-catalog';
import { HydratedDocument } from 'mongoose';

import type { AlertCategory } from '@veyviz/shared';

export type AlertAcknowledgementAudit = {
  idempotencyKey: string;
  acknowledgedAt: Date;
  actorId: string;
  actorType?: 'user' | 'client' | 'device';
  actorRole?: string;
  permissionId: string;
  cameraId: string;
  requestId?: string;
  sourceIp?: string;
  userAgent?: string;
  note?: string;
};

@Schema({ collection: 'alerts', versionKey: false })
export class AlertEntity {
  @Prop({ type: Object })
  manualOrigin?: { actorId: string; commandHash: string; cameraObservedAt: number; cameraObservationHash: string };
  @Prop({ index: true })
  id?: string;

  @Prop({ required: true, index: true })
  dedupeKey!: string;

  @Prop({ index: true })
  incidentId?: string;

  @Prop()
  incidentNotification?: boolean;

  @Prop({ type: Object })
  ticketingNotificationIsolation?: TicketingNotificationIsolation;

  @Prop()
  incidentJournalRevision?: number;

  @Prop({ type: Number })
  notificationSelectionUseFence?: number;

  @Prop({ type: Object })
  i4SourceCapture?: { causalActionId: string; writerGeneration: number; receiptHash: string };

  @Prop({ type: Object })
  queueProvenance?: QueueProvenance;

  @Prop({ enum: ['active', 'closed'] })
  incidentStatus?: 'active' | 'closed';

  @Prop()
  incidentFirstSeenAt?: number;

  @Prop()
  receivedAt?: number;

  @Prop()
  originalEventType?: string;

  @Prop({ enum: ['open', 'observe'] })
  ruleEpisodeOperation?: 'open' | 'observe';

  @Prop()
  ruleEpisodePayloadHash?: string;

  @Prop()
  ruleEpisodeSourceEventId?: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop()
  cameraName?: string;

  @Prop({ required: true, index: true })
  ts!: number;

  @Prop({ required: true, index: true })
  type!: string;

  @Prop()
  typeLabel?: string;

  @Prop()
  testReplay?: boolean;

  @Prop({ required: false, index: true })
  category?: AlertCategory;

  @Prop({ required: true, index: true })
  severity!: string;

  @Prop()
  agentId?: string;

  @Prop()
  siteId?: string;

  @Prop()
  zoneId?: string;

  @Prop()
  zoneName?: string;

  @Prop()
  floorId?: string;

  @Prop()
  floorName?: string;

  @Prop()
  snapshotUrl?: string;

  @Prop()
  snapshotBucket?: string;

  @Prop()
  snapshotObjectKey?: string;

  @Prop({ type: Object }) snapshotStoredObject?: StoredRecordingObject;
  @Prop() snapshotUploadGrantId?: string;
  @Prop() snapshotContentType?: string;
  @Prop() snapshotSizeBytes?: number;

  @Prop()
  watchlistPersonId?: string;

  @Prop({ type: [String], default: undefined })
  alertTags?: string[];

  @Prop()
  alertRecordingUrl?: string;

  @Prop()
  alertRecordingBucket?: string;

  @Prop()
  alertRecordingObjectKey?: string;

  @Prop({ type: Object }) alertRecordingStoredObject?: StoredRecordingObject;
  @Prop() alertRecordingUploadGrantId?: string;
  @Prop() alertRecordingContentType?: string;
  @Prop() alertRecordingSizeBytes?: number;
  @Prop({ type: Object, select: false })
  recordingFrameEvidence?: { grantId: string; objectVersion: string; frame: NonNullable<CatalogOccurrence['recordingFrame']> };

  @Prop({ type: Object })
  notifications?: {
    whatsapp?: string[];
    email?: string[];
    notifyOnSeverities?: Array<'low' | 'medium' | 'high' | 'critical'>;
  };

  @Prop({ type: Map, of: Object })
  payload?: Record<string, unknown>;

  @Prop({ type: Map, of: Object })
  extras?: Record<string, unknown>;

  @Prop({ required: true, default: 'new' })
  status!: string;

  @Prop({ type: Object })
  acknowledgement?: AlertAcknowledgementAudit;
}

export type AlertDocument = HydratedDocument<AlertEntity>;

export const AlertSchema = SchemaFactory.createForClass(AlertEntity);

export const ALERT_CLIP_CANDIDATE_INDEX = 'alerts_recording_clip_candidates_v1';
export const ALERT_CLIP_CANDIDATE_KEYS = { tenantId: 1, ts: -1, _id: 1, cameraId: 1 } as const;

// Keep the partial index's type-only superset and the exact lookup in lockstep.
export function alertRecordingClipFilter(requireNonemptyStrings: boolean) {
  const string = requireNonemptyStrings ? { $type: 'string', $ne: '' } : { $type: 'string' };
  return { $or: [
    { alertRecordingBucket: string, alertRecordingObjectKey: string },
    { alertRecordingUrl: string },
    { 'payload.alertRecordingBucket': string, 'payload.alertRecordingObjectKey': string },
    { alertRecordingBucket: string, 'payload.alertRecordingObjectKey': string },
    { 'payload.alertRecordingBucket': string, alertRecordingObjectKey: string },
    { 'payload.alertRecordingUrl': string },
    { alertRecordingStoredObject: { $type: 'object' } },
  ] };
}

AlertSchema.index({ tenantId: 1, ts: -1 });
AlertSchema.index(
  ALERT_CLIP_CANDIDATE_KEYS,
  { name: ALERT_CLIP_CANDIDATE_INDEX, partialFilterExpression: alertRecordingClipFilter(false) },
);
AlertSchema.index(
  { tenantId: 1, cameraId: 1, status: 1, ts: -1, _id: -1 },
  { name: 'alerts_camera_status_page_v1' },
);
AlertSchema.index(
  { tenantId: 1, incidentId: 1, ts: -1, _id: -1 },
  { name: 'alerts_incident_latest_v1' },
);
AlertSchema.index({ tenantId: 1, dedupeKey: 1 }, { unique: true });
AlertSchema.index({ tenantId: 1, id: 1 }, { unique: true, sparse: true });
AlertSchema.index({ tenantId: 1, 'payload.aiRule.ruleId': 1, 'payload.aiRule.episodeId': 1,
  ruleEpisodeOperation: 1 }, { name: 'alerts_rule_episode_opening_v2' });
AlertSchema.index({ cameraId: 1, ts: -1 });
AlertSchema.index({ type: 1, ts: -1 });
AlertSchema.index({ severity: 1, ts: -1 });
AlertSchema.index({ category: 1, ts: -1 });
AlertSchema.index({ tenantId: 1, floorId: 1, ts: -1 });
AlertSchema.index({ tenantId: 1, zoneId: 1, ts: -1 });
AlertSchema.index({ tenantId: 1, alertTags: 1, ts: -1 });

AlertSchema.index(LEGACY_INVENTORY_KEYS,{name:LEGACY_INVENTORY_INDEX});
