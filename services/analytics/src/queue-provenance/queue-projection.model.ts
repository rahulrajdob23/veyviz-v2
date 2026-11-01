import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

export const QUEUE_DETECTIONS_COLLECTION = 'analytics_queue_incident_detections';
export const QUEUE_CURSORS_COLLECTION = 'analytics_queue_incident_cursors';

@Schema({ collection: QUEUE_DETECTIONS_COLLECTION, versionKey: false, strict: false })
export class QueueIncidentDetectionEntity {
  @Prop({ required: true }) tenantId!: string;
  @Prop({ required: true }) generation!: string;
  @Prop({ required: true }) id!: string;
  @Prop({ required: true }) incidentId!: string;
  @Prop({ required: true }) cameraId!: string;
  @Prop({ required: true }) ts!: number;
  @Prop({ type: Object }) queueProvenance?: Record<string, unknown>;
}
export const QueueIncidentDetectionSchema = SchemaFactory.createForClass(QueueIncidentDetectionEntity);
QueueIncidentDetectionSchema.index({ tenantId: 1, generation: 1, id: 1 }, { unique: true });
QueueIncidentDetectionSchema.index({ tenantId: 1, generation: 1, ts: -1, cameraId: 1 });
QueueIncidentDetectionSchema.index({ tenantId: 1, generation: 1, incidentId: 1 });

@Schema({ collection: QUEUE_CURSORS_COLLECTION, versionKey: false })
export class QueueIncidentCursorEntity {
  @Prop({ required: true, unique: true }) tenantId!: string;
  @Prop({ required: true, default: 'alerts.incidents.queue.v1' }) queueContractVersion!: string;
  @Prop({ required: true }) generation!: string;
  @Prop({ required: true, default: 0 }) revision!: number;
  @Prop({ required: true, default: false }) ready!: boolean;
  @Prop() afterId?: string;
  @Prop() capturedAt?: string;
  @Prop() throughRevision?: number;
}
export const QueueIncidentCursorSchema = SchemaFactory.createForClass(QueueIncidentCursorEntity);
