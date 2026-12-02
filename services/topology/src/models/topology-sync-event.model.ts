import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { CameraCalibrationEntity } from './camera-calibration.model';

export function publishedCalibrationSyncEventFilter(
  tenantId: string,
  calibration: Pick<CameraCalibrationEntity, 'id' | 'registryId' | 'calibrationVersion'>,
) {
  return { tenantId, $or: [
    { entityId: calibration.id, entityVersion: calibration.calibrationVersion, type: 'topology.cameraCalibration.upsert' },
    { entityType: 'aiRuleCriteria', 'payload.registryId': calibration.registryId,
      'payload.calibrationVersion': calibration.calibrationVersion },
    { entityType: 'aiRuleCriteria', 'tombstone.registryId': calibration.registryId,
      'tombstone.calibrationVersion': calibration.calibrationVersion },
  ] };
}

export type TopologySyncActor = {
  type: 'user' | 'client' | 'system';
  id: string;
};

export type TopologySyncEventType =
  | 'topology.site.upsert'
  | 'topology.site.delete'
  | 'topology.zone.upsert'
  | 'topology.zone.delete'
  | 'topology.camera.upsert'
  | 'topology.camera.delete'
  | 'topology.cameraCalibration.upsert'
  | 'topology.cameraCalibration.delete'
  | 'topology.aiRuleCriteria.upsert'
  | 'topology.aiRuleCriteria.delete';

export type TopologySyncEntityType =
  | 'site'
  | 'zone'
  | 'camera'
  | 'cameraCalibration'
  | 'aiRuleCriteria';

// Compiled calibration payloads require both revision maps, even when either is empty.
@Schema({ collection: 'topology_sync_events', versionKey: false, minimize: false })
export class TopologySyncEventEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  seq!: number;

  @Prop({ required: true })
  eventId!: string;

  @Prop({
    required: true,
    enum: [
      'topology.site.upsert',
      'topology.site.delete',
      'topology.zone.upsert',
      'topology.zone.delete',
      'topology.camera.upsert',
      'topology.camera.delete',
      'topology.cameraCalibration.upsert',
      'topology.cameraCalibration.delete',
      'topology.aiRuleCriteria.upsert',
      'topology.aiRuleCriteria.delete',
    ],
  })
  type!: TopologySyncEventType;

  @Prop({
    required: true,
    enum: ['site', 'zone', 'camera', 'cameraCalibration', 'aiRuleCriteria'],
    index: true,
  })
  entityType!: TopologySyncEntityType;

  @Prop({ required: true, index: true })
  entityId!: string;

  @Prop()
  entityVersion?: number;

  @Prop({ required: true, default: 1 })
  schemaVersion!: number;

  @Prop({ required: true })
  occurredAt!: Date;

  @Prop({
    type: {
      type: { type: String, enum: ['user', 'client', 'system'] },
      id: { type: String },
    },
  })
  actor?: TopologySyncActor;

  @Prop()
  correlationId?: string;

  @Prop({ type: Object })
  payload?: Record<string, unknown>;

  @Prop({ type: Object })
  tombstone?: Record<string, unknown>;

  @Prop({ required: true, default: Date.now })
  createdAt!: Date;
}

export const TopologySyncEventSchema = SchemaFactory.createForClass(TopologySyncEventEntity);

TopologySyncEventSchema.index({ tenantId: 1, seq: 1 }, { unique: true });
TopologySyncEventSchema.index({ eventId: 1 }, { unique: true });
TopologySyncEventSchema.index({ tenantId: 1, entityType: 1, entityId: 1, seq: 1 });
TopologySyncEventSchema.index({ tenantId: 1, occurredAt: 1 });
