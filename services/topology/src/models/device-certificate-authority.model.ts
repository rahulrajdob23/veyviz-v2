import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({
  collection: 'device_certificate_authorities',
  versionKey: false,
  timestamps: true,
})
export class DeviceCertificateAuthorityEntity {
  @Prop({ required: true, index: true })
  tenantId!: string;

  @Prop({ required: true })
  certPem!: string;

  @Prop({ required: true })
  keyPem!: string;

  @Prop()
  issuerCommonName?: string;

  @Prop({ default: false })
  generated!: boolean;
}

export type DeviceCertificateAuthorityDocument =
  HydratedDocument<DeviceCertificateAuthorityEntity>;
export const DeviceCertificateAuthoritySchema = SchemaFactory.createForClass(
  DeviceCertificateAuthorityEntity,
);

DeviceCertificateAuthoritySchema.index({ tenantId: 1 }, { unique: true });
