import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({ collection: 'operations_dead_letters', versionKey: false, timestamps: true })
export class OperationsDeadLetterEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  sourceStreamName!: string;

  @Prop({ required: true, index: true })
  sourceMessageId!: string;

  @Prop({ required: true, index: true })
  idempotencyKey!: string;

  @Prop({ type: Object, required: true })
  payload!: Record<string, unknown>;

  @Prop({ required: true })
  deadLetterReason!: string;

  @Prop({ required: true, default: 0 })
  retryCount!: number;

  @Prop({ required: true })
  createdAt!: Date;
}

export type OperationsDeadLetterDocument = HydratedDocument<OperationsDeadLetterEntity>;
export const OperationsDeadLetterSchema = SchemaFactory.createForClass(OperationsDeadLetterEntity);
OperationsDeadLetterSchema.index({ tenantId: 1, createdAt: -1 });
OperationsDeadLetterSchema.index(
  { tenantId: 1, idempotencyKey: 1 },
  {
    unique: true,
    name: 'operations_dead_letter_tenant_idempotency_unique',
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  },
);
OperationsDeadLetterSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });
