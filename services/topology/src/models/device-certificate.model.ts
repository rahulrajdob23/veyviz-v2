import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'device_certificates', versionKey: false, timestamps: true })
export class DeviceCertificateEntity {
  @Prop({ required: true, index: true })
  serial!: string;

  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true, index: true })
  deviceId!: string;

  @Prop({ required: true })
  issuer!: string;

  @Prop({ required: true })
  validFrom!: Date;

  @Prop({ required: true })
  validTo!: Date;

  @Prop()
  fingerprint?: string;

  @Prop()
  csrFingerprint?: string;

  @Prop()
  publicKeyFingerprint?: string;

  @Prop({ required: true })
  certificatePem!: string;

  @Prop({ type: [String], default: [] })
  certificateChainPem!: string[];

  @Prop()
  revokedAt?: Date;
}

export type DeviceCertificateDocument = HydratedDocument<DeviceCertificateEntity>;
export const DeviceCertificateSchema = SchemaFactory.createForClass(DeviceCertificateEntity);

DeviceCertificateSchema.index({ tenantId: 1, serial: 1 }, { unique: true });
DeviceCertificateSchema.index({ tenantId: 1, deviceId: 1, revokedAt: 1 });
