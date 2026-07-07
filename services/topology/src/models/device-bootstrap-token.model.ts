import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'device_bootstrap_tokens',
  versionKey: false,
  timestamps: true,
})
export class DeviceBootstrapTokenEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  deviceId!: string;

  @Prop({ required: true, index: true })
  tokenHash!: string;

  @Prop({ required: true, default: 'first-cert' })
  purpose!: string;

  @Prop()
  issuedBy?: string;

  @Prop({ required: true })
  expiresAt!: Date;

  @Prop()
  consumedAt?: Date;

  @Prop()
  consumedBy?: string;

  @Prop()
  consumedSourceIp?: string;

  @Prop()
  consumedUserAgent?: string;

  @Prop()
  invalidatedAt?: Date;

  @Prop()
  issuedSerial?: string;

  @Prop()
  csrFingerprint?: string;
}

export type DeviceBootstrapTokenDocument =
  HydratedDocument<DeviceBootstrapTokenEntity>;
export const DeviceBootstrapTokenSchema = SchemaFactory.createForClass(
  DeviceBootstrapTokenEntity,
);

DeviceBootstrapTokenSchema.index(
  { tenantId: 1, deviceId: 1, tokenHash: 1 },
  { unique: true },
);
DeviceBootstrapTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
