import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

export type MobileIdempotencyKeyStatus = 'started' | 'completed' | 'failed';

@Schema({ collection: 'mobile_idempotency_keys', versionKey: false, timestamps: true })
export class MobileIdempotencyKeyEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalSub!: string;

  @Prop({ required: true, index: true })
  endpoint!: string;

  @Prop({ required: true })
  idempotencyKey!: string;

  @Prop()
  requestHash?: string;

  @Prop()
  responseHash?: string;

  @Prop({ required: true, enum: ['started', 'completed', 'failed'], index: true })
  status!: MobileIdempotencyKeyStatus;

  @Prop()
  expiresAt?: Date;
}

export type MobileIdempotencyKeyDocument =
  HydratedDocument<MobileIdempotencyKeyEntity>;
export const MobileIdempotencyKeySchema = SchemaFactory.createForClass(
  MobileIdempotencyKeyEntity,
);

MobileIdempotencyKeySchema.index(
  { tenantId: 1, principalSub: 1, endpoint: 1, idempotencyKey: 1 },
  { unique: true },
);
MobileIdempotencyKeySchema.index({ tenantId: 1, principalSub: 1, status: 1 });
MobileIdempotencyKeySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
