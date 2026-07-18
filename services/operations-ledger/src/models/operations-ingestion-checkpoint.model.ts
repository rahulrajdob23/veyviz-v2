import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'operations_ingestion_checkpoints',
  versionKey: false,
  timestamps: true,
})
export class OperationsIngestionCheckpointEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  sourceStreamName!: string;

  @Prop({ required: true, index: true })
  sourceMessageId!: string;

  @Prop({ required: true })
  idempotencyKey!: string;

  @Prop({ required: true })
  processedAt!: Date;

  @Prop({ required: true, default: 0 })
  retryCount!: number;
}

export type OperationsIngestionCheckpointDocument =
  HydratedDocument<OperationsIngestionCheckpointEntity>;
export const OperationsIngestionCheckpointSchema = SchemaFactory.createForClass(
  OperationsIngestionCheckpointEntity,
);
OperationsIngestionCheckpointSchema.index(
  { tenantId: 1, sourceStreamName: 1, sourceMessageId: 1 },
  { unique: true },
);
OperationsIngestionCheckpointSchema.index({ tenantId: 1, idempotencyKey: 1 }, { unique: true });
