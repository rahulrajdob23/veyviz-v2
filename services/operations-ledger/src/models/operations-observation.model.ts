import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_observations', versionKey: false, timestamps: true })
export class OperationsObservationEntity {
  @Prop({ required: true, index: true })
  id!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  siteId!: string;

  @Prop({ required: true, index: true })
  cameraId!: string;

  @Prop({ required: true, index: true })
  observedAt!: Date;

  @Prop({ required: true, index: true })
  observationType!: string;

  @Prop()
  registryId?: string;

  @Prop()
  lineId?: string;

  @Prop()
  polygonId?: string;

  @Prop()
  calibrationVersion?: number;

  @Prop()
  topologyCursor?: string;

  @Prop({ type: Object, default: {} })
  measurement!: Record<string, unknown>;

  @Prop({ type: Object, default: {} })
  evidenceRefs!: Record<string, unknown>;

  @Prop()
  sourceEventId?: string;

  @Prop()
  sourceStreamName?: string;

  @Prop()
  sourceMessageId?: string;

  @Prop()
  idempotencyKey?: string;
}

export type OperationsObservationDocument = HydratedDocument<OperationsObservationEntity>;
export const OperationsObservationSchema = SchemaFactory.createForClass(
  OperationsObservationEntity,
);
OperationsObservationSchema.index({ tenantId: 1, siteId: 1, observedAt: -1 });
OperationsObservationSchema.index({ tenantId: 1, siteId: 1, cameraId: 1, observedAt: -1 });
OperationsObservationSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  { unique: true, sparse: true },
);
OperationsObservationSchema.index({ tenantId: 1, sourceStreamName: 1, sourceMessageId: 1 });
