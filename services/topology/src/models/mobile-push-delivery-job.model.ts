import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'mobile_push_delivery_jobs',
  versionKey: false,
  timestamps: true,
})
export class MobilePushDeliveryJobEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalSub!: string;

  @Prop({ required: true, index: true })
  jobId!: string;

  @Prop({ required: true, index: true })
  notificationId!: string;

  @Prop({ required: true })
  idempotencyKey!: string;

  @Prop({ required: true, index: true })
  status!: 'queued' | 'running' | 'completed' | 'failed';

  @Prop({ required: true, default: 0 })
  attemptCount!: number;

  @Prop({ required: true, default: 3 })
  maxAttempts!: number;

  @Prop({ required: true, index: true })
  requestedAt!: Date;

  @Prop({ index: true })
  retryAfter?: Date;

  @Prop({ index: true })
  leaseUntil?: Date;

  @Prop()
  workerId?: string;

  @Prop()
  completedAt?: Date;

  @Prop()
  failedAt?: Date;

  @Prop()
  failedReason?: string;

  @Prop()
  expiresAt?: Date;

  @Prop()
  recipientCount?: number;

  @Prop()
  fcmCount?: number;

  @Prop()
  apnsCount?: number;

  @Prop()
  sentCount?: number;

  @Prop()
  failedCount?: number;
}

export type MobilePushDeliveryJobDocument =
  HydratedDocument<MobilePushDeliveryJobEntity>;
export const MobilePushDeliveryJobSchema = SchemaFactory.createForClass(
  MobilePushDeliveryJobEntity,
);

MobilePushDeliveryJobSchema.index({ tenantId: 1, jobId: 1 }, { unique: true });
MobilePushDeliveryJobSchema.index(
  { tenantId: 1, notificationId: 1, idempotencyKey: 1 },
  { unique: true },
);
MobilePushDeliveryJobSchema.index({
  status: 1,
  retryAfter: 1,
  leaseUntil: 1,
  requestedAt: 1,
});
MobilePushDeliveryJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
