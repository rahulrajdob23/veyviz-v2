import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'mobile_push_devices',
  versionKey: false,
  timestamps: true,
})
export class MobilePushDeviceEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  principalId!: string;

  @Prop({ required: true, index: true })
  deviceIdHash!: string;

  @Prop({ required: true })
  deviceIdMasked!: string;

  @Prop({ required: true, enum: ['android', 'ios'], index: true })
  platform!: 'android' | 'ios';

  @Prop({ required: true })
  appVersion!: string;

  @Prop()
  osVersion?: string;

  @Prop({ index: true })
  sessionIdHash?: string;

  @Prop({ required: true, index: true })
  pushTokenHash!: string;

  @Prop({ select: false })
  pushTokenCiphertext?: string;

  @Prop()
  pushTokenKeyVersion?: string;

  @Prop({ type: [String], default: [] })
  allowedCameraIds!: string[];

  @Prop({ required: true, default: true, index: true })
  enabled!: boolean;

  @Prop({ required: true, index: true })
  expiresAt!: Date;

  @Prop({ required: true, index: true })
  lastSeenAt!: Date;

  @Prop({ index: true })
  revokedAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type MobilePushDeviceDocument = HydratedDocument<MobilePushDeviceEntity>;
export const MobilePushDeviceSchema = SchemaFactory.createForClass(
  MobilePushDeviceEntity,
);

MobilePushDeviceSchema.index(
  { tenantId: 1, principalId: 1, deviceIdHash: 1 },
  { name: 'mobile_push_device_principal_unique', unique: true },
);
MobilePushDeviceSchema.index(
  { pushTokenHash: 1 },
  {
    name: 'mobile_push_token_unique',
    unique: true,
    partialFilterExpression: { enabled: true },
  },
);
MobilePushDeviceSchema.index(
  { tenantId: 1, enabled: 1, expiresAt: 1, allowedCameraIds: 1 },
  { name: 'mobile_push_device_fanout' },
);
MobilePushDeviceSchema.index(
  { expiresAt: 1 },
  {
    name: 'mobile_push_device_expiry_ttl',
    expireAfterSeconds: 30 * 24 * 60 * 60,
  },
);

MobilePushDeviceSchema.index(
  { tenantId: 1, principalId: 1, sessionIdHash: 1, enabled: 1 },
  { name: 'mobile_push_device_session_revocation' },
);
